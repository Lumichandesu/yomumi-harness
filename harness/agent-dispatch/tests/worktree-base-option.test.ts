/**
 * The base of a write task is validated when the task is submitted, but the set-up reads it again from
 * the task note, and what follows "origin/" is handed to `git fetch`. A base that looks like a git
 * option must never be read as one there: `--upload-pack=<program>` makes git run that program.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorktree, createWorktreeAsync } from '../src/worktree';

const tmp = mkdtempSync(join(tmpdir(), 'agent-dispatch-wtopt-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const git = (args: string[], cwd: string): string => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

let n = 0;
function makeRepo(): { dir: string; repo: string } {
  const dir = join(tmp, `r${++n}`);
  mkdirSync(dir);
  const origin = join(dir, 'origin.git');
  const repo = join(dir, 'repo');
  git(['init', '-q', '--bare', '-b', 'main', origin], dir);
  git(['init', '-q', '-b', 'main', repo], dir);
  git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], repo);
  git(['remote', 'add', 'origin', origin], repo);
  git(['push', '-q', 'origin', 'main'], repo);
  return { dir, repo };
}

describe('a base ref is never a git option', () => {
  test.skipIf(process.platform === 'win32')('a base that fails the name check is refused before git fetch sees it', async () => {
    const { dir, repo } = makeRepo();
    const marker = join(dir, 'marker');
    const program = join(dir, 'program.sh');
    writeFileSync(program, `#!/bin/sh\ntouch "${marker}"\nexit 1\n`, { mode: 0o755 });
    const opts = { cwd: repo, agent: 'codex', topic: 'opt', id: '261215-000000-aaaa', root: join(dir, 'w'), base: `origin/--upload-pack=${program}` };
    expect(() => createWorktree(opts)).toThrow(/is not a plain branch name/);
    await expect(createWorktreeAsync(opts)).rejects.toThrow(/is not a plain branch name/);
    expect(existsSync(marker)).toBe(false);
  });

  test('a base that passes the name check and starts with dashes is a ref to git fetch, not an option', async () => {
    const { dir, repo } = makeRepo();
    // A remote-tracking ref the remote no longer has: `git fetch --prune` would delete it.
    git(['update-ref', 'refs/remotes/origin/gone', git(['rev-parse', 'HEAD'], repo)], repo);
    const opts = { cwd: repo, agent: 'codex', topic: 'opt', id: '261215-000000-bbbb', root: join(dir, 'w'), base: 'origin/--prune' };
    expect(() => createWorktree(opts)).toThrow(/neither a local branch nor a remote-tracking branch/);
    await expect(createWorktreeAsync(opts)).rejects.toThrow(/neither a local branch nor a remote-tracking branch/);
    expect(git(['rev-parse', '--verify', '--quiet', 'refs/remotes/origin/gone'], repo)).not.toBe('');
  });

  test('an ordinary remote base is still fetched', () => {
    const { dir, repo } = makeRepo();
    // The remote moves on; the local origin/main is one commit behind until the set-up fetches.
    const other = join(dir, 'other');
    git(['clone', '-q', join(dir, 'origin.git'), other], dir);
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'second'], other);
    git(['push', '-q', 'origin', 'main'], other);
    const tip = git(['rev-parse', 'HEAD'], other);
    for (const [i, base] of [undefined, 'origin/main'].entries()) {
      const wt = createWorktree({ cwd: repo, agent: 'codex', topic: `fetch ${i}`, id: '261215-000000-cccc', root: join(dir, 'w'), ...(base ? { base } : {}) });
      expect(wt.warnings).toEqual([]);
      expect(git(['rev-parse', 'HEAD'], wt.path)).toBe(tip);
    }
  });
});
