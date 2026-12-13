/**
 * Dedicated git worktree + branch `<agent>/<topic>` for write tasks, cut from origin/main or from an
 * explicit, validated base ref (a local branch or a remote-tracking ref) when the work depends on it.
 * The dispatcher never pushes and never commits for the agent; changes stay uncommitted for review.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { slug } from './util';

export interface Worktree {
  repo: string;
  path: string;
  branch: string;
  base: string;
  warnings: string[];
}

function git(args: string[], cwd: string, timeout = 60000): { ok: boolean; out: string; err: string } {
  const r = spawnSync('git', args, {
    cwd,
    windowsHide: true,
    encoding: 'utf8',
    timeout,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

/** Root of the main checkout (not of a linked worktree), via the common git dir. */
export function mainRepoRoot(cwd: string): string {
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  if (!top.ok) throw new Error(`${cwd} is not inside a git repository`);
  const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd);
  if (common.ok && /[\\/]\.git$/.test(common.out)) return resolve(dirname(common.out));
  return resolve(top.out);
}

export const DEFAULT_BASE = 'origin/main';
const REF_RE = /^(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

/** Syntax check for a base ref: a branch-like name, no options, ranges, reflog or revision syntax. */
export function checkBaseRefSyntax(ref: string): void {
  if (!REF_RE.test(ref) || ref.endsWith('.lock') || ref.endsWith('/') || ref.endsWith('.')) {
    throw new Error(`base_ref "${ref}" is not a plain branch name (letters, digits, . _ / -; no "..", no leading "-")`);
  }
}

/**
 * Resolve a base ref in the repo of `cwd`: a local branch (refs/heads/<ref>) or a remote-tracking
 * branch (refs/remotes/<ref>). Tags, SHAs and other revision syntax are refused, so a task cannot be
 * cut from something unexpected. Returns the full ref name and its commit.
 */
export function resolveBaseRef(cwd: string, ref: string): { ref: string; commit: string } {
  checkBaseRefSyntax(ref);
  const repo = mainRepoRoot(cwd);
  for (const full of [`refs/heads/${ref}`, `refs/remotes/${ref}`]) {
    const r = git(['rev-parse', '--verify', '--quiet', `${full}^{commit}`], repo);
    if (r.ok && r.out) return { ref: full, commit: r.out };
  }
  throw new Error(`base_ref "${ref}" is neither a local branch nor a remote-tracking branch in ${repo}`);
}

export function createWorktree(opts: { cwd: string; agent: string; topic: string; id: string; root?: string; fetch?: boolean; base?: string }): Worktree {
  const warnings: string[] = [];
  const repo = mainRepoRoot(opts.cwd);
  const wanted = opts.base || DEFAULT_BASE;
  const remote = /^origin\/(.+)$/.exec(wanted);
  if (opts.fetch !== false && remote) {
    const f = git(['fetch', '--quiet', 'origin', remote[1]], repo, 120000);
    if (!f.ok) warnings.push(`git fetch origin ${remote[1]} failed; using the local ${wanted} ref (${f.err.split('\n')[0]})`);
  }
  let base: string;
  if (opts.base) {
    base = resolveBaseRef(repo, opts.base).ref;
  } else {
    base = DEFAULT_BASE;
    if (!git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], repo).ok) {
      throw new Error(`${repo} has no ${base}; cannot create a worktree`);
    }
  }
  const topic = slug(opts.topic, 32);
  let branch = `${opts.agent}/${topic}`;
  if (git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], repo).ok) branch = `${branch}-${opts.id.slice(-4)}`;
  const root = opts.root ?? join(repo, '.claude', 'worktrees');
  let path = join(root, `${opts.agent}-${topic}`);
  if (existsSync(path)) path = `${path}-${opts.id.slice(-4)}`;
  if (!isAbsolute(path)) path = resolve(path);
  const add = git(['worktree', 'add', '-b', branch, path, base], repo, 300000);
  if (!add.ok) throw new Error(`git worktree add failed: ${add.err.split('\n').slice(0, 3).join(' ')}`);
  return { repo, path, branch, base, warnings };
}

export function worktreeChanges(path: string, base = DEFAULT_BASE): { status: string; diffStat: string; commitsAhead: number } {
  const status = git(['status', '--porcelain'], path).out;
  const diffStat = git(['diff', '--stat', 'HEAD'], path).out;
  const ahead = parseInt(git(['rev-list', '--count', `${base}..HEAD`], path).out, 10) || 0;
  return { status, diffStat, commitsAhead: ahead };
}

/** Remove a worktree we created only if nothing was changed or committed in it. */
export function removeIfPristine(wt: Worktree): boolean {
  // A failed status/base check is not proof of a pristine worktree.
  const status = git(['status', '--porcelain'], wt.path);
  if (!status.ok || status.out) return false;
  const ahead = git(['rev-list', '--count', `${wt.base}..HEAD`], wt.path);
  if (!ahead.ok || ahead.out !== '0') return false;
  const rm = git(['worktree', 'remove', wt.path], wt.repo);
  if (!rm.ok) return false;
  git(['branch', '-d', wt.branch], wt.repo);
  return true;
}
