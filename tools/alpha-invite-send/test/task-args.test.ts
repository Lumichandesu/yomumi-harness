import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { quoteTaskArg, joinTaskArguments } from "../src/task-args";

describe("scheduled task argument quoting", () => {
  test("quotes a wave cell and a path with spaces", () => {
    const wave = "W1 2026-12-03 07:00 BKK";
    const codesPath = String.raw`D:\Projects\Knowledge\Yomumi Alpha Codes.md`;
    expect(quoteTaskArg(wave)).toBe(`"${wave}"`);
    expect(quoteTaskArg(codesPath)).toBe(`"${codesPath}"`);
    const joined = joinTaskArguments([
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      String.raw`D:\Projects\tool\scripts\run-real-send.ps1`,
      "-CodesFile",
      codesPath,
      "-ConfirmCount",
      "284",
      "-Wave",
      wave,
    ]);
    expect(joined).toContain(`-Wave "${wave}"`);
    expect(joined).toContain(`-CodesFile "${codesPath}"`);
    expect(joined).toContain("-ConfirmCount 284");
    expect(joined).not.toContain("-Wave W1 ");
  });

  test("register script quotes every argument with Quote-TaskArg", () => {
    const src = readFileSync(join(import.meta.dir, "../scripts/Register-AlphaInviteSendTask.ps1"), "utf8");
    expect(src).toMatch(/function Quote-TaskArg/);
    expect(src).toMatch(/ForEach-Object \{ Quote-TaskArg \$_ \}/);
    expect(src).toMatch(/'-CodesFile', \$CodesFile/);
    expect(src).toMatch(/'-Wave', \$Wave/);
  });
});

describe("scheduled task argument escaping", () => {
  test("escapes dollar and backtick in wave text for PowerShell", () => {
    const wave = 'W1 $x `tick';
    const quoted = quoteTaskArg(wave);
    expect(quoted.startsWith('"')).toBe(true);
    expect(quoted.endsWith('"')).toBe(true);
    expect(quoted).toContain("`$x");
    expect(quoted).toContain("``tick");
    expect(quoted).not.toContain('\\"');
  });
});
