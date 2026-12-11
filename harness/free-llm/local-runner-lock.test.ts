import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { acquireRunnerLock } from "./local-runner-lock";

test("second writer cannot take over; release is safe to repeat and a new owner retains its lock", () => {
  const dir = mkdtempSync(join(tmpdir(), "harness-lock-"));
  const path = join(dir, "shared.lock");
  try {
    const first = acquireRunnerLock(path);
    expect(() => acquireRunnerLock(path)).toThrow("runner lock is occupied");
    expect(existsSync(path)).toBe(true);
    first();
    const second = acquireRunnerLock(path);
    first();
    expect(existsSync(path)).toBe(true);
    second();
    expect(existsSync(path)).toBe(false);
  } finally {
    if (existsSync(path)) unlinkSync(path);
    rmdirSync(dir);
  }
});
