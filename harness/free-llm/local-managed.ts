import { lstatSync } from "node:fs";
import { assertLocalPortVacant } from "./local-port";
import { acquireRunnerLock } from "./local-runner-lock";
import { basename, join } from "node:path";

// Machine-specific folders come from the environment; the byte sizes below pin the exact files we run.
const root = process.env.FREELLM_LLAMA_DIR ?? "llama.cpp";
const modelsDir = process.env.FREELLM_MODELS_DIR ?? "models";
const gpuName = process.env.FREELLM_GPU_NAME ?? "GTX 1080 Ti";
const binary = join(root, "llama-server.exe");
const models = {
  primary: { alias: "qwen4-35b-a3b", path: join(modelsDir, "unsloth/Qwen4-35B-A3B-GGUF/UD-Q8_K_XL/Qwen4-35B-A3B-UD-Q8_K_XL-00001-of-00002.gguf"), bytes: 40530169952, extra: ["--cpu-moe"] },
  inkling: { alias: "inkling-2-mini-iq3-s", path: join(modelsDir, "Inkling-2-Mini-GSQ-RCO-IQ3_S-f0da1097/Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf"), bytes: 11425259648, extra: ["--cpu-moe"] },
  helper: { alias: "gemma-4-e4b-it", path: join(modelsDir, "unsloth/gemma-4-E4B-it-GGUF/gemma-4-E4B-it-Q4_K_M.gguf"), bytes: 4977171584, extra: [] },
} as const;
type Role = keyof typeof models;
const qwenSecondShard = {
  path: join(modelsDir, "unsloth/Qwen4-35B-A3B-GGUF/UD-Q8_K_XL/Qwen4-35B-A3B-UD-Q8_K_XL-00002-of-00002.gguf"),
  bytes: 21760487616,
};

export function assertLocalModelParts(parts: readonly { path: string; bytes: number }[]) {
  for (const part of parts) {
    const name = basename(part.path);
    let file;
    try {
      file = lstatSync(part.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        throw Error('Model part ' + name + ' is missing', { cause: error });
      throw error;
    }
    if (!file.isFile()) throw Error('Model part ' + name + ' is not a regular file');
    if (file.size !== part.bytes) throw Error('Model part ' + name + ' has an unexpected size');
  }
}

export function assertLocalModelFiles(role: Role) {
  const model = models[role];
  assertLocalModelParts(role === "primary" ? [model, qwenSecondShard] : [model]);
}

const port = 19752;
const origin = "http://127.0.0.1:"+port;
export function assistantText(response: any, expectedModel: string) {
  const choice = response?.choices?.[0], msg = choice?.message;
  if (response?.model !== expectedModel || choice?.finish_reason !== "stop" || msg?.tool_calls?.length ||
      typeof msg?.content !== "string" || !msg.content.trim()) throw Error("Unverified, incomplete or non-text model response");
  return msg.content.trim();
}
type LocalComplete = (sys: string, text: string, temperature?: number) =>
  Promise<{ text: string; outputTokens?: number }>;

export async function runLocal(role: Role, task: string, sys: string, text: string) {
  return withLocalModel(role, task, async (complete) => {
    const result = await complete(sys, text);
    return { model: models[role].alias, role, text: result.text };
  });
}

export async function withLocalModel<T>(role: Role, task: string, run: (complete: LocalComplete) => Promise<T>) {
  if (role !== "primary" && role !== "helper" && role !== "inkling") throw Error("Unknown local role");
  if (role !== "primary" && !["summarize","extract","classify"].includes(task)) throw Error("Helper is advisory-only (summarize, extract, classify)");
  const model = models[role];
  assertLocalModelFiles(role);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>
    /^(PATH|SYSTEMROOT|WINDIR|USERPROFILE|TEMP|TMP|COMSPEC|PATHEXT)$/i.test(k))) as Record<string,string>;
  env.PATH = root+";"+(env.PATH??"");
  env.CUDA_VISIBLE_DEVICES = "0";
  env.LLAMA_ARG_OFFLINE = "1";
  const lockPath = join(root,"harness-managed-local.lock");
  const releaseLock = acquireRunnerLock(lockPath);
  let p: ReturnType<typeof Bun.spawn> | undefined;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT",stop); process.once("SIGTERM",stop);
  const call = (url: string, init: RequestInit = {}, delay = 1000) =>
    fetch(origin+url,{...init,redirect:"error",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(delay)])});
  try {
    await assertLocalPortVacant(port, controller.signal);
    const devices = Bun.spawnSync([binary,"--list-devices"],{env,stdout:"pipe",stderr:"pipe",windowsHide:true});
    if (devices.exitCode || !(devices.stdout.toString()+devices.stderr.toString()).split("\n").some(l=>l.includes("CUDA0:")&&l.includes(gpuName))) throw Error("Expected GPU "+gpuName+" as CUDA0");
    await assertLocalPortVacant(port, controller.signal);
    controller.signal.throwIfAborted();
    p=Bun.spawn([binary,"--offline","-m",model.path,"--alias",model.alias,"--host","127.0.0.1","--port",String(port),
      "--device","CUDA0","-ngl","99",...model.extra,"-c","4096","-np","1","-b","128","-ub","128","--min-p","0"],
      {env,stdout:"ignore",stderr:"ignore",windowsHide:true});
    const deadline=Date.now()+120000;
    let ready=false;
    while (!controller.signal.aborted && p.exitCode===null && Date.now()<deadline) {
      try {
        const r=await call("/health");
        if(r.ok && (await r.json()).status==="ok"){ready=true;break;}
      } catch {}
      await Bun.sleep(250);
    }
    if(!ready || p.exitCode!==null) throw Error("Local model did not become ready");
    const listed=await (await call("/v1/models")).json() as {data?:{id:string}[]};
    if(listed.data?.length!==1 || listed.data[0].id!==model.alias) throw Error("Unexpected local model identity");
    return await run(async (sys, text, temperature = 0.2) => {
      const r=await call("/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:model.alias,temperature,max_tokens:800,...(task === "paired-bench" ? { cache_prompt: false, seed: 42 } : {}),
          chat_template_kwargs:{enable_thinking:false},messages:[{role:"system",content:sys},{role:"user",content:text}]})},120000);
      if(!r.ok) throw Error("Local inference failed: HTTP "+r.status);
      const response = await r.json();
      return { text: assistantText(response,model.alias), outputTokens: response.usage?.completion_tokens };
    });
  } finally {
    if(p?.exitCode===null){p.kill();await p.exited;}
    process.off("SIGINT",stop);process.off("SIGTERM",stop);
    releaseLock();
  }
}

