// A task that waits on another task used to look only once per poll: it started up to one poll after its
// dependency ended, and a cancel of the waiting task took up to one poll to land. Both now end the poll
// early when the dependency runs in this process. The poll stays for everything else.
import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Dispatcher } from '../src/dispatcher';
import { loadConfig, type AgentId } from '../src/config';
import { ConcurrencyGate } from '../src/gate';
import { ADAPTERS, type Adapter } from '../src/adapters';
import type { AgentStatus } from '../src/registry';
import { readTask } from '../src/taskfile';
import { sleep } from '../src/util';

const root = mkdtempSync(join(tmpdir(), 'agent-dispatch-depwake-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const QUOTE = 'please run this (test quote)';
const ALL: AgentId[] = ['claude', 'codex', 'antigravity', 'hermes', 'cursor'];
const POLL = 4000; // far longer than any assertion below allows, so only an early wake can pass

let n = 0;
function makeEnv(pollMs = POLL) {
  const dir = join(root, `e${++n}`);
  const comms = join(dir, 'Agent-Comms');
  const tasksDir = join(comms, 'Tasks');
  const cwd = join(dir, 'work');
  mkdirSync(tasksDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  writeFileSync(join(comms, 'Board.md'), '# Board\n');
  writeFileSync(join(comms, 'README.md'), '# README\n');
  const cfg = loadConfig({
    paths: { home: dir, runsDir: join(dir, 'runs'), commsDir: comms, tasksDir, boardFile: join(comms, 'Board.md'), readmeFile: join(comms, 'README.md') },
    readDirs: [],
    contextNotes: [join(comms, 'README.md')],
  });
  const fake = (id: AgentId): Adapter => ({
    id,
    verified: true,
    canReadVault: () => true,
    capabilities: (m) => ({ ...ADAPTERS[id].capabilities(m), files: true, vault: true }),
    build: (_bin, ctx) => ({ command: 'stand-in', args: [], cwd: ctx.cwd, stdin: ctx.promptText }),
    parse: ADAPTERS.claude.parse,
  });
  const runs: { prompt: string; at: number; end: number }[] = [];
  const d = new Dispatcher({
    config: cfg,
    detect: (): AgentStatus[] => ALL.map((id) => ({ id, label: id, installed: id !== 'cursor', running: id !== 'cursor', processCount: id !== 'cursor' ? 1 : 0, notes: [] })),
    resolveBinary: (id) => (id === 'cursor' ? null : { command: 'stand-in', prefixArgs: [], source: 'test' }),
    adapters: Object.fromEntries(ALL.map((id) => [id, fake(id)])) as Record<AgentId, Adapter>,
    // HOLD runs until it is cancelled; WORK takes 120 ms; anything else answers at once.
    run: async (spec, signal) => {
      const prompt = String(spec.stdin ?? '');
      const rec = { prompt, at: performance.now(), end: 0 };
      runs.push(rec);
      const started = Date.now();
      if (prompt.includes('HOLD')) await new Promise<void>((res) => (signal?.aborted ? res() : signal?.addEventListener('abort', () => res(), { once: true })));
      else if (prompt.includes('WORK')) await sleep(120);
      rec.end = performance.now();
      const cancelled = !!signal?.aborted;
      return {
        exitCode: cancelled ? null : 0,
        stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Did the work.\nRESULT SUMMARY: stand-in done' }) + '\n',
        stderr: '',
        timedOut: false,
        cancelled,
        durationMs: Date.now() - started,
        pid: 0,
      };
    },
    gate: new ConcurrencyGate({ max: 2, pollMs: 20, dir: join(dir, 'runs', '.slots') }),
    log: () => {},
    cacheMs: 0,
    pollMs,
  });
  const plan = (first: string, second: string) => {
    const p = d.previewPlan({
      ownerQuote: QUOTE,
      tasks: [
        { key: 'a', prompt: first, cwd, mode: 'read-only' as const, to: 'codex' },
        { key: 'b', prompt: second, cwd, mode: 'read-only' as const, to: 'codex', dependsOn: ['a'] },
      ],
    });
    expect(p.errors).toEqual([]);
    return d.dispatchPlan(d.loadPreview(p.previewId)).tasks;
  };
  return { d, dir, runs, plan };
}

test('a dependent starts when its dependency ends here, not at the next poll', async () => {
  const env = makeEnv();
  const [a, b] = env.plan('WORK on the first part', 'Use the first part');
  await env.d.waitFor([a!.id, b!.id], 3000);
  const docs = [readTask(a!.file)!, readTask(b!.file)!];
  expect(docs.map((x) => x.status)).toEqual(['done', 'done']);
  const first = env.runs.find((r) => r.prompt.includes('WORK on the first part'))!;
  const second = env.runs.find((r) => r.prompt.includes('Use the first part'))!;
  // The dependent still runs after the dependency, and its prompt still points at the dependency's note.
  expect(second.at).toBeGreaterThanOrEqual(first.end);
  expect(second.prompt).toContain(docs[0]!.file);
  expect(second.at - first.end).toBeLessThan(1000);
});

test('cancelling a task that waits on a dependency lands at once, with the same result as before', async () => {
  const env = makeEnv();
  const [a, b] = env.plan('HOLD the first part', 'Use the first part');
  await sleep(60);
  const t = performance.now();
  const r = await env.d.cancel(b!.id);
  expect(performance.now() - t).toBeLessThan(1000);
  expect(r.doc.status).toBe('cancelled');
  expect(readTask(b!.file)!.result).toBe('cancelled while waiting');
  expect(env.runs.some((x) => x.prompt.includes('Use the first part'))).toBe(false);
  expect((await env.d.cancel(a!.id)).doc.status).toBe('cancelled');
});

test('a dependency that fails here fails its dependent with the same text, without the poll', async () => {
  const env = makeEnv();
  const [a, b] = env.plan('HOLD the first part', 'Use the first part');
  await sleep(60);
  const t = performance.now();
  await env.d.cancel(a!.id);
  await env.d.waitFor([b!.id], 3000);
  expect(performance.now() - t).toBeLessThan(1000);
  const doc = readTask(b!.file)!;
  expect(doc.status).toBe('failed');
  expect(doc.result).toBe(`dependency ${a!.id} ended with status cancelled`);
});

test('a dependency that does not run in this process is still picked up by the poll', async () => {
  const env = makeEnv(50);
  const dep = env.d.submitTask({ prompt: 'Not started here', cwd: join(env.dir, 'work'), mode: 'read-only', to: 'codex', ownerQuote: QUOTE }, { run: false });
  const waiting = env.d.submitTask({ prompt: 'Use the outside part', cwd: join(env.dir, 'work'), mode: 'read-only', to: 'codex', ownerQuote: QUOTE, dependsOn: [dep.id] }, { run: false });
  void env.d.start(waiting.id);
  await sleep(150);
  expect(readTask(waiting.file)!.status).toBe('queued');
  // Another process would write this; nothing in this one is told.
  writeFileSync(dep.file, readFileSync(dep.file, 'utf8').replace('status: "queued"', 'status: "done"'));
  await env.d.waitFor([waiting.id], 3000);
  expect(readTask(waiting.file)!.status).toBe('done');
});
