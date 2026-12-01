import { DEFAULT_CODES_FILE, DEFAULT_FROM, DEFAULT_REPLY_TO, DEFAULT_THROTTLE_MS, DEFAULT_MAX_PER_RUN, failClosed, isLocalhostBase } from "./paths";
import { loadApiKey, runSend, type SendArgs } from "./send";
import { loadManifest, sendableRows } from "./manifest";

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

export function parseCli(argv: string[], env: NodeJS.ProcessEnv): { help?: boolean; args?: SendArgs; keyFile?: string; printSendableCount?: boolean; manifestPath?: string; wave?: string } {
  const a = argv.slice(2);
  if (flag(a, "--help") || flag(a, "-h")) return { help: true };
  if (flag(a, "--print-sendable-count")) {
    const manifestPath = arg(a, "--manifest");
    if (!manifestPath) throw failClosed("--print-sendable-count requires --manifest");
    return { printSendableCount: true, manifestPath, wave: arg(a, "--wave") };
  }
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
  if (confirmCount == null) throw failClosed("--send and --dry-run require --confirm-count, which must equal the manifest sendable count");
  if (confirmCount < 1) throw failClosed("bad --confirm-count");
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
  const maxRaw = arg(a, "--max-per-run");
  const maxPerRun = maxRaw != null ? Number(maxRaw) : DEFAULT_MAX_PER_RUN;
  if (!Number.isFinite(maxPerRun) || maxPerRun < 1) throw failClosed("bad --max-per-run");
  return {
    keyFile: arg(a, "--brevo-key-file"),
    args: {
      mode: dry ? "dry-run" : "send",
      testTo: arg(a, "--test-to"),
      confirmCount,
      wave: arg(a, "--wave"),
      maxPerRun,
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
  bun run src/cli.ts --print-sendable-count --manifest <csv> [--wave W1|W2|<exact wave cell>]
  bun run src/cli.ts --dry-run --test-to <addr> --confirm-count <n> [--wave ...] [options]
  bun run src/cli.ts --send --confirm-count <n> --live-api [--wave ...] [options]

--print-sendable-count prints the sendable row count (optionally for one --wave) and exits.
--wave accepts the exact manifest cell (e.g. "W1 2026-12-03 07:00 BKK") or the short form W1 / W2 / 1 / 2.
An unknown or empty wave fails closed. --confirm-count must equal the selected wave's sendable count.
--max-per-run defaults to 300 (Brevo free daily cap) and fails closed before sending if exceeded.
Required for send/dry-run: --manifest --package-dir --assignment-file --idempotency-file --qa-hashes --confirm-count
Codes: --codes-file (default: LumiPC Alpha Codes path)  Key: BREVO_API_KEY or --brevo-key-file
--confirm-count must exactly equal the manifest sendable count (fail closed). There is no hard-coded list size.
Dry-run validates every sendable render and sends ONE rendered sample to --test-to only.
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
    if (parsed.printSendableCount) {
      const path = parsed.manifestPath!;
      if (!(await Bun.file(path).exists())) throw failClosed("missing manifest file");
      const csv = await Bun.file(path).text();
      console.log(String(sendableRows(loadManifest(csv), { wave: parsed.wave }).length));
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
