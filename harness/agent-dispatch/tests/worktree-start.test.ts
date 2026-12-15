/**
 * A write task's worktree is set up with git: a fetch over the network and a checkout. Those ran on the
 * dispatcher's own thread, so for as long as they took it answered nothing: no status read, no wait,
 * and no output drained from an agent that was already running. The steps and what they produce are
 * the same. They no longer hold the thread, and the end of a run asks git one question, not three.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADAPTERS } from '../src/adapters';
import { loadConfig } from '../src/config';
import { Dispatcher } from '../src/dispatcher';
import { ConcurrencyGate } from '../src/gate';
import { readTask } from '../src/taskfile';
import { createWorktree, createWorktreeAsync, mainRepoRoot } from '../src/worktree';

const tmp = mkdtempSync(join(tmpdir(), 'agent-dispatch-wt-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const ID = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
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
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'README.md'), '# repo\n');
  writeFileSync(join(repo, 'src', 'a.txt'), 'a\n');
  git(['add', '-A'], repo);
  git([...ID, 'commit', '-q', '-m', 'init'], repo);
  git(['remote', 'add', 'origin', origin], repo);
  git(['push', '-q', 'origin', 'main'], repo);
  return { dir, repo };
}

describe('setting up a worktree without holding the dispatcher', () => {
  /** A real Dispatcher with the real worktree step, a stand-in agent, and a fetch that takes 300 ms (a stand-in for the network). */
  function slowFetchEnv() {
    const { dir, repo } = makeRepo();
    git(['config', 'remote.origin.uploadpack', `sh -c 'sleep 0.3; exec git upload-pack "$0"'`], repo);
    const comms = join(dir, 'Agent-Comms');
    const tasksDir = join(comms, 'Tasks');
    mkdirSync(tasksDir, { recursive: true });
    writeFileSync(join(comms, 'Board.md'), '# Board\n');
    writeFileSync(join(comms, 'README.md'), '# README\n');
    const cfg = loadConfig({
      paths: { home: dir, runsDir: join(dir, 'runs'), commsDir: comms, tasksDir, boardFile: join(comms, 'Board.md'), readmeFile: join(comms, 'README.md') },
      readDirs: [],
      contextNotes: [join(comms, 'README.md')],
      autoRunHandoffs: false,
    });
    const ALL = ['claude', 'codex', 'antigravity', 'hermes', 'cursor'] as const;
    const fake = (id: (typeof ALL)[number]) => ({
      id,
      verified: true,
      canReadVault: () => true,
      capabilities: (m: any) => ({ ...ADAPTERS[id].capabilities(m), files: true, vault: true, execute: true }),
      build: (_bin: any, ctx: any) => ({ command: 'stand-in', args: [], cwd: ctx.cwd, stdin: ctx.promptText }),
      parse: ADAPTERS.claude.parse,
    });
    const seen = { runs: 0 };
    const d = new Dispatcher({
      config: cfg,
      detect: () => ALL.map((id) => ({ id, label: id, installed: id !== 'cursor', running: id !== 'cursor', processCount: id !== 'cursor' ? 1 : 0, notes: [] })),
      resolveBinary: (id) => (id === 'cursor' ? null : { command: 'stand-in', prefixArgs: [], source: 'test' }),
      adapters: Object.fromEntries(ALL.map((id) => [id, fake(id)])) as any,
      run: async (spec: any) => {
        seen.runs++;
        writeFileSync(join(spec.cwd, 'new.txt'), 'x\n');
        const stdout = `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'added a file\nRESULT SUMMARY: stand-in done' })}\n`;
        return { exitCode: 0, stdout, stderr: '', timedOut: false, cancelled: false, durationMs: 1, pid: 0, truncated: false };
      },
      gate: new ConcurrencyGate({ max: 2, pollMs: 20, dir: join(dir, 'runs', '.slots') }),
      log: () => {},
      cacheMs: 0,
      pollMs: 20,
    });
    const submit = () => d.submitTask({ to: 'codex', prompt: 'add a file', topic: 'add a file', cwd: repo, mode: 'write-in-worktree', ownerQuote: 'please add the file (test quote)' });
    return { d, repo, seen, submit };
  }

  test.skipIf(process.platform === 'win32')("the dispatcher keeps answering while a write task's worktree is set up", async () => {
    const { d, seen, submit } = slowFetchEnv();
    const doc = submit();
    let answered = 0;
    const tick = setInterval(() => {
      if (seen.runs) return;
      // What another caller would ask meanwhile.
      if (d.status(doc.id)) answered++;
    }, 5);
    await d.waitFor([doc.id], 30000);
    clearInterval(tick);
    const fin = readTask(doc.file);
    expect(fin.status).toBe('done');
    // The fetch alone takes 300 ms. Held on the thread, not one of these reads was answered before the run began.
    expect(answered).toBeGreaterThanOrEqual(10);
    expect(fin.branch).toBe('codex/add-a-file');
    expect(existsSync(join(fin.worktree, 'new.txt'))).toBe(true);
    // One `git status` reports what the three commands reported.
    expect(fin.result).toContain('1 changed file(s), uncommitted, waiting for review');
    expect(fin.result).toContain('- `?? new.txt`');
  });

  test.skipIf(process.platform === 'win32')('a cancel that lands during the set-up starts no agent and leaves no worktree', async () => {
    const { d, repo, seen, submit } = slowFetchEnv();
    const doc = submit();
    await new Promise((r) => setTimeout(r, 100));
    const t0 = performance.now();
    const res = await d.cancel(doc.id);
    // The cancel is answered once the set-up it interrupted has ended, not after a run.
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(res.doc.status).toBe('cancelled');
    expect(seen.runs).toBe(0);
    const fin = readTask(doc.file);
    expect(fin.status).toBe('cancelled');
    expect(fin.attempts).toBe(0);
    expect(fin.log.some((l) => l.includes('removed the unused worktree'))).toBe(true);
    expect(git(['branch', '--list', 'codex/*'], repo)).toBe('');
    expect(git(['worktree', 'list', '--porcelain'], repo).split('\n').filter((l) => l.startsWith('worktree ')).length).toBe(1);
  });

  test('the non-blocking path gives the worktree the blocking path gives', async () => {
    const { dir, repo } = makeRepo();
    git(['branch', 'feat/local'], repo);
    for (const [i, base] of [undefined, 'feat/local', 'origin/main'].entries()) {
      const more = base ? { base } : {};
      const a = createWorktree({ cwd: repo, agent: 'codex', topic: `same ${i}`, id: '261215-000000-aaaa', root: join(dir, 'wa'), ...more });
      const b = await createWorktreeAsync({ cwd: repo, agent: 'codex', topic: `same ${i}`, id: '261215-000000-bbbb', root: join(dir, 'wb'), ...more });
      expect(b.repo).toBe(a.repo);
      expect(b.base).toBe(a.base);
      expect(b.warnings).toEqual(a.warnings);
      expect(a.branch).toBe(`codex/same-${i}`);
      // The branch exists by now, as it would for a second blocking call.
      expect(b.branch).toBe(`codex/same-${i}-bbbb`);
      expect(git(['rev-parse', 'HEAD'], b.path)).toBe(git(['rev-parse', 'HEAD'], a.path));
    }
    const bad = { cwd: repo, agent: 'codex', topic: 'bad base', id: '261215-000000-cccc', root: join(dir, 'wc'), base: 'nope' };
    expect(() => createWorktree(bad)).toThrow(/neither a local branch nor a remote-tracking branch/);
    await expect(createWorktreeAsync(bad)).rejects.toThrow(/neither a local branch nor a remote-tracking branch/);
    // A set-up that failed does not hold up the next one.
    const next = await createWorktreeAsync({ ...bad, base: 'feat/local' });
    expect(next.base).toBe('refs/heads/feat/local');
  });

  test('two set-ups started together still see each other', async () => {
    const { dir, repo } = makeRepo();
    const same = { cwd: repo, agent: 'codex', topic: 'together', root: join(dir, 'w') };
    const [a, b] = await Promise.all([createWorktreeAsync({ ...same, id: '261215-000000-aaaa' }), createWorktreeAsync({ ...same, id: '261215-000000-bbbb' })]);
    expect(a.branch).toBe('codex/together');
    expect(b.branch).toBe('codex/together-bbbb');
    expect(b.path).toBe(`${a.path}-bbbb`);
    expect(existsSync(a.path)).toBe(true);
    expect(existsSync(b.path)).toBe(true);
  });

  test('the main checkout is found from a subfolder and from a linked worktree', () => {
    const { dir, repo } = makeRepo();
    const wt = createWorktree({ cwd: repo, agent: 'codex', topic: 'root', id: '261215-000000-dddd', root: join(dir, 'w') });
    const real = realpathSync(repo);
    expect(realpathSync(mainRepoRoot(join(repo, 'src')))).toBe(real);
    expect(realpathSync(mainRepoRoot(wt.path))).toBe(real);
    expect(() => mainRepoRoot(dir)).toThrow(/is not inside a git repository/);
  });
});
