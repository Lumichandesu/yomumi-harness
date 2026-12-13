import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listTaskFiles, scanTasks } from '../src/taskfile';

test('task enumeration retains order, legacy links, and excludes directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'harness-dirent-scan-'));
  try {
    const first = join(root, 'A-\u0e44\u0e17\u0e22.MD');
    const second = join(root, 'z-renamed.md');
    const task = (id: string) => `---\ntype: agent-task\nid: ${id}\n---\n`;
    writeFileSync(first, task('a'));
    writeFileSync(second, task('b'));
    writeFileSync(join(root, 'not-a-note.txt'), task('ignore'));
    mkdirSync(join(root, 'directory.md'));
    symlinkSync(join(root, 'directory.md'), join(root, 'junction.md'), 'junction');
    const paths = [first, second];
    const ids = ['a', 'b'];
    try {
      const link = join(root, 'link.md');
      symlinkSync(first, link, 'file');
      paths.splice(1, 0, link);
      ids.splice(1, 0, 'a');
      symlinkSync(join(root, 'missing-target.md'), join(root, 'dangling.md'), 'file');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EACCES' && code !== 'ENOTSUP') throw error;
    }
    expect(listTaskFiles(root)).toEqual(paths);
    expect(scanTasks(root).map((x) => x.id)).toEqual(ids);
    expect(listTaskFiles(join(root, 'absent'))).toEqual([]);
  } finally {
    if (root.startsWith(join(tmpdir(), 'harness-dirent-scan-'))) rmSync(root, { recursive: true, force: true });
  }
});