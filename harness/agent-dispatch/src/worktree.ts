/**
 * Dedicated git worktree + branch `<agent>/<topic>` for write tasks, cut from origin/main or from an
 * explicit, validated base ref (a local branch or a remote-tracking ref) when the work depends on it.
 * The dispatcher never pushes and never commits for the agent; changes stay uncommitted for review.
 */
import { childProcess } from './proc';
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

export interface CreateWorktreeOptions {
  cwd: string;
  agent: string;
  topic: string;
  id: string;
  root?: string;
  fetch?: boolean;
  base?: string;
}

interface GitResult {
  ok: boolean;
  out: string;
  err: string;
}

interface GitCall {
  args: string[];
  cwd: string;
  timeout?: number;
}

/**
 * The steps below are written once, as generators that yield the git commands they need and get each
 * result back. `runSync` runs them on the calling thread, as before. `runAsync` runs the same steps
 * without holding the thread, so a dispatcher that sets up a worktree (a fetch over the network and a
 * checkout) still answers its other callers and still drains the output of an agent that is running.
 */
type Steps<T> = Generator<GitCall, T, GitResult>;

const gitEnv = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' });

function git(args: string[], cwd: string, timeout = 60000): GitResult {
  const r = childProcess().spawnSync('git', args, {
    cwd,
    windowsHide: true,
    encoding: 'utf8',
    timeout,
    env: gitEnv(),
  });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

function gitAsync(args: string[], cwd: string, timeout = 60000): Promise<GitResult> {
  return new Promise((done) => {
    try {
      const child = childProcess().execFile('git', args, { cwd, windowsHide: true, encoding: 'utf8', timeout, env: gitEnv() }, (error, stdout, stderr) => {
        done({ ok: !error, out: String(stdout ?? '').trim(), err: String(stderr ?? '').trim() });
      });
      // spawnSync gives git a closed stdin; do the same here.
      child.stdin?.end();
    } catch (e) {
      done({ ok: false, out: '', err: (e as Error).message });
    }
  });
}

function runSync<T>(steps: Steps<T>): T {
  let r = steps.next();
  while (!r.done) r = steps.next(git(r.value.args, r.value.cwd, r.value.timeout));
  return r.value;
}

async function runAsync<T>(steps: Steps<T>): Promise<T> {
  let r = steps.next();
  while (!r.done) r = steps.next(await gitAsync(r.value.args, r.value.cwd, r.value.timeout));
  return r.value;
}

function rootFrom(top: string, common: string | null): string {
  if (common !== null && /[\\/]\.git$/.test(common)) return resolve(dirname(common));
  return resolve(top);
}

function* mainRepoRootSteps(cwd: string): Steps<string> {
  // One git process answers both questions. Anything but exactly two lines (not a work tree, or a git
  // that does not know --path-format) is asked the earlier way, one question at a time.
  const both: GitResult = yield { args: ['rev-parse', '--show-toplevel', '--path-format=absolute', '--git-common-dir'], cwd };
  if (both.ok) {
    const lines = both.out.split(/\r?\n/);
    if (lines.length === 2 && lines[0] && lines[1]) return rootFrom(lines[0], lines[1]);
  }
  const top: GitResult = yield { args: ['rev-parse', '--show-toplevel'], cwd };
  if (!top.ok) throw new Error(`${cwd} is not inside a git repository`);
  const common: GitResult = yield { args: ['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd };
  return rootFrom(top.out, common.ok ? common.out : null);
}

/** Root of the main checkout (not of a linked worktree), via the common git dir. */
export function mainRepoRoot(cwd: string): string {
  return runSync(mainRepoRootSteps(cwd));
}

export const DEFAULT_BASE = 'origin/main';
const REF_RE = /^(?!.*\.\.)(?!.*\/\/)(?!.*@\{)[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;

/** Syntax check for a base ref: a branch-like name, no options, ranges, reflog or revision syntax. */
export function checkBaseRefSyntax(ref: string): void {
  if (!REF_RE.test(ref) || ref.endsWith('.lock') || ref.endsWith('/') || ref.endsWith('.')) {
    throw new Error(`base_ref "${ref}" is not a plain branch name (letters, digits, . _ / -; no "..", no leading "-")`);
  }
}

/** `repo` is the main checkout already, so it is not looked up again. */
function* resolveBaseRefIn(repo: string, ref: string): Steps<{ ref: string; commit: string }> {
  for (const full of [`refs/heads/${ref}`, `refs/remotes/${ref}`]) {
    const r: GitResult = yield { args: ['rev-parse', '--verify', '--quiet', `${full}^{commit}`], cwd: repo };
    if (r.ok && r.out) return { ref: full, commit: r.out };
  }
  throw new Error(`base_ref "${ref}" is neither a local branch nor a remote-tracking branch in ${repo}`);
}

function* resolveBaseRefSteps(cwd: string, ref: string): Steps<{ ref: string; commit: string }> {
  checkBaseRefSyntax(ref);
  const repo = yield* mainRepoRootSteps(cwd);
  return yield* resolveBaseRefIn(repo, ref);
}

/**
 * Resolve a base ref in the repo of `cwd`: a local branch (refs/heads/<ref>) or a remote-tracking
 * branch (refs/remotes/<ref>). Tags, SHAs and other revision syntax are refused, so a task cannot be
 * cut from something unexpected. Returns the full ref name and its commit.
 */
export function resolveBaseRef(cwd: string, ref: string): { ref: string; commit: string } {
  return runSync(resolveBaseRefSteps(cwd, ref));
}

function* createWorktreeSteps(opts: CreateWorktreeOptions): Steps<Worktree> {
  const warnings: string[] = [];
  const repo = yield* mainRepoRootSteps(opts.cwd);
  // Checked before git sees it. The base can come from a task note, and what follows "origin/" is handed
  // to git fetch, where it must be read as a ref and never as an option (hence the "--").
  if (opts.base) checkBaseRefSyntax(opts.base);
  const wanted = opts.base || DEFAULT_BASE;
  const remote = /^origin\/(.+)$/.exec(wanted);
  if (opts.fetch !== false && remote) {
    const f: GitResult = yield { args: ['fetch', '--quiet', 'origin', '--', remote[1]!], cwd: repo, timeout: 120000 };
    if (!f.ok) warnings.push(`git fetch origin ${remote[1]} failed; using the local ${wanted} ref (${f.err.split('\n')[0]})`);
  }
  let base: string;
  if (opts.base) {
    base = (yield* resolveBaseRefIn(repo, opts.base)).ref;
  } else {
    base = DEFAULT_BASE;
    const has: GitResult = yield { args: ['rev-parse', '--verify', '--quiet', `${base}^{commit}`], cwd: repo };
    if (!has.ok) throw new Error(`${repo} has no ${base}; cannot create a worktree`);
  }
  const topic = slug(opts.topic, 32);
  let branch = `${opts.agent}/${topic}`;
  const taken: GitResult = yield { args: ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], cwd: repo };
  if (taken.ok) branch = `${branch}-${opts.id.slice(-4)}`;
  const root = opts.root ?? join(repo, '.claude', 'worktrees');
  let path = join(root, `${opts.agent}-${topic}`);
  if (existsSync(path)) path = `${path}-${opts.id.slice(-4)}`;
  if (!isAbsolute(path)) path = resolve(path);
  const add: GitResult = yield { args: ['worktree', 'add', '-b', branch, path, base], cwd: repo, timeout: 300000 };
  if (!add.ok) throw new Error(`git worktree add failed: ${add.err.split('\n').slice(0, 3).join(' ')}`);
  return { repo, path, branch, base, warnings };
}

export function createWorktree(opts: CreateWorktreeOptions): Worktree {
  return runSync(createWorktreeSteps(opts));
}

let setupQueue: Promise<unknown> = Promise.resolve();

/**
 * The same steps as createWorktree, without holding the thread while git runs. Set-ups started in one
 * process still run one after the other, so the branch and folder a second task picks see the first.
 */
export function createWorktreeAsync(opts: CreateWorktreeOptions): Promise<Worktree> {
  const mine = setupQueue.then(() => runAsync(createWorktreeSteps(opts)));
  setupQueue = mine.catch(() => {});
  return mine;
}

/** `git status --porcelain` of a worktree: the one fact the dispatcher reports after a run. */
export function worktreeStatus(path: string): string {
  return git(['status', '--porcelain'], path).out;
}

export function worktreeChanges(path: string, base = DEFAULT_BASE): { status: string; diffStat: string; commitsAhead: number } {
  const status = worktreeStatus(path);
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
