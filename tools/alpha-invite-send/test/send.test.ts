import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CODES,
  FIXTURES,
  KEY,
  MANIFEST,
  PACKAGE,
  QA,
  baseArgs,
  runCli,
  startStub,
  workdir,
} from "./helpers";

const secrets = () => {
  const out = new Set<string>([KEY]);
  for (const file of [CODES, join(FIXTURES, "codes-vault-shape.md")]) {
    const md = readFileSync(file, "utf8");
    for (const m of md.matchAll(/FAKE-[A-Z0-9-]+/g)) out.add(m[0]!);
    for (const line of md.split(/\r?\n/)) {
      if (!line.trim().startsWith("|")) continue;
      const cells = line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((s) => s.trim());
      const code = cells[2] ?? "";
      if (code && code.toUpperCase() !== "CODE" && /FAKE/i.test(code) && !/^[-:]+$/.test(code)) {
        out.add(code);
      }
    }
    for (const m of md.matchAll(/`([^\`]+)`/g)) {
      if (/FAKE/i.test(m[1]!)) out.add(m[1]!);
    }
  }
  return [...out];
};

function assertRedacted(stdout: string, stderr: string) {
  for (const s of secrets()) {
    expect(stdout).not.toContain(s);
    expect(stderr).not.toContain(s);
  }
}

describe("cli fail-closed", () => {
  test("missing manifest", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--dry-run", "--test-to", "qa@example.com", "--manifest", join(wd.dir, "no.csv")]), {
      BREVO_API_KEY: KEY,
    });
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/missing manifest/i);
    assertRedacted(r.stdout, r.stderr);
  });

  test("missing codes file", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--dry-run", "--test-to", "qa@example.com", "--codes-file", join(wd.dir, "no.md")]), {
      BREVO_API_KEY: KEY,
    });
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/codes file not found/i);
  });

  test("not enough unused codes", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, ["--dry-run", "--test-to", "qa@example.com", "--codes-file", join(FIXTURES, "codes-fake-34.md")]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/not enough unused codes/i);
    assertRedacted(r.stdout, r.stderr);
  });


  test("--print-sendable-count prints the manifest sendable count", async () => {
    const wd = await workdir();
    const r35 = await runCli(baseArgs(wd, ["--print-sendable-count"]));
    expect(r35.exit).toBe(0);
    expect(r35.stdout.trim()).toBe("35");
    const r10 = await runCli(
      baseArgs(wd, [
        "--print-sendable-count",
        "--manifest",
        join(PACKAGE, "manifest", "send-manifest-10.csv"),
      ]),
    );
    expect(r10.exit).toBe(0);
    expect(r10.stdout.trim()).toBe("10");
  });

  test("--send with matching confirm-count works for a 10-row manifest", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(
          wd,
          [
            "--send",
            "--api-base",
            stub.base,
            "--manifest",
            join(PACKAGE, "manifest", "send-manifest-10.csv"),
          ],
          { confirmCount: 10 },
        ),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/sent: 10\s+failed: 0\s+skipped: 0/);
      expect(stub.requests.length).toBe(10);
      assertRedacted(r.stdout, r.stderr);
    } finally {
      stub.stop();
    }
  });

  test("confirm-count that does not match sendable count fails closed", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, [
        "--dry-run",
        "--test-to",
        "qa@example.com",
        "--manifest",
        join(PACKAGE, "manifest", "send-manifest-34.csv"),
      ]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/does not match sendable count 34/);
  });

  test("leftover placeholder", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, [
        "--dry-run",
        "--test-to",
        "qa@example.com",
        "--manifest",
        join(PACKAGE, "manifest", "send-manifest-placeholder.csv"),
      ]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/leftover placeholder/);
    assertRedacted(r.stdout, r.stderr);
  });

  test("duplicate recipients", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, [
        "--dry-run",
        "--test-to",
        "qa@example.com",
        "--manifest",
        join(PACKAGE, "manifest", "send-manifest-dup.csv"),
      ]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/duplicate sendable recipient/);
  });

  test("duplicate codes", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, [
        "--dry-run",
        "--test-to",
        "qa@example.com",
        "--codes-file",
        join(FIXTURES, "codes-fake-dup.md"),
      ]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/duplicate/);
  });

  test("missing key", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--dry-run", "--test-to", "qa@example.com"]), {
      BREVO_API_KEY: "",
    });
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/missing BREVO_API_KEY/);
  });

  test("--send without --confirm-count", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--send"], { confirmCount: null }), { BREVO_API_KEY: KEY });
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/--confirm-count/);
  });

  test("bad --confirm-count", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--send", "--confirm-count", "34"]), { BREVO_API_KEY: KEY });
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/does not match sendable count 35|bad --confirm-count/);
  });

  test("QA hash mismatch fails closed", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, [
        "--dry-run",
        "--test-to",
        "qa@example.com",
        "--qa-hashes",
        join(FIXTURES, "qa-v5-mismatched.txt"),
      ]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/disagree|hash mismatch/);
  });

  test("non-localhost --api-base is rejected", async () => {
    const wd = await workdir();
    const r = await runCli(
      baseArgs(wd, ["--dry-run", "--test-to", "qa@example.com", "--api-base", "https://api.brevo.com"]),
      { BREVO_API_KEY: KEY },
    );
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/localhost/);
  });
});

