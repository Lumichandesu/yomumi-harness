import { DEFAULT_CODES_FILE, DEFAULT_FROM, DEFAULT_REPLY_TO, DEFAULT_THROTTLE_MS, EXPECTED_SENDABLE, failClosed, isLocalhostBase } from "./paths";
import { loadApiKey, runSend, type SendArgs } from "./send";

function arg(args: string[], name: string): string | undefined {
  let found: string | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== name) continue;
    const v = args[i + 1];
    if (!v || v.startsWith("--")) throw failClosed(`missing value for ${name}`);
    found = v;
  }
  return found;
}

function flag(args: string[], name: string): boolean {
  return args.includes(name);
}

export function parseCli(argv: string[], env: NodeJS.ProcessEnv): { help?: boolean; args?: SendArgs; keyFile?: string } {
  const a = argv.slice(2);
  if (flag(a, "--help") || flag(a, "-h")) return { help: true };
  const dry = flag(a, "--dry-run");
  const send = flag(a, "--send");
  if (dry === send) throw failClosed("specify exactly one of --dry-run or --send");
  const apiBase = arg(a, "--api-base");
  const liveApi = flag(a, "--live-api");
  if (apiBase && !isLocalhostBase(apiBase)) throw failClosed("--api-base is allowed only for localhost");
  if (apiBase && liveApi) throw failClosed("use either --api-base (localhost) or --live-api, not both");
  if (!apiBase && !liveApi) throw failClosed("missing --api-base (localhost) or --live-api; refusing to call the live API");
  const confirmRaw = arg(a, "--confirm-count");
  let confirmCount: number | undefined;
  if (confirmRaw != null) {
    if (!/^\d+$/.test(confirmRaw)) throw failClosed("bad --confirm-count");
    confirmCount = Number(confirmRaw);
  }
  if (send) {
    if (confirmCount == null) throw failClosed("--send requires --confirm-count 35");
    if (confirmCount !== EXPECTED_SENDABLE) throw failClosed("bad --confirm-count");
  }
  const manifestPath = arg(a, "--manifest");
  const packageDir = arg(a, "--package-dir");
  const assignmentFile = arg(a, "--assignment-file");
  const idempotencyFile = arg(a, "--idempotency-file");
  const qaHashesPath = arg(a, "--qa-hashes");
  if (!manifestPath || !packageDir || !assignmentFile || !idempotencyFile || !qaHashesPath) {
    throw failClosed("required: --manifest --package-dir --assignment-file --idempotency-file --qa-hashes");
  }
  const throttleRaw = arg(a, "--throttle-ms");
  const throttleMs = throttleRaw != null ? Number(throttleRaw) : DEFAULT_THROTTLE_MS;
  if (!Number.isFinite(throttleMs) || throttleMs < 0) throw failClosed("bad --throttle-ms");
  return {
    keyFile: arg(a, "--brevo-key-file"),
    args: {
      mode: dry ? "dry-run" : "send",
      testTo: arg(a, "--test-to"),
      confirmCount,
      manifestPath,
      codesFile: arg(a, "--codes-file") ?? DEFAULT_CODES_FILE,
      packageDir,
      qaHashesPath,
      sha256sumsPath: arg(a, "--sha256sums"),
      assignmentFile,
      idempotencyFile,
      apiBase,
      liveApi,
      throttleMs,
      from: arg(a, "--from") ?? DEFAULT_FROM,
      replyTo: arg(a, "--reply-to") ?? DEFAULT_REPLY_TO,
      apiKey: "", // filled after parse
    },
  };
}

export function usage(): string {
  return `Alpha invite send (local only). Never writes the codes file.

Usage:
  bun run src/cli.ts --dry-run --test-to <addr> [options]
  bun run src/cli.ts --send --confirm-count ${EXPECTED_SENDABLE} [options]

Required: --manifest --package-dir --assignment-file --idempotency-file --qa-hashes
Codes: --codes-file (default: LumiPC Alpha Codes path)  Key: BREVO_API_KEY or --brevo-key-file
Dry-run validates all 35 and sends ONE rendered sample to --test-to only.
A real send requires --live-api (no --api-base). Tests and stubs use --api-base on localhost only.
Dry-run does not write the send idempotency ledger.
`;
}

async function main() {
  try {
    const parsed = parseCli(process.argv, process.env);
    if (parsed.help) {
      console.log(usage());
      process.exit(0);
    }
    const args = parsed.args!;
    args.apiKey = await loadApiKey(process.env, parsed.keyFile);
    await runSend(args);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "unknown error";
    console.error(msg);
    process.exit(1);
  }
}

if (import.meta.main) {
  await main();
}
