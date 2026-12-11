import { expect, test } from "bun:test";
import { mkdtempSync, existsSync, readFileSync, readdirSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runProcess } from "../src/runner";

test("pre-cancelled dispatches never spawn; a live peer can still write its marker", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-dispatch-prestart-"));
  try {
    const exercise = (label: string, signal?: AbortSignal) => {
      const file = join(dir, label + ".txt");
      let starts = 0;
      const promise = runProcess({
        command: process.execPath,
        args: ["-e", 'await Bun.write(process.argv.at(-1)!, "ran")', file],
        cwd: dir,
        timeoutMs: 4000,
        onSpawn: () => { starts++; },
      }, signal);
      return { file, promise, starts: () => starts };
    };
    const controller = new AbortController();
    controller.abort();
    const cancelled = Array.from({length: 16}, (_, i) => exercise("cancelled-" + i, controller.signal));
    const normal = exercise("normal");
    const [result, ...cancelledResults] = await Promise.all([normal.promise, ...cancelled.map((probe) => probe.promise)]);
    for (const [i, probe] of cancelled.entries()) {
      const result = cancelledResults[i]!;
      expect(probe.starts()).toBe(0);
      expect(result.pid).toBeUndefined();
      expect(result.cancelled).toBe(true);
      expect(result.timedOut).toBe(false);
      expect(existsSync(probe.file)).toBe(false);
    }
    expect(result.exitCode).toBe(0);
    expect(result.cancelled).toBe(false);
    expect(normal.starts()).toBe(1);
    expect(readFileSync(normal.file, "utf8")).toBe("ran");
  } finally {
    for (const name of readdirSync(dir)) if (/^(normal|cancelled-[0-9]+)\.txt$/.test(name)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  }
});