describe("dry-run and send against local stub", () => {

  test("dry-run does not write the send ledger; later --send still sends 35", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const dry = await runCli(
        baseArgs(wd, ["--dry-run", "--test-to", "qa-test@example.com", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(dry.exit).toBe(0);
      expect(dry.stdout).toMatch(/test-sample sent: 1\s+failed: 0\s+skipped: 0/);
      const ledger = existsSync(wd.idem) ? readFileSync(wd.idem, "utf8").trim() : "";
      expect(ledger).toBe("");
      const send = await runCli(
        baseArgs(wd, ["--send", "--confirm-count", "35", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(send.exit).toBe(0);
      expect(send.stdout).toMatch(/sent: 35\s+failed: 0\s+skipped: 0/);
      expect(stub.requests.length).toBe(36);
      expect(stub.requests[0]?.to).toEqual(["qa-test@example.com"]);
      assertRedacted(dry.stdout, dry.stderr);
      assertRedacted(send.stdout, send.stderr);
    } finally {
      stub.stop();
    }
  });

  test("no --api-base and no --live-api fails closed with no network call", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(wd, ["--dry-run", "--test-to", "qa-test@example.com"], { apiBase: null }),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(1);
      expect(r.stderr).toMatch(/missing --smtp or --live-api|missing --api-base|refusing to send|refusing to call the live API/);
      expect(stub.requests.length).toBe(0);
      assertRedacted(r.stdout, r.stderr);
    } finally {
      stub.stop();
    }
  });

  test("dry-run validates all and sends one sample to --test-to only", async () => {
    const stub = await startStub();
    const wd = await workdir();
    const codesMtime = statSync(CODES).mtimeMs;
    const codesSize = statSync(CODES).size;
    try {
      const r = await runCli(
        baseArgs(wd, ["--dry-run", "--test-to", "qa-test@example.com", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/test-sample sent: 1\s+failed: 0\s+skipped: 0/);
      expect(r.stdout).toContain(wd.assignment);
      expect(r.stdout).toMatch(/\(35\)/);
      expect(stub.requests.length).toBe(1);
      expect(stub.requests[0]?.to).toEqual(["qa-test@example.com"]);
      expect(stub.requests[0]?.to.some((e) => e.endsWith("@example.com") && e.startsWith("en-"))).toBe(false);
      expect(stub.requests[0]?.to).not.toContain("en-01@example.com");
      const assigned = JSON.parse(readFileSync(wd.assignment, "utf8")) as { id: string }[];
      expect(assigned.length).toBe(35);
      assertRedacted(r.stdout, r.stderr);
      const after = statSync(CODES);
      expect(after.mtimeMs).toBe(codesMtime);
      expect(after.size).toBe(codesSize);
    } finally {
      stub.stop();
    }
  });

  test("--send --confirm-count 35 delivers only to the 35 list addresses", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(wd, ["--send", "--confirm-count", "35", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/sent: 35\s+failed: 0\s+skipped: 0/);
      expect(stub.requests.length).toBe(35);
      const tos = stub.requests.flatMap((x) => x.to);
      expect(new Set(tos).size).toBe(35);
      for (const t of tos) expect(t.endsWith("@example.com")).toBe(true);
      expect(tos).not.toContain("qa-test@example.com");
      const idem = readFileSync(wd.idem, "utf8").trim().split("\n");
      expect(idem.length).toBe(35);
      for (const line of idem) {
        const rec = JSON.parse(line);
        expect(rec.recipientHash).toMatch(/^[a-f0-9]{64}$/);
        expect(rec.messageId).toMatch(/@stub\.local>/);
        for (const s of secrets()) expect(line).not.toContain(s);
      }
      assertRedacted(r.stdout, r.stderr);
    } finally {
      stub.stop();
    }
  });

  test("idempotent re-run skips already sent recipients", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const first = await runCli(
        baseArgs(wd, ["--send", "--confirm-count", "35", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(first.exit).toBe(0);
      const mid = stub.requests.length;
      expect(mid).toBe(35);
      const second = await runCli(
        baseArgs(wd, ["--send", "--confirm-count", "35", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(second.exit).toBe(0);
      expect(second.stdout).toMatch(/sent: 0\s+failed: 0\s+skipped: 35/);
      expect(stub.requests.length).toBe(35);
      assertRedacted(second.stdout, second.stderr);
    } finally {
      stub.stop();
    }
  });

  test("stops on the first Brevo error and does not retry", async () => {
    const stub = await startStub({ failOn: 3, failStatus: 400, failCode: "invalid_parameter", echoKeyInError: true });
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(wd, ["--send", "--confirm-count", "35", "--api-base", stub.base]),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(1);
      expect(stub.requests.length).toBe(3);
      expect(r.stdout).toMatch(/sent: 2\s+failed: 1/);
      expect(r.stderr).toMatch(/http 400/);
      expect(r.stderr).toMatch(/invalid_parameter/);
      // must not log the echoed key or raw body
      expect(r.stderr).not.toContain(KEY);
      expect(r.stderr).not.toContain("bad key");
      assertRedacted(r.stdout, r.stderr);
    } finally {
      stub.stop();
    }
  });

  test("label-matched vault-shaped codes send to the 35 list addresses", async () => {
    const stub = await startStub();
    const wd = await workdir();
    try {
      const r = await runCli(
        baseArgs(wd, [
          "--send",
          "--confirm-count",
          "35",
          "--api-base",
          stub.base,
          "--codes-file",
          join(FIXTURES, "codes-vault-shape.md"),
        ]),
        { BREVO_API_KEY: KEY },
      );
      expect(r.exit).toBe(0);
      expect(r.stdout).toMatch(/sent: 35\s+failed: 0\s+skipped: 0/);
      expect(stub.requests.length).toBe(35);
      assertRedacted(r.stdout, r.stderr);
    } finally {
      stub.stop();
    }
  });
});

describe("probe cli on fake file only", () => {
  test("prints masked structure and counts", async () => {
    const r = await runCli([process.execPath, "run", join(import.meta.dir, "../src/probe-cli.ts"), "--codes-file", CODES]);
    expect(r.exit).toBe(0);
    expect(r.stdout).toContain("total: 45");
    expect(r.stdout).toContain("unused: 40");
    expect(r.stdout).toContain("used: 5");
    expect(r.stdout).toContain("heading: Unused");
    expect(r.stdout).toContain("heading: Used");
    assertRedacted(r.stdout, r.stderr);
    expect(r.stdout).toContain("XXXX-XXXXXX-####-XXXXXXXX");
  });
});
