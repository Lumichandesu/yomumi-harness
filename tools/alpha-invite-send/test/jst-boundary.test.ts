import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { jst0700Boundary } from "../src/jst-boundary";

describe("JST 07:00 StartBoundary", () => {
  test("date only becomes 07:00+09:00", () => {
    expect(jst0700Boundary("2026-12-10")).toBe("2026-12-10T07:00:00+09:00");
  });

  test("explicit +09:00 at 07:00 is kept", () => {
    expect(jst0700Boundary("2026-12-10T07:00:00+09:00")).toBe("2026-12-10T07:00:00+09:00");
  });

  test("the instant is 05:00 on a UTC+7 (Bangkok) clock", () => {
    const boundary = jst0700Boundary("2026-12-10");
    const instant = new Date(boundary);
    const bkk = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(instant);
    const jst = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tokyo",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(instant);
    expect(bkk).toBe("05:00");
    expect(jst).toBe("07:00");
  });

  test("fails closed on a non-JST offset, a different time, or a bad date", () => {
    expect(() => jst0700Boundary("2026-12-10T07:00:00+07:00")).toThrow(/\+09:00/);
    expect(() => jst0700Boundary("2026-12-10T07:00:00Z")).toThrow(/\+09:00/);
    expect(() => jst0700Boundary("2026-12-10T05:00:00")).toThrow(/07:00 JST/);
    expect(() => jst0700Boundary("2026-02-30")).toThrow(/invalid calendar date/);
    expect(() => jst0700Boundary("")).toThrow(/StartAt must be/);
    expect(() => jst0700Boundary("10 Dec 2026")).toThrow(/StartAt must be/);
  });

  test("register script writes the explicit +09:00 StartBoundary and requires -StartAt", () => {
    const src = readFileSync(join(import.meta.dir, "../scripts/Register-AlphaInviteSendTask.ps1"), "utf8");
    expect(src).toMatch(/\[Parameter\(Mandatory = \$true\)\]\[string\]\$StartAt/);
    expect(src).toMatch(/\$trigger\.StartBoundary = \$boundary/);
    expect(src).toMatch(/T07:00:00\+09:00/);
    expect(src).not.toMatch(/New-ScheduledTaskTrigger -Once -At \$StartAt/);
  });
});
