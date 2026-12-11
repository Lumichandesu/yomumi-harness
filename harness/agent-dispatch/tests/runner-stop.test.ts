import { expect, test } from 'bun:test';
import { runProcess } from '../src/runner';

for (const first of ['cancelled', 'timedOut'] as const) {
  test('runner preserves the first stop: ' + first, async () => {
    const controller = new AbortController();
    const requested: number[] = [];
    let spawned = 0;
    const result = await runProcess({
      command: process.execPath,
      args: ['-e', 'await Bun.sleep(400)'],
      cwd: import.meta.dir,
      timeoutMs: 40,
      onSpawn: (pid) => {
        spawned = pid;
        if (first === 'cancelled') controller.abort();
      },
    }, controller.signal, (pid) => {
      // Simulate delayed termination without killing any process. The child exits by itself.
      requested.push(pid);
      if (first === 'timedOut') controller.abort();
    });
    expect(spawned).toBeGreaterThan(0);
    expect(result.pid).toBe(spawned);
    expect(result.exitCode).toBe(0);
    expect(result.cancelled).toBe(first === 'cancelled');
    expect(result.timedOut).toBe(first === 'timedOut');
    expect(requested).toEqual([spawned]);
  });
}