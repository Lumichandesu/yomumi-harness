import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createWorktree, removeIfPristine } from '../src/worktree';

test('refuses cleanup if it cannot verify the exact base and preserves the worktree', () => {
  const prefix = join(tmpdir(), 'dispatch-cleanup-failclosed-');
  const tmp = mkdtempSync(prefix);
  try {
    const git = (...args: string[]) => {
      const v = spawnSync('git', args, { cwd: tmp, encoding: 'utf8', windowsHide: true });
      if (v.status !== 0) throw new Error(v.stderr ?? 'git failed');
    };
    git('init', '-q', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'fixture');
    const tree = createWorktree({ cwd: tmp, agent: 'codex', topic: 'cleanup guard',
      id: '261213-230000-a1b2', root: join(tmp, 'worktrees'), fetch: false, base: 'main' });
    expect(removeIfPristine({ ...tree, base: 'refs/heads/absent-for-cleanup' })).toBe(false);
    expect(existsSync(tree.path)).toBe(true);
    expect(removeIfPristine(tree)).toBe(true);
  } finally {
    if (tmp.startsWith(prefix)) rmSync(tmp, { recursive: true, force: true });
  }
});