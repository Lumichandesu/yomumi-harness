import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listNewestTasks, scanTasks } from '../src/taskfile';

test('adaptive task listing preserves full-scan ordering, fallbacks and fresh edits', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-adaptive-list-'));
  const best = join(root, 'a.md');
  const note = (id: string, created: string, request: string) =>
    '\uFEFF---\r\ntype: agent-task\r\nid: ' + id + '\r\ncreated: ' + created + '\r\n---\r\n## Request\r\n' + request;
  const compare = (limit: number) => expect(listNewestTasks(root, limit)).toEqual(
    scanTasks(root).sort((a, b) => b.created.localeCompare(a.created)).slice(0, limit),
  );
  try {
    writeFileSync(best, note('best', '2026-12-13', 'old'));
    compare(1);
    for (let n = 0; n < 160; n++) {
      writeFileSync(join(root, 'note-' + n + '.md'), note('item-' + n, n % 2 ? '2026-12-13' : '2026-12-12', 'ไทย・日本語'));
    }
    writeFileSync(join(root, 'numeric.md'), note('numeric', '99', 'legacy'));
    writeFileSync(join(root, 'invalid.md'), '---\ntype: agent-task');
    for (const limit of [1, 20, 64, 100, -1, 0, 1.5, 101]) compare(limit);
    writeFileSync(best, note('best', '2026-12-13', 'new'));
    compare(20);
    expect(listNewestTasks(root, 20).find((task) => task.id === 'best')?.request).toBe('new');
    writeFileSync(best, note('best', '2026-12-13', 'a'.repeat(4_200_000)));
    compare(20);
  } finally {
    if (root.startsWith(join(tmpdir(), 'harness-adaptive-list-'))) rmSync(root, { recursive: true, force: true });
  }
});
