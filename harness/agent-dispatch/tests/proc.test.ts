import { expect, test } from 'bun:test';
import * as direct from 'node:child_process';
import { childProcess } from '../src/proc';

test('the lazily loaded child_process is the module itself, loaded once', () => {
  const first = childProcess();
  expect(first).toBe(childProcess());
  expect(first.spawnSync).toBe(direct.spawnSync);
  expect(first.spawn).toBe(direct.spawn);
  expect(first.execFile).toBe(direct.execFile);
  const r = first.spawnSync(process.execPath, ['-e', 'console.log(6 * 7)'], { encoding: 'utf8' });
  expect(r.stdout.trim()).toBe('42');
});
