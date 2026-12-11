import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTaskFile } from '../src/taskfile';

test('task lookup preserves canonical order and finds renamed tasks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-dispatch-task-lookup-'));
  try {
    const canonical = join(dir, '10_target_auto.MD');
    const legacy = join(dir, 'renamed.md');
    mkdirSync(join(dir, '00_target_auto.md'));
    writeFileSync(join(dir, '20_target_auto.md'), '');
    writeFileSync(canonical, '');
    writeFileSync(legacy, '---\ntype: agent-task\nid: legacy\n---\n');
    expect(findTaskFile(dir, 'target')).toBe(canonical);
    expect(findTaskFile(dir, 'legacy')).toBe(legacy);
    expect(findTaskFile(dir, 'not-found')).toBeNull();
    expect(findTaskFile(join(dir, 'not-found'), 'target')).toBeNull();
  } finally {
    if (dir.startsWith(join(tmpdir(), 'agent-dispatch-task-lookup-'))) rmSync(dir, { recursive: true });
  }
});