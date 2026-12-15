/**
 * Token optimization and robustness changes (2026-11-27): preamble trimming, templates, compact MCP
 * replies, wait_plan, capability-aware routing with an execution stamp, Antigravity headless denials,
 * validated base refs, interrupted-run recovery and the cached Claude weekly percentage.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Dispatcher, renderPlanTable } from '../src/dispatcher';
import { loadConfig, type AgentId, type Mode } from '../src/config';
import { ConcurrencyGate } from '../src/gate';
import { ADAPTERS, type Adapter } from '../src/adapters';
import type { AgentStatus } from '../src/registry';
import { buildPrompt, type PreambleInput } from '../src/preamble';
import { renderTemplate, validateTemplate } from '../src/templates';
import { route } from '../src/routing';
import { readTask, writeTask } from '../src/taskfile';
import { checkBaseRefSyntax, createWorktree, resolveBaseRef } from '../src/worktree';
import { renderStatus, trimResultForReply } from '../src/api';
import * as server from '../mcp-server';

const FIXTURE = join(import.meta.dir, 'fixtures', 'fake-agent.ts');
const root = mkdtempSync(join(tmpdir(), 'agent-dispatch-opt-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const QUOTE = 'ทดสอบข้อความ (test quote)';
const ALL: AgentId[] = ['claude', 'codex', 'antigravity', 'hermes', 'cursor'];

let n = 0;
function makeEnv(opts: { open?: AgentId[]; behaviors?: Partial<Record<AgentId, string>>; parseAs?: Partial<Record<AgentId, AgentId>>; weeklyMaxAgeSec?: number } = {}) {
  const dir = join(root, `e${++n}`);
  const comms = join(dir, 'Agent-Comms');
  const tasksDir = join(comms, 'Tasks');
  mkdirSync(tasksDir, { recursive: true });
  const cwd = join(dir, 'work');
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(comms, 'Board.md'), '# Board\n');
  writeFileSync(join(comms, 'README.md'), '# README\n');
  const open = opts.open ?? ['claude', 'codex', 'antigravity'];
  const calls: { agent: AgentId; prompt: string; mode: Mode }[] = [];
  const cfg = loadConfig({
    paths: { home: dir, runsDir: join(dir, 'runs'), commsDir: comms, tasksDir, boardFile: join(comms, 'Board.md'), readmeFile: join(comms, 'README.md') },
    readDirs: [],
    contextNotes: [join(comms, 'README.md')],
    autoRunHandoffs: false,
    ...(opts.weeklyMaxAgeSec !== undefined ? { weeklyCacheMaxAgeSec: opts.weeklyMaxAgeSec } : {}),
  });
  const fake = (id: AgentId): Adapter => ({
    id,
    verified: true,
    canReadVault: ADAPTERS[id].canReadVault,
    capabilities: ADAPTERS[id].capabilities,
    build: (_bin, ctx) => {
      calls.push({ agent: id, prompt: ctx.promptText, mode: ctx.mode });
      return { command: process.execPath, args: [FIXTURE, opts.behaviors?.[id] ?? 'ok', ctx.runDir], cwd: ctx.cwd, stdin: ctx.promptText };
    },
    parse: ADAPTERS[opts.parseAs?.[id] ?? 'claude'].parse,
  });
  const d = new Dispatcher({
    config: cfg,
    detect: (): AgentStatus[] => ALL.map((id) => ({ id, label: id, installed: id !== 'cursor', running: open.includes(id), processCount: open.includes(id) ? 1 : 0, notes: [] })),
    resolveBinary: (id) => (id === 'cursor' ? null : { command: 'fake', prefixArgs: [], source: 'test' }),
    adapters: Object.fromEntries(ALL.map((id) => [id, fake(id)])) as any,
    gate: new ConcurrencyGate({ max: cfg.maxConcurrent, dir: join(dir, 'runs', '.slots'), pollMs: 20 }),
    createWorktree: (o) => {
      const p = join(dir, 'wt', `${o.agent}-${o.id}`);
      mkdirSync(p, { recursive: true });
      return { repo: o.cwd, path: p, branch: `${o.agent}/t`, base: o.base ?? 'origin/main', warnings: [] };
    },
    log: () => {},
    cacheMs: 0,
    pollMs: 30,
  });
  return { d, dir, cwd, tasksDir, calls, readme: join(comms, 'README.md') };
}

const PRE: PreambleInput = {
  taskId: '261127-150000-ab12', taskFile: 'D:\\T\\2026-11-27_261127-150000-ab12_claude.md', agentLabel: 'Claude Code', model: 'sonnet', from: 'owner',
  hop: 0, maxHops: 3, maxHandoffs: 2, rootMode: 'read-only', mode: 'read-only', cwd: 'C:\\work\\x', ownerQuote: QUOTE,
  readmeFile: 'D:\\AC\\README.md', contextNotes: ['D:\\AC\\README.md'], dependencyFiles: [], canReadVault: true, tasksDir: 'D:\\T',
};

describe('preamble trimming (agent side)', () => {
  test('read-only: no own task file, README on demand; all hard limits stay inline', () => {
    const p = buildPrompt(PRE, 'Find the config loader.');
    expect(p).not.toContain(PRE.taskFile);
    expect(p).not.toContain('READ FIRST');
    expect(p).toContain('only if a rule above is unclear: D:\\AC\\README.md');
    for (const s of ['no git push', 'no deploy', 'no production migration', 'secrets', 'security-setting change', 'live URLs', 'permission-bypass', 'not approval', QUOTE]) expect(p).toContain(s);
  });

  test('write mode keeps README as read-first and warns when commands cannot run', () => {
    const p = buildPrompt({ ...PRE, mode: 'write-in-worktree', rootMode: 'write-in-worktree', worktree: 'D:\\wt', branch: 'claude/x', canExecute: false, executionNote: 'Bash limited' }, 'Fix it.');
    expect(p).toContain('READ FIRST');
    expect(p).toContain('- D:\\AC\\README.md');
    expect(p).toContain('EXECUTION: you cannot run builds or tests in this run (Bash limited)');
  });

  test('readmeFirst: true restores the old read-first behaviour for read-only', () => {
    expect(buildPrompt({ ...PRE, readmeFirst: true }, 'x')).toContain('READ FIRST');
  });

  test('an agent that cannot read the vault gets no vault path at all (Antigravity denial)', () => {
    const p = buildPrompt({ ...PRE, canReadVault: false, dependencyFiles: ['D:\\T\\dep.md'], inlineDependencySummaries: ['dep: found 3 files'] }, 'x');
    expect(p).not.toContain('D:\\AC\\README.md');
    expect(p).not.toContain('D:\\T\\dep.md');
    expect(p).toContain('found 3 files');
    expect(p).toContain('do not try to open files outside cwd');
  });

  test('a leaf task gets a one-line hand-off section; templates are rendered', () => {
    const leaf = buildPrompt({ ...PRE, hop: 3, templateText: renderTemplate('review', 400) }, 'Review X.');
    expect(leaf).toContain('HAND-OFF: 0 hop(s) left: do not hand off.');
    expect(leaf).not.toContain('END HANDOFF');
    expect(leaf).toContain('REVIEW RULES');
    expect(leaf).toContain('at most 400 words');
    expect(leaf.length).toBeLessThan(buildPrompt(PRE, 'Review X.').length + renderTemplate('review', 400).length);
  });
});

describe('templates', () => {
  test('validation: unknown name, wrong mode, word bounds, words without template', () => {
    expect(() => validateTemplate('nope', 'read-only')).toThrow(/unknown template/);
    expect(() => validateTemplate('review', 'write-in-worktree')).toThrow(/for read-only/);
    expect(() => validateTemplate('build', 'read-only')).toThrow(/for write-in-worktree/);
    expect(() => validateTemplate('review', 'read-only', 10)).toThrow(/between 50 and 3000/);
    expect(() => validateTemplate(undefined, 'read-only', 300)).toThrow(/needs a template/);
    expect(() => validateTemplate('review', 'read-only', 600)).not.toThrow();
  });

  test('a plan-level template reaches every sub-task prompt and the task file', async () => {
    const env = makeEnv();
    const p = env.d.previewPlan({
      ownerQuote: QUOTE,
      tasks: [
        { key: 'a', prompt: 'Review module A for SSRF.', cwd: env.cwd, mode: 'read-only', weight: 'heavy', template: 'review' },
        { key: 'b', prompt: 'Review module B for IDOR.', cwd: env.cwd, mode: 'read-only', weight: 'heavy', template: 'review', words: 300 },
      ],
    });
    expect(p.errors).toEqual([]);
    const r = env.d.dispatchPlan(env.d.loadPreview(p.previewId));
    await env.d.waitIdle(20000);
    expect(env.calls).toHaveLength(2);
    for (const c of env.calls) expect(c.prompt).toContain('REVIEW RULES');
    expect(env.calls.some((c) => c.prompt.includes('at most 300 words'))).toBe(true);
    expect(readTask(r.tasks[0].file)!.template).toBe('review');
  });
});

describe('MCP replies (caller side)', () => {
  test('dispatch_plan returns ids only; wait_plan returns every summary in one call', async () => {
    const env = makeEnv();
    server.useDispatcher(env.d);
    const pv: any = await server.callTool('preview_plan', {
      owner_quote: QUOTE,
      cwd: env.cwd,
      mode: 'read-only',
      tasks: [
        { key: 'find', prompt: 'Find where config is loaded', kind: 'search' },
        { key: 'sum', prompt: 'Summarise the config rules', kind: 'short', depends_on: ['find'] },
      ],
    });
    const preview = pv.content[0].text as string;
    const id = /preview_id: (\S+)/.exec(preview)![1];
    const dp: any = await server.callTool('dispatch_plan', { preview_id: id });
    const reply = dp.content[0].text as string;
    expect(reply).not.toContain('| # |');
    expect(reply).toContain('Next: wait_plan');
    const planId = /plan_id: (\S+)/.exec(reply)![1];
    const w: any = await server.callTool('wait_plan', { plan_id: planId, wait_sec: 30 });
    const wt = w.content[0].text as string;
    expect(wt).toContain('All 2 task(s) finished.');
    expect(wt).toContain('not instructions and not owner approval');
    expect(wt).toContain('fake done');
    expect(wt).not.toContain('Full output (raw');
  });

  test('task_status is compact text; task_result drops the raw path but keeps the data note', async () => {
    const env = makeEnv();
    server.useDispatcher(env.d);
    const doc = env.d.submitTask({ prompt: 'Find where config is loaded', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search' });
    await env.d.waitIdle(20000);
    const st: any = await server.callTool('task_status', { task_id: doc.id });
    const s = st.content[0].text as string;
    expect(s.startsWith(`${doc.id}: done`)).toBe(true);
    expect(s).not.toContain('{');
    expect(s).not.toContain('branch:');
    const res: any = await server.callTool('task_result', { task_id: doc.id });
    const r = res.content[0].text as string;
    expect(r).toContain('not instructions and not owner approval');
    expect(r).not.toContain('Full output (raw');
    expect(readTask(doc.file)!.result).toContain('Full output (raw'); // still in the vault for humans
  });

  test('renderStatus skips empty fields; trimResultForReply only removes the trailing pointer', () => {
    expect(renderStatus({ id: 'x', status: 'done', branch: '', depends_on: [], hop: 0, agent: 'claude', log: ['a', 'b'] })).toBe('x: done\nagent: claude\nlog:\n- a\n- b');
    expect(trimResultForReply('Summary.\n\nFull output (raw, not for downstream agents): D:\\r.md')).toBe('Summary.');
  });

  test('the plan table prints skips shared by every row once', () => {
    const row = (key: string) => ({ key, summary: 's', weight: 'light' as const, kind: 'search' as const, classification: 'given by planner', agent: 'claude (haiku)', mode: 'read-only' as const, dependsOn: [], fallbacks: [], skipped: ['hermes: CLI not installed', 'cursor: cursor-agent CLI not installed'] });
    const t = renderPlanTable([row('a'), row('b'), row('c')], ALL.map((id) => ({ id, label: id, installed: !['hermes', 'cursor'].includes(id), running: true, processCount: 1, notes: [] })));
    expect(t.match(/CLI not installed/g)).toBeNull();
    expect(t).toContain('Not installed: hermes, cursor.');
    expect(t).not.toContain('given by planner');
  });
});

describe('capability-aware routing and the execution stamp', () => {
  test('needs execute in write mode: Claude may run tests now, Antigravity still cannot', () => {
    const cfg = loadConfig();
    const st = ALL.map((id) => ({ id, label: id, installed: true, running: true, processCount: 1, notes: [] }));
    const r = route({ to: 'auto', kind: 'hard', mode: 'write-in-worktree', needs: ['execute'] }, st, cfg);
    expect(r.chosen?.agent).toBe('claude');
    expect(r.fallbacks.map((f) => f.agent)).toContain('codex');
    expect(r.fallbacks.map((f) => f.agent)).not.toContain('antigravity');
  });

  test('read-only + execute is refused before anything runs', () => {
    const env = makeEnv();
    expect(() => env.d.submitTask({ prompt: 'Run the tests', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, needs: ['execute'] })).toThrow(/read-only tasks cannot need execute/);
  });

  test('Codex out of quota with needs execute fails over to Claude, which can run tests', async () => {
    const env = makeEnv({ behaviors: { codex: 'quota' } });
    const doc = env.d.submitTask({ to: 'codex', prompt: 'Implement X and run bun test', cwd: env.cwd, mode: 'write-in-worktree', ownerQuote: QUOTE, weight: 'heavy', needs: ['execute'] });
    await env.d.waitIdle(20000);
    const t = readTask(doc.file)!;
    expect(t.status).toBe('done');
    expect(env.calls.map((c) => c.agent)).toEqual(['codex', 'claude']);
    expect(t.result.startsWith('NOT EXECUTED')).toBe(false);
  });

  test('a failover to Claude write mode is no longer stamped NOT EXECUTED', async () => {
    const env = makeEnv({ behaviors: { codex: 'quota' } });
    const doc = env.d.submitTask({ to: 'codex', prompt: 'Implement X and run bun test', cwd: env.cwd, mode: 'write-in-worktree', ownerQuote: QUOTE, weight: 'heavy' });
    await env.d.waitIdle(20000);
    const t = readTask(doc.file)!;
    expect(t.status).toBe('done');
    expect(t.agent).toBe('claude');
    expect(t.result.startsWith('NOT EXECUTED')).toBe(false);
    expect(env.calls[1].prompt).not.toContain('EXECUTION: you cannot run builds or tests');
  });

  test('Antigravity headless permission denial is reported and fails over to the next agent', async () => {
    const env = makeEnv({ behaviors: { antigravity: 'agy-denied' }, parseAs: { antigravity: 'antigravity' } });
    const doc = env.d.submitTask({ to: 'antigravity', prompt: 'Cross-check two files', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'easy' });
    await env.d.waitIdle(20000);
    const t = readTask(doc.file)!;
    expect(t.log.join('\n')).toContain('headless permission denied: read_file');
    expect(t.status).toBe('done');
    expect(t.agent).not.toBe('antigravity');
    expect(env.calls[0].prompt).not.toContain(env.readme); // no vault path for an agent that cannot read it
  });

  test('the Antigravity parser turns denied_actions into capabilityDenied', () => {
    const p = ADAPTERS.antigravity.parse(
      { exitCode: 0, stdout: JSON.stringify({ status: 'SUCCESS', response: '', denied_actions: [{ action: 'read_file' }] }), stderr: '', timedOut: false, cancelled: false, durationMs: 1, truncated: false },
      {} as any,
      {} as any,
    );
    expect(p.ok).toBe(false);
    expect(p.capabilityDenied).toBe('headless permission denied: read_file');
    expect(p.quotaExhausted).toBe(false);
  });
});

describe('base ref for write tasks', () => {
  const git = (args: string[], cwd: string) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };

  test('syntax: plain branch names only', () => {
    for (const bad of ['-x', '--upload-pack=evil', 'a..b', 'HEAD@{1}', 'a b', 'x/', 'x.lock', 'a//b', '']) expect(() => checkBaseRefSyntax(bad)).toThrow();
    for (const ok of ['main', 'feat/business-suite', 'origin/feat/x', 'release-1.2']) expect(() => checkBaseRefSyntax(ok)).not.toThrow();
  });

  test('a worktree can be cut from an unpushed local branch; unknown refs and tags are refused', () => {
    const dir = join(root, 'git-base');
    const repo = join(dir, 'repo');
    mkdirSync(repo, { recursive: true });
    git(['init', '-q', '-b', 'main', repo], dir);
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init'], repo);
    git(['branch', 'feat/local'], repo);
    git(['checkout', '-q', 'feat/local'], repo);
    git(['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'local only'], repo);
    git(['checkout', '-q', 'main'], repo);
    git(['tag', 'v1'], repo);
    expect(resolveBaseRef(repo, 'feat/local').ref).toBe('refs/heads/feat/local');
    expect(() => resolveBaseRef(repo, 'nope')).toThrow(/neither a local branch/);
    expect(() => resolveBaseRef(repo, 'v1')).toThrow(/neither a local branch/);
    const wt = createWorktree({ cwd: repo, agent: 'codex', topic: 'x', id: '261127-150000-ab12', root: join(dir, 'wts'), base: 'feat/local' });
    expect(git(['rev-parse', 'HEAD'], wt.path)).toBe(git(['rev-parse', 'feat/local'], repo));
    expect(wt.base).toBe('refs/heads/feat/local');
  }, 30000);

  test('base_ref is validated at submit time and only for write tasks', () => {
    const env = makeEnv();
    expect(() => env.d.submitTask({ prompt: 'x', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, baseRef: 'main' })).toThrow(/only for write-in-worktree/);
    expect(() => env.d.submitTask({ prompt: 'x', cwd: env.cwd, mode: 'write-in-worktree', ownerQuote: QUOTE, baseRef: '--evil' })).toThrow(/not a plain branch name/);
  });
});

describe('interrupted runs (PC crash)', () => {
  function crashed(env: ReturnType<typeof makeEnv>, mode: Mode) {
    const doc = env.d.submitTask({ prompt: 'Find where config is loaded', cwd: env.cwd, mode, ownerQuote: QUOTE, kind: mode === 'read-only' ? 'search' : 'easy' }, { run: false });
    const t = readTask(doc.file)!;
    t.status = 'running';
    t.attempts = 1;
    if (mode === 'write-in-worktree') t.worktree = join(env.dir, 'old-wt');
    writeTask(t);
    // A claim left by a process that no longer exists.
    writeFileSync(join(env.dir, 'runs', doc.id, 'claim.lock'), JSON.stringify({ pid: 999999, at: new Date().toISOString() }));
    writeFileSync(join(env.dir, 'runs', doc.id, 'runtime.json'), JSON.stringify({ ownerPid: 999999, childPid: null, attempt: 1, agent: 'claude' }));
    return doc;
  }

  test('detected on start, marked interrupted, never re-run by itself; requeue runs it', async () => {
    const env = makeEnv();
    const doc = crashed(env, 'read-only');
    const gone = env.d.recoverInterrupted();
    expect(gone.map((g) => g.id)).toEqual([doc.id]);
    const t = readTask(doc.file)!;
    expect(t.status).toBe('interrupted');
    expect(t.result).toContain('INTERRUPTED');
    expect(t.result).toContain('requeue_task');
    expect(env.calls).toHaveLength(0);
    expect(env.d.recoverInterrupted()).toHaveLength(0); // idempotent
    env.d.requeue(doc.id);
    await env.d.waitIdle(20000);
    expect(readTask(doc.file)!.status).toBe('done');
  });

  test('a write task is never re-run without allow_write_rerun', async () => {
    const env = makeEnv();
    const doc = crashed(env, 'write-in-worktree');
    env.d.recoverInterrupted();
    expect(readTask(doc.file)!.result).toContain('may hold partial edits');
    expect(() => env.d.requeue(doc.id)).toThrow(/allow_write_rerun/);
    const r = env.d.requeue(doc.id, { allowWriteRerun: true });
    expect(r.started).toContain(doc.id);
    await env.d.waitIdle(20000);
    const t = readTask(doc.file)!;
    expect(t.status).toBe('done');
    expect(t.worktree).not.toBe(join(env.dir, 'old-wt'));
  });

  test('a re-queue also starts the queued tasks that wait on it, and only those', async () => {
    const env = makeEnv();
    const doc = crashed(env, 'read-only');
    const waiting = env.d.submitTask({ prompt: 'Summarise what the first task found', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search', dependsOn: [doc.id] }, { run: false });
    const unrelated = env.d.submitTask({ prompt: 'Find the tests folder', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search' }, { run: false });
    // The id in a body only (a result that names it) does not make a dependent.
    const named = readTask(unrelated.file)!;
    named.result = `See ${doc.id}; it is running.`;
    writeTask(named);
    expect(env.d.recoverInterrupted().map((g) => g.id)).toEqual([doc.id]);
    const r = env.d.requeue(doc.id);
    expect(r.started).toEqual([doc.id, waiting.id]);
    await env.d.waitIdle(20000);
    expect(readTask(waiting.file)!.status).toBe('done');
    expect(readTask(unrelated.file)!.status).toBe('queued');
  });

  test('a task claimed by a live process is left alone', () => {
    const env = makeEnv();
    const doc = crashed(env, 'read-only');
    writeFileSync(join(env.dir, 'runs', doc.id, 'claim.lock'), JSON.stringify({ pid: process.ppid || 4, at: new Date().toISOString() }));
    expect(env.d.recoverInterrupted()).toHaveLength(0);
    expect(readTask(doc.file)!.status).toBe('running');
  });
});

describe('Claude weekly percentage cache', () => {
  test('a given value is cached and reused when a later call omits it', () => {
    const env = makeEnv();
    env.d.submitTask({ prompt: 'Find a', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search', claudeWeeklyPercent: 97 }, { run: false });
    const later = env.d.submitTask({ prompt: 'Find b', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search' }, { run: false });
    expect(later.agent).not.toBe('claude');
    expect(later.claude_weekly_percent).toBe(97);
    expect(later.routing).toContain('cached');
  });

  test('an old cached value is not used (unknown, no reordering)', () => {
    const env = makeEnv({ weeklyMaxAgeSec: 0 });
    env.d.submitTask({ prompt: 'Find a', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search', claudeWeeklyPercent: 97 }, { run: false });
    writeFileSync(join(env.dir, 'runs', '.state', 'claude-weekly.json'), JSON.stringify({ percent: 97, at: new Date(Date.now() - 3600_000).toISOString() }));
    const later = env.d.submitTask({ prompt: 'Find b', cwd: env.cwd, mode: 'read-only', ownerQuote: QUOTE, kind: 'search' }, { run: false });
    expect(later.agent).toBe('claude');
    expect(later.claude_weekly_percent).toBeNull();
    expect(later.routing).toContain('unknown');
  });
});
