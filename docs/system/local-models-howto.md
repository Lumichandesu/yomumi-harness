# Local models for Yomumi security work: how to invoke

Owner rule (2026-12-01): Yomumi security work and any Yomumi code or data go **only** to offline local weights on a loopback address. Never to an internet model, never to a Chinese-hosted API (DeepSeek, Qwen, GLM, Kimi and similar), and there is no cloud fallback. If no local model is up, stop and report.

| Role | Model | Runtime | Endpoint (OpenAI-compatible) |
| --- | --- | --- | --- |
| Primary | Inkling 2 Mini 26.4B, IQ3_S GGUF (`H:\YomumiAgentTools\Models\Inkling-2-Mini-GSQ-RCO-IQ3_S-f0da1097\`) | `llama-server.exe` in `%USERPROFILE%\Yomumi-Model-Runner\isolated-vulkan-b12823\` (Pi Harness / NightLab) | `http://127.0.0.1:19571/v1/chat/completions` (NightLab pilot, alias `inkling-nightlab`) |
| Fallback | gemma-4-12b-it | LM Studio (`%USERPROFILE%\.lmstudio\bin\lms.exe`) | `http://127.0.0.1:14320/v1/chat/completions` |

## Start
- Inkling (NightLab pilot, idle-gated): `C:\Users\Nick_\Yomumi-NightLab\Start-InklingIdlePilot.ps1` (scheduled task "Yomumi NightLab Pilot").
- Inkling, ad-hoc instance for one agent (pick a free port, keep `--host 127.0.0.1 --offline`):
  `llama-server.exe -m "<Inkling .gguf>" --alias inkling-<agent> --host 127.0.0.1 --port <port> --offline --no-agent --device Vulkan0,Vulkan1 --split-mode layer --fit on --fit-target 1800,1800 -b 512 -ub 128 -t 6 -np 1 -c 8192 --reasoning-budget 0`
  `--reasoning-budget 0` turns off hidden reasoning; with it on, short prompts can spend thousands of tokens thinking.
- gemma fallback: `lms server start --port 14320` then `lms load gemma-4-12b-it --gpu max --context-length 8192 --identifier <agent>-gemma -y`.
- `freellm ask --provider inkling|local ...` and the dispatcher's security route use these URLs. Override them with `FREELLM_INKLING_URL`, `FREELLM_LOCAL_URL`, `INKLING_LOCAL_URL` or `LMSTUDIO_LOCAL_URL`. Any non-loopback host is refused.

## Check and stop
- Running? `curl.exe -s http://127.0.0.1:<port>/health` returns `{"status":"ok"}`; `Get-NetTCPConnection -State Listen -LocalPort <port>` must show `127.0.0.1` only. LM Studio: `lms server status`, `lms ps`.
- Stop **only what you started**: record your PID at start and `Stop-Process -Id <your pid>`; LM Studio `lms unload <your identifier>`, and `lms server stop` only if `lms ps` shows nothing else loaded. Never use a broad pkill; another agent may be using a model.
- Before loading: check `nvidia-smi` and RAM. Keep one Inkling resident; unload idle LM Studio models when they are idle. A second instance only if VRAM/RAM allow.

## 8K budget rule
Context is 8192 tokens (prompt + answer). Send a sliced, specific prompt: the function or block to change, the exact spec, and the output format. Use `rg`, `bat --line-range` and `jq` to slice. Never dump whole files or logs. Ask for "code only".

## Verification
Local output is a draft. The calling agent reviews it and runs the tests before any commit, and logs each call (endpoint, model, tokens, seconds, no prompts or secrets) to the task's evidence folder.

## DeepSeek Harness (non-sensitive only, default deny)
The DeepSeek Harness app on LumiPC may take **only** drafting, summaries or research on non-Yomumi, public material, and only when the task is explicitly tagged `sensitivity: 'non-sensitive'` with kind `draft`, `summary` or `research`, has no attachments, and passes the local screen in `harness/agent-dispatch/src/external-route.ts` (no code, no Yomumi/vault/repo content, no secrets, no security topic). The route is off unless `DEEPSEEK_HARNESS_ENABLED=true` and `DEEPSEEK_HARNESS_URL` are both set (default OFF). Checked 2026-12-01: the app is a cloud client (provider `deepseek-account`, model `deepseek-flash`, api.deepseek.com), so there is no code route at all. Yomumi code, security work, secrets, repo contents and anything from the vault never go there; they stay on Inkling, then gemma.
