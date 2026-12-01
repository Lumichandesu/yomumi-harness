import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { KEY, PACKAGE, baseArgs, runCli, startStub, workdir } from "./helpers";

const WAVES = join(PACKAGE, "manifest", "send-manifest-waves.csv");
const EMPTY = join(PACKAGE, "manifest", "send-manifest-empty-wave.csv");
const GMAIL = join(PACKAGE, "manifest", "send-manifest-gmail-dup.csv");

describe("waves and v6 draft pointers", () => {
  test("--print-sendable-count --wave accepts exact cells and W1/W2", async () => {
    const wd = await workdir();
    const r1 = await runCli(baseArgs(wd, ["--print-sendable-count", "--manifest", WAVES, "--wave", "W1"]));
    const r1e = await runCli(baseArgs(wd, ["--print-sendable-count", "--manifest", WAVES, "--wave", "W1 2026-12-03 07:00 BKK"]));
    const r2 = await runCli(baseArgs(wd, ["--print-sendable-count", "--manifest", WAVES, "--wave", "W2"]));
    const rAll = await runCli(baseArgs(wd, ["--print-sendable-count", "--manifest", WAVES]));
    expect(r1.exit).toBe(0);
    expect(r1e.exit).toBe(0);
    expect(r2.exit).toBe(0);
    expect(rAll.exit).toBe(0);
    expect(r1.stdout.trim()).toBe("4");
    expect(r1e.stdout.trim()).toBe("4");
    expect(r2.stdout.trim()).toBe("4");
    expect(rAll.stdout.trim()).toBe("8");
  });

  test("unknown wave fails closed", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--print-sendable-count", "--manifest", WAVES, "--wave", "W9"]));
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/unknown wave W9/);
  });

  test("empty wave fails closed", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--print-sendable-count", "--manifest", EMPTY, "--wave", "W3"]));
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/empty wave W3/);
  });

  test("--max-per-run fails closed before sending", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, ["--send", "--manifest", WAVES], { confirmCount: 4, wave: "W1", maxPerRun: 3 }),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/exceeds --max-per-run 3/);
  });

  test("--send --wave W1 --confirm-count 4 delivers 4 and applies the KO scope line", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(wd, ["--send", "--api-base", stub.base, "--manifest", WAVES], { confirmCount: 4, wave: "W1" }),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/sent: 4\s+failed: 0\s+skipped: 0/);
      expect(stub.requests.length).toBe(4);
      const texts = stub.requests.map((req) => JSON.stringify(req.body));
      expect(texts.some((t) => t.includes("KO-SCOPE-LINE-FOR-TEST"))).toBe(true);
      expect(texts.every((t) => !t.includes(KEY))).toBe(true);
    } finally {
      stub.stop();
    }
  });

  test("gmail dot and plus-tag aliases are reported as a duplicate count", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, ["--dry-run", "--test-to", "qa@example.com", "--manifest", GMAIL], { confirmCount: 2, wave: "W1" }),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/duplicate sendable recipients: 1/);
    expect(r.stderr).not.toMatch(/first\.last|googlemail|gmail\.com/i);
  });
});
