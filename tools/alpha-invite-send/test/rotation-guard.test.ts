import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BREVO_TEMPLATE_OPENER, prepare, refreshRotated } from "../src/send";
import type { CodeEntry } from "../src/codes";
import type { ManifestRow } from "../src/manifest";
import { MANIFEST, PACKAGE, QA, workdir } from "./helpers";

const NOTE_HEAD = ["# Fake vault-shaped codes", "", "| label | group | code | status | expires |", "| --- | --- | --- | --- | --- |"];
const row = (label: string, code: string, status = "active") =>
  `| ${label} | intl_partner | ${code ? `\`${code}\`` : ""} | ${status} | 2026-12-31T00:00:00.000Z |`;

/** A two-row manifest (EN-01, EN-02) from the fixture package, so a small labelled note covers it. */
function twoRowManifest(dir: string): string {
  const lines = readFileSync(MANIFEST, "utf8").split(/\r?\n/);
  const out = join(dir, "manifest.csv");
  writeFileSync(out, [lines[0], ...lines.filter((l) => /^EN-0[12],/.test(l))].join("\n") + "\n");
  return out;
}

function args(wd: { dir: string; assignment: string; idem: string }, manifestPath: string, codesFile: string) {
  return {
    mode: "dry-run" as const, confirmCount: 2, manifestPath, codesFile, packageDir: PACKAGE, qaHashesPath: QA,
    assignmentFile: wd.assignment, idempotencyFile: wd.idem, throttleMs: 0,
    from: "official@yomumi.moe", replyTo: "support-drafter@yomumi.moe", apiKey: "TESTONLY",
  };
}

describe("Brevo template syntax guard", () => {
  test("matches only the three openers Brevo breaks on", () => {
    for (const bad of ["ab{{cd", "ab{%cd", "ab{#cd"]) expect(BREVO_TEMPLATE_OPENER.test(bad)).toBe(true);
    for (const ok of ["ab{cd}", "ab}}cd", "ab%}cd", "ab#}cd", "%ab%", "#a#", "a&b@c[d]", "{a{b"]) {
      expect(BREVO_TEMPLATE_OPENER.test(ok)).toBe(false);
    }
  });

  test("prepare refuses a wave whose code holds {{ and names the row, never the code", async () => {
    const wd = await workdir();
    const note = join(wd.dir, "note.md");
    writeFileSync(note, [...NOTE_HEAD, row("EN-01 Example", "FAKE01{{INVT=01!XXXX"), row("EN-02 Example", "FAKE02*INVT=02!XXXX")].join("\n") + "\n");
    const err = await prepare(args(wd, twoRowManifest(wd.dir), note)).then(() => null, (e: Error) => e);
    expect(err).not.toBeNull();
    expect(err!.message).toContain("EN-01");
    expect(err!.message).toContain("template syntax");
    expect(err!.message).not.toContain("FAKE01");
  });
});

describe("rotated codes", () => {
  test("refreshRotated drops a stale assignment for this wave only", () => {
    const entries: CodeEntry[] = [
      { value: "NEW-CODE-0001-XXXXXX", status: "unused", id: "EN-01" },
      { value: "SAME-CODE-002-XXXXXX", status: "unused", id: "EN-02" },
    ];
    const rows = [{ id: "EN-01" }, { id: "EN-02" }] as ManifestRow[];
    const previous = [
      { id: "EN-01", email: "a@example.com", code: "OLD-CODE-0001-XXXXXX" },
      { id: "EN-02", email: "b@example.com", code: "SAME-CODE-002-XXXXXX" },
      { id: "EN-09", email: "c@example.com", code: "OTHER-WAVE-09-XXXXXX" },
    ];
    expect(refreshRotated(previous, rows, entries).map((a) => a.id)).toEqual(["EN-02", "EN-09"]);
    expect(refreshRotated(previous, rows, [])).toBe(previous);
  });

  test("after a rotation the next prepare sends the note's new code, not the revoked one", async () => {
    const wd = await workdir();
    const manifest = twoRowManifest(wd.dir);
    const note = join(wd.dir, "note.md");
    writeFileSync(note, [...NOTE_HEAD, row("EN-01 Example", "FAKE01*OLD=01!XXXXX"), row("EN-02 Example", "FAKE02*INVT=02!XXXX")].join("\n") + "\n");
    const first = await prepare(args(wd, manifest, note));
    expect(first.rendered.find((r) => r.row.id === "EN-01")!.assignment.code).toBe("FAKE01*OLD=01!XXXXX");
    // what issue-alpha-code.ts --rotate-file leaves: the old row revoked with a blank code, the new row after it
    writeFileSync(note, [...NOTE_HEAD, row("EN-01 Example", "", "revoked"), row("EN-01 Example", "FAKE01*NEW=01!XXXXX"), row("EN-02 Example", "FAKE02*INVT=02!XXXX")].join("\n") + "\n");
    const second = await prepare(args(wd, manifest, note));
    const en01 = second.rendered.find((r) => r.row.id === "EN-01")!;
    expect(en01.assignment.code).toBe("FAKE01*NEW=01!XXXXX");
    expect(en01.text).toContain("FAKE01*NEW=01!XXXXX");
    expect(en01.text).not.toContain("FAKE01*OLD=01!XXXXX");
    expect(second.rendered.find((r) => r.row.id === "EN-02")!.assignment.code).toBe("FAKE02*INVT=02!XXXX");
    expect(JSON.parse(readFileSync(wd.assignment, "utf8")).find((a: { id: string }) => a.id === "EN-01").code).toBe("FAKE01*NEW=01!XXXXX");
  });
});
