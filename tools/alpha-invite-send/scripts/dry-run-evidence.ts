import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CODES, KEY, baseArgs, runCli, startStub, workdir } from "../test/helpers";
import { readFileSync, statSync } from "node:fs";

const ev = process.env.EVIDENCE_DIR ?? "/workspace/.tmp/qa-swe-alpha-send";
await mkdir(ev, { recursive: true });
const stub = await startStub();
const wd = await workdir();
const before = statSync(CODES);
const r = await runCli(
  baseArgs(wd, ["--dry-run", "--test-to", "qa-test@example.com", "--api-base", stub.base]),
  { BREVO_API_KEY: KEY },
);
const after = statSync(CODES);
const secrets = [KEY, ...[...readFileSync(CODES, "utf8").matchAll(/FAKE-[A-Z0-9-]+/g)].map((m) => m[0])];
const leaked = secrets.filter((s) => r.stdout.includes(s) || r.stderr.includes(s));
const reqLog = stub.requests.map((req) => ({
  path: req.url,
  to: req.to,
  subjectLen: req.subject.length,
  hasAttachment: Array.isArray((req.body as { attachment?: unknown }).attachment),
  attachmentCount: Array.isArray((req.body as { attachment?: unknown[] }).attachment)
    ? (req.body as { attachment: unknown[] }).attachment.length
    : 0,
  messagePreview: "redacted",
}));
stub.stop();

const report = [
  `exit: ${r.exit}`,
  `stdout:`,
  r.stdout.trim(),
  `stderr:`,
  r.stderr.trim() || "(empty)",
  `stub_requests: ${stub.requests.length}`,
  `stub_to: ${JSON.stringify(reqLog)}`,
  `assignment_path: ${wd.assignment}`,
  `assignment_count: ${JSON.parse(readFileSync(wd.assignment, "utf8")).length}`,
  `codes_file_mtime_unchanged: ${before.mtimeMs === after.mtimeMs && before.size === after.size}`,
  `secrets_leaked_to_stdout_or_stderr: ${leaked.length}`,
  `note: dry-run used fake codes, a fake key, @example.com fixtures, and a localhost stub only.`,
].join("\n") + "\n";

if (leaked.length) throw new Error("evidence aborted: secret leaked");
await Bun.write(join(ev, "dry-run-stdout.txt"), r.stdout);
await Bun.write(join(ev, "dry-run-stderr.txt"), r.stderr);
await Bun.write(join(ev, "stub-requests.json"), JSON.stringify(reqLog, null, 2));
await Bun.write(join(ev, "REPORT.txt"), report);
console.log(report);
console.log(`evidence: ${ev}`);
process.exit(r.exit);
