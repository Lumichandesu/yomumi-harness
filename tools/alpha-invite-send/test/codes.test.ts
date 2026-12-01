import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MarkdownCodesParser, formatProbe } from "../src/codes";
import { maskCode } from "../src/redaction";
import { FIXTURES } from "./helpers";

const parser = new MarkdownCodesParser();

describe("markdown codes parser", () => {
  test("parses a list with used/unused sections", () => {
    const md = readFileSync(join(FIXTURES, "codes-fake.md"), "utf8");
    const r = parser.parse(md);
    expect(r.unused.length).toBe(40);
    expect(r.used.length).toBe(5);
    expect(r.total).toBe(45);
    expect(r.unused[0]).toBe("FAKE-INVITE-0001-TESTCODE");
    expect(r.sections.map((s) => s.heading)).toContain("Unused");
    expect(r.sections.map((s) => s.heading)).toContain("Used");
  });

  test("parses a table layout", () => {
    const r = parser.parse(readFileSync(join(FIXTURES, "codes-table.md"), "utf8"));
    expect(r.unused).toEqual(["FAKE-TABLE-0001-TESTCODE", "FAKE-TABLE-0002-TESTCODE"]);
    expect(r.sections[0]?.layout).toBe("table");
  });

  test("parses a fenced code block", () => {
    const r = parser.parse(readFileSync(join(FIXTURES, "codes-codeblock.md"), "utf8"));
    expect(r.unused).toEqual(["FAKE-BLOCK-0001-TESTCODE", "FAKE-BLOCK-0002-TESTCODE"]);
    expect(r.sections[0]?.layout).toBe("codeblock");
  });

  test("fails closed on a code with no used/unused marker", () => {
    expect(() => parser.parse(readFileSync(join(FIXTURES, "codes-ambiguous.md"), "utf8"))).toThrow(
      /no used\/unused marker|ambiguous/,
    );
  });

  test("fails closed on duplicate codes", () => {
    expect(() => parser.parse(readFileSync(join(FIXTURES, "codes-fake-dup.md"), "utf8"))).toThrow(/duplicate/);
  });

  test("fails closed on conflicting markers", () => {
    expect(() =>
      parser.parse("# Unused\n\n- `FAKE-INVITE-0001-TESTCODE` used\n"),
    ).toThrow(/ambiguous|conflicting/);
  });
});

describe("probe mask", () => {
  test("stdout never contains a real fake code", () => {
    const md = readFileSync(join(FIXTURES, "codes-fake.md"), "utf8");
    const r = parser.parse(md);
    const out = formatProbe(r, "codes-fake.md");
    for (const c of [...r.unused, ...r.used]) {
      expect(out.includes(c)).toBe(false);
      expect(out).toContain(maskCode(c));
    }
    expect(out).toContain("total: 45");
    expect(out).toContain("unused: 40");
    expect(out).toContain("used: 5");
    expect(maskCode("FAKE-INVITE-0001-TESTCODE")).toBe("XXXX-XXXXXX-####-XXXXXXXX");
  });
});

describe("vault-shaped table", () => {
  test("parses active/revoked 20-char punctuation codes and label ids", () => {
    const md = readFileSync(join(FIXTURES, "codes-vault-shape.md"), "utf8");
    const r = parser.parse(md);
    expect(r.unused.length).toBe(35);
    expect(r.used.length).toBe(0);
    expect(r.entries.length).toBe(35);
    expect(r.entries[0]?.id).toBe("EN-01");
    expect(r.entries[0]?.status).toBe("unused");
    expect(r.entries[0]?.value.length).toBe(20);
    expect(r.entries[0]?.value).toContain("*");
    const out = formatProbe(r, "codes-vault-shape.md");
    for (const e of r.entries) {
      expect(out.includes(e.value)).toBe(false);
    }
  });

  test("parses multiple appended vault tables, skipping repeated headers and separators", () => {
    const md = readFileSync(join(FIXTURES, "codes-vault-multitable.md"), "utf8");
    const r = parser.parse(md);
    expect(r.unused.length).toBe(5);
    expect(r.used.length).toBe(0);
    const ids = r.entries.map((e) => e.id).sort();
    expect(ids).toEqual(["MT-01", "MT-02", "MT-03", "MT-04", "MT-05"]);
    const mt02 = r.entries.find((e) => e.id === "MT-02");
    expect(mt02?.status).toBe("unused");
    expect(mt02?.value).toBe("FAKEB2*INV@02.!!XXXX");
    const out = formatProbe(r, "codes-vault-multitable.md");
    for (const e of r.entries) {
      expect(out.includes(e.value)).toBe(false);
    }
  });

  test("fails closed on duplicate active labels across tables", () => {
    expect(() => parser.parse(readFileSync(join(FIXTURES, "codes-vault-dup-active.md"), "utf8"))).toThrow(
      /duplicate active label MT-09/,
    );
  });
});
