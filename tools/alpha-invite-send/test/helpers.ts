import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isLocalhostBase } from "../src/paths";

/** Tests must never call a non-localhost URL, including api.brevo.com. */
const originalFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!isLocalhostBase(raw)) {
    throw new Error("test refused non-localhost fetch");
  }
  return originalFetch(input, init);
}) as typeof fetch;

/** Unused localhost base for fail-closed cases that should not send. */
export const DEFAULT_TEST_API_BASE = "http://127.0.0.1:9";

export const FIXTURES = join(import.meta.dir, "fixtures");
export const PACKAGE = join(FIXTURES, "package");
export const MANIFEST = join(PACKAGE, "manifest", "send-manifest.csv");
export const CODES = join(FIXTURES, "codes-fake.md");
export const QA = join(FIXTURES, "qa-v5-pdf-sha256.txt");
export const KEY = "TESTONLY-BREVO-KEY-NOT-REAL";

export type StubReq = { url: string; to: string[]; subject: string; body: unknown; apiKey?: string };

export async function startStub(opts?: {
  failOn?: number;
  failStatus?: number;
  failCode?: string;
  echoKeyInError?: boolean;
}): Promise<{
  base: string;
  url: string;
  requests: StubReq[];
  stop: () => void;
}> {
  const requests: StubReq[] = [];
  let n = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = (await req.json()) as { to?: { email: string }[]; subject?: string; messageId?: string };
      const apiKey = req.headers.get("api-key") ?? undefined;
      requests.push({
        url: new URL(req.url).pathname,
        to: (body.to ?? []).map((t) => t.email),
        subject: body.subject ?? "",
        body,
        apiKey,
      });
      n++;
      if (opts?.failOn != null && n === opts.failOn) {
        const payload: Record<string, string> = { code: opts.failCode ?? "invalid_parameter" };
        if (opts.echoKeyInError && apiKey) payload.message = `bad key ${apiKey}`;
        return Response.json(payload, { status: opts.failStatus ?? 400 });
      }
      if (req.method !== "POST" || !new URL(req.url).pathname.endsWith("/v3/smtp/email")) {
        return Response.json({ code: "not_found" }, { status: 404 });
      }
      return Response.json({ messageId: `<msg-${n}@stub.local>` }, { status: 201 });
    },
  });
  return {
    base: `http://127.0.0.1:${server.port}`,
    url: `http://127.0.0.1:${server.port}/v3/smtp/email`,
    requests,
    stop: () => server.stop(true),
  };
}

export async function workdir(): Promise<{ dir: string; assignment: string; idem: string }> {
  const dir = await mkdtemp(join(tmpdir(), "alpha-send-"));
  return {
    dir,
    assignment: join(dir, "assignment.json"),
    idem: join(dir, "idempotency.jsonl"),
  };
}

export function baseArgs(
  wd: { assignment: string; idem: string },
  extra: string[] = [],
  opts?: { apiBase?: string | null; confirmCount?: number | null; wave?: string; maxPerRun?: number },
): string[] {
  const bunBin = process.execPath;
  const args = [
    bunBin,
    "run",
    join(import.meta.dir, "../src/cli.ts"),
    "--manifest",
    MANIFEST,
    "--package-dir",
    PACKAGE,
    "--codes-file",
    CODES,
    "--assignment-file",
    wd.assignment,
    "--idempotency-file",
    wd.idem,
    "--qa-hashes",
    QA,
    "--throttle-ms",
    "0",
  ];
  if (opts?.apiBase !== null) {
    args.push("--api-base", opts?.apiBase ?? DEFAULT_TEST_API_BASE);
  }
  if (opts?.confirmCount !== null) {
    args.push("--confirm-count", String(opts?.confirmCount ?? 35));
  }
  if (opts?.wave) args.push("--wave", opts.wave);
  if (opts?.maxPerRun != null) args.push("--max-per-run", String(opts.maxPerRun));
  args.push(...extra);
  return args;
}

export async function runCli(
  argv: string[],
  env: Record<string, string | undefined> = {},
): Promise<{ exit: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(argv, {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, ...env },
    cwd: join(import.meta.dir, ".."),
  });
  const [stdout, stderr, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exit, stdout, stderr };
}
