import {
  DEFAULT_CODES_FILE,
  DEFAULT_FROM,
  DEFAULT_REPLY_TO,
  DEFAULT_THROTTLE_MS,
  DEFAULT_MAX_PER_RUN,
  DEFAULT_SMTP_CREDS_FILE,
  LIVE_SMTP_HOST,
  LIVE_SMTP_PORT,
  failClosed,
  isLocalhostBase,
  isLocalhostHost,
} from "./paths";
import { loadApiKey, runSend, type SendArgs } from "./send";
import { loadManifest, sendableRows } from "./manifest";
import { loadSmtpCreds, preflightSmtpCreds } from "./smtp-creds";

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

export type ParsedCli = {
  help?: boolean;
  args?: SendArgs;
  keyFile?: string;
  printSendableCount?: boolean;
  manifestPath?: string;
  wave?: string;
  preflightSmtp?: boolean;
  smtpCredsFile?: string;
  transport?: "http" | "smtp";
};

export function parseCli(argv: string[], env: NodeJS.ProcessEnv): ParsedCli {
  const a = argv.slice(2);
  if (flag(a, "--help") || flag(a, "-h")) return { help: true };
  const smtpCredsFile = arg(a, "--smtp-creds-file") ?? DEFAULT_SMTP_CREDS_FILE;
  if (flag(a, "--preflight-smtp")) {
    return { preflightSmtp: true, smtpCredsFile };
  }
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
  const smtpFlag = flag(a, "--smtp");
  const smtpHostRaw = arg(a, "--smtp-host");
  const smtpPortRaw = arg(a, "--smtp-port");
  if (apiBase && !isLocalhostBase(apiBase)) throw failClosed("--api-base is allowed only for localhost");
  if (apiBase && liveApi) throw failClosed("use either --api-base (localhost) or --live-api, not both");
  if (apiBase && smtpFlag) throw failClosed("use either --api-base (localhost) or --smtp, not both");
  if (liveApi && smtpFlag) throw failClosed("use either --live-api or --smtp, not both");

  const hasApiKey = Boolean((env.BREVO_API_KEY ?? "").trim() || arg(a, "--brevo-key-file"));
  let transport: "http" | "smtp";
  if (apiBase || liveApi) {
    transport = "http";
  } else if (smtpFlag || smtpHostRaw || !hasApiKey) {
    transport = "smtp";
  } else {
    throw failClosed("missing --api-base (localhost) or --live-api; refusing to call the live API");
  }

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

  const args: SendArgs = {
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
    apiKey: "",
    transport,
  };

  if (transport === "smtp") {
    let host = LIVE_SMTP_HOST;
    let port = LIVE_SMTP_PORT;
    let startTls = true;
    if (smtpHostRaw) {
      if (!isLocalhostHost(smtpHostRaw)) throw failClosed("--smtp-host is allowed only for localhost");
      host = smtpHostRaw;
      startTls = false;
      if (smtpPortRaw == null) throw failClosed("missing value for --smtp-port");
    }
    if (smtpPortRaw != null) {
      if (!/^\d+$/.test(smtpPortRaw)) throw failClosed("bad --smtp-port");
      port = Number(smtpPortRaw);
      if (!Number.isFinite(port) || port < 1 || port > 65535) throw failClosed("bad --smtp-port");
    }
    args.smtp = { host, port, username: "", password: "", startTls };
  }

  return {
    keyFile: arg(a, "--brevo-key-file"),
    smtpCredsFile,
    transport,
    args,
  };
}

export function usage(): string {
  return `Alpha invite send (local only). Never writes the codes file.

Usage:
  bun run src/cli.ts --print-sendable-count --manifest <csv> [--wave W1|W2|<exact wave cell>]
  bun run src/cli.ts --preflight-smtp [--smtp-creds-file <path>]
  bun run src/cli.ts --dry-run --test-to <addr> --confirm-count <n> [--wave ...] [options]
  bun run src/cli.ts --send --confirm-count <n> --smtp [--wave ...] [options]
  bun run src/cli.ts --send --confirm-count <n> --live-api [--wave ...] [options]

--print-sendable-count prints the sendable row count (optionally for one --wave) and exits.
--wave accepts the exact manifest cell (e.g. "W1 2026-12-03 07:00 BKK") or the short form W1 / W2 / 1 / 2.
An unknown or empty wave fails closed. --confirm-count must equal the selected wave's sendable count.
--max-per-run defaults to 300 (Brevo free daily cap) and fails closed before sending if exceeded.
Required for send/dry-run: --manifest --package-dir --assignment-file --idempotency-file --qa-hashes --confirm-count
Codes: --codes-file (default: LumiPC Alpha Codes path)
Transport: --smtp (Brevo SMTP relay, default when BREVO_API_KEY is not set), or --live-api (HTTP, needs BREVO_API_KEY / --brevo-key-file).
SMTP credentials: Windows DPAPI CurrentUser file (default LumiPC path) or --smtp-creds-file. Never printed.
--preflight-smtp checks that the credentials file exists and decrypts; no values, no network.
Tests and stubs use --api-base or --smtp-host on localhost only.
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
    if (parsed.preflightSmtp) {
      await preflightSmtpCreds(parsed.smtpCredsFile ?? DEFAULT_SMTP_CREDS_FILE);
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
    if (args.transport === "smtp") {
      const credsPath = parsed.smtpCredsFile ?? DEFAULT_SMTP_CREDS_FILE;
      await preflightSmtpCreds(credsPath);
      const creds = await loadSmtpCreds(credsPath);
      if (!args.smtp) throw failClosed("SMTP transport is not configured");
      args.smtp = { ...args.smtp, username: creds.username, password: creds.smtpKey };
    } else {
      args.apiKey = await loadApiKey(process.env, parsed.keyFile);
    }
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