import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import { protectCurrentUser } from "../src/dpapi";
import { DPAPI_PROTECTION } from "../src/smtp-creds";
import { DEFAULT_FROM, DEFAULT_REPLY_TO } from "../src/paths";
import { baseArgs, runCli, workdir, KEY } from "./helpers";
import { startSmtpStub, SMTP_FAKE_KEY, SMTP_FAKE_USER } from "./smtp-stub";

const CREDS = join(import.meta.dir, "fixtures", "smtp-creds.json");

function smtpArgs(
  wd: { assignment: string; idem: string },
  extra: string[],
  stub: { host: string; port: number },
  creds = CREDS,
): string[] {
  return baseArgs(
    wd,
    ["--smtp", "--smtp-host", stub.host, "--smtp-port", String(stub.port), "--smtp-creds-file", creds, ...extra],
    { apiBase: null },
  );
}

function assertNoSecrets(stdout: string, stderr: string) {
  const text = stdout + "\n" + stderr;
  expect(text).not.toContain(SMTP_FAKE_KEY);
  expect(text).not.toMatch(/xsmtpsib-/i);
  expect(text).not.toContain(KEY);
}

describe("SMTP preflight", () => {
  test("--preflight-smtp fails closed when the file is missing", async () => {
    const r = await runCli(
      [process.execPath, "run", join(import.meta.dir, "../src/cli.ts"), "--preflight-smtp", "--smtp-creds-file", join(tmpdir(), "no-such-smtp-creds.json")],
      { BREVO_API_KEY: "" },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/SMTP credentials file not found/);
    assertNoSecrets(r.stdout, r.stderr);
  });

  test("--preflight-smtp fails closed on garbage JSON without leaking", async () => {
    const dir = await mkdtemp(join(tmpdir(), "smtp-bad-"));
    const path = join(dir, "bad.json");
    writeFileSync(path, "{not-json");
    const r = await runCli(
      [process.execPath, "run", join(import.meta.dir, "../src/cli.ts"), "--preflight-smtp", "--smtp-creds-file", path],
      { BREVO_API_KEY: "" },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/could not be decrypted or parsed/);
    expect(r.stderr).not.toContain("{not-json");
    assertNoSecrets(r.stdout, r.stderr);
  });

  test("--preflight-smtp accepts a plaintext fixture (tests only)", async () => {
    const r = await runCli(
      [process.execPath, "run", join(import.meta.dir, "../src/cli.ts"), "--preflight-smtp", "--smtp-creds-file", CREDS],
      { BREVO_API_KEY: "" },
    );
    expect(r.exit).toBe(0);
    expect(r.stdout.trim()).toBe("");
    assertNoSecrets(r.stdout, r.stderr);
  });

  test.skipIf(process.platform !== "win32")("DPAPI CurrentUser wrapper decrypts in-process", async () => {
    const dir = await mkdtemp(join(tmpdir(), "smtp-dpapi-"));
    const path = join(dir, "creds.json.dpapi.json");
    const inner = JSON.stringify({ username: SMTP_FAKE_USER, smtpKey: SMTP_FAKE_KEY });
    const cipher = protectCurrentUser(new TextEncoder().encode(inner));
    writeFileSync(
      path,
      JSON.stringify({
        schemaVersion: 1,
        protection: DPAPI_PROTECTION,
        protectedData: Buffer.from(cipher).toString("base64"),
        originalFilename: "Brevo-SMTP-Credentials.json",
      }),
    );
    const r = await runCli(
      [process.execPath, "run", join(import.meta.dir, "../src/cli.ts"), "--preflight-smtp", "--smtp-creds-file", path],
      { BREVO_API_KEY: "" },
    );
    expect(r.exit).toBe(0);
    assertNoSecrets(r.stdout, r.stderr);
  });

  test.skipIf(process.platform !== "win32")("corrupt DPAPI wrapper fails closed without leaking", async () => {
    const dir = await mkdtemp(join(tmpdir(), "smtp-dpapi-bad-"));
    const path = join(dir, "creds.json.dpapi.json");
    writeFileSync(
      path,
      JSON.stringify({
        schemaVersion: 1,
        protection: DPAPI_PROTECTION,
        protectedData: Buffer.from("not-a-dpapi-blob").toString("base64"),
      }),
    );
    const r = await runCli(
      [process.execPath, "run", join(import.meta.dir, "../src/cli.ts"), "--preflight-smtp", "--smtp-creds-file", path],
      { BREVO_API_KEY: "" },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/could not be decrypted or parsed/);
    expect(r.stderr).not.toContain("not-a-dpapi-blob");
    assertNoSecrets(r.stdout, r.stderr);
  });
});

describe("SMTP send against local stub", () => {
  test("dry-run sends one sample and does not write the ledger", async () => {
    const stub = await startSmtpStub();
    const wd = await workdir();
    try {
      const r = await runCli(smtpArgs(wd, ["--dry-run", "--test-to", "qa-test@example.com"], stub), { BREVO_API_KEY: "" });
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/test-sample sent: 1\s+failed: 0\s+skipped: 0/);
      const ledger = existsSync(wd.idem) ? readFileSync(wd.idem, "utf8").trim() : "";
      expect(ledger).toBe("");
      expect(stub.messages.length).toBe(1);
      expect(stub.messages[0]?.to).toEqual(["qa-test@example.com"]);
      expect(stub.messages[0]?.from).toBe(DEFAULT_FROM);
      expect(stub.messages[0]?.raw).toContain(`Reply-To: ${DEFAULT_REPLY_TO}`);
      const user = Buffer.from(stub.messages[0]!.userB64 ?? "", "base64").toString("utf8");
      const pass = Buffer.from(stub.messages[0]!.passB64 ?? "", "base64").toString("utf8");
      expect(user).toBe(SMTP_FAKE_USER);
      expect(pass).toBe(SMTP_FAKE_KEY);
      assertNoSecrets(r.stdout, r.stderr);
    } finally {
      await stub.stop();
    }
  });

  test("--send records the ledger only after an accepted SMTP send", async () => {
    const stub = await startSmtpStub();
    const wd = await workdir();
    try {
      const r = await runCli(smtpArgs(wd, ["--send", "--confirm-count", "35", "--max-per-run", "35"], stub), {
        BREVO_API_KEY: "",
      });
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/sent: 35\s+failed: 0\s+skipped: 0/);
      expect(stub.messages.length).toBe(35);
      const ledger = readFileSync(wd.idem, "utf8").trim().split(/\n/);
      expect(ledger.length).toBe(35);
      assertNoSecrets(r.stdout, r.stderr);
    } finally {
      await stub.stop();
    }
  });

  test("without --smtp or --live-api fails closed even if --smtp-host is set", async () => {
    const stub = await startSmtpStub();
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(
          wd,
          ["--dry-run", "--test-to", "qa-test@example.com", "--smtp-host", stub.host, "--smtp-port", String(stub.port), "--smtp-creds-file", CREDS],
          { apiBase: null },
        ),
        { BREVO_API_KEY: "" },
      );
      expect(r.exit).toBe(1);
      expect(r.stderr).toMatch(/missing --smtp or --live-api|refusing to send/);
      expect(stub.messages.length).toBe(0);
      assertNoSecrets(r.stdout, r.stderr);
    } finally {
      await stub.stop();
    }
  });
});
