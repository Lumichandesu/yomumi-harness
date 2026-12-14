import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Dispatcher } from '../src/dispatcher';
import { loadConfig } from '../src/config';
import { TaskScanMemo, appendBoardLine, findTaskFile, scanTasks } from '../src/taskfile';
import { bangkokTime, sleep } from '../src/util';

const root = mkdtempSync(join(tmpdir(), 'agent-dispatch-wait-scan-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const note = (id: string, extra: Record<string, string> = {}) =>
  `---\ntype: agent-task\nid: ${id}\n${Object.entries(extra)
    .map(([k, v]) => `${k}: ${v}\n`)
    .join('')}---\n`;
const links = (dir: string) => scanTasks(dir).map(({ id, parent, plan, created }) => ({ id, parent, plan, created }));

test('the wait scan lists the same tasks and resolves the same files as the full scan', () => {
  const dir = join(root, 'parity');
  mkdirSync(dir);
  writeFileSync(join(dir, '2026-12-01_261201-010101-aaaa_codex.md'), note('261201-010101-aaaa', { plan: '261201-000000-beef', created: '2026-12-01T01:01:01+07:00' }));
  writeFileSync(join(dir, '2026-12-02_261202-020202-bbbb_claude.MD'), note('261202-020202-bbbb', { parent: '261201-010101-aaaa', plan: '"261201-000000-beef"', created: '2026-12-02' }));
  // Renamed in Obsidian: found by content. A second copy of the same id sorts later and loses.
  writeFileSync(join(dir, 'renamed.md'), note('261203-030303-cccc', { parent: '261202-020202-bbbb' }));
  writeFileSync(join(dir, 'z-copy.md'), note('261203-030303-cccc'));
  // A name match wins over content, as in findTaskFile, even when the note is empty.
  writeFileSync(join(dir, '10_target_auto.md'), '');
  writeFileSync(join(dir, 'plain-note.md'), '# Not a task\n');
  writeFileSync(join(dir, 'not-a-note.txt'), note('ignored'));
  // Odd headers, and a body that looks like a header: the wait scan reads the links from the
  // same frontmatter parse as the full scan, without the body.
  writeFileSync(join(dir, 'odd-bom.md'), `\uFEFF${note('261204-040404-dddd', { parent: '261201-010101-aaaa' })}`);
  writeFileSync(join(dir, 'odd-crlf.md'), note('261205-050505-eeee', { parent: '"261204-040404-dddd"' }).replace(/\n/g, '\r\n'));
  writeFileSync(join(dir, 'odd-values.md'), note('20261206', { parent: '[261201-010101-aaaa, x]', plan: '[a, b]', created: '20261206' }));
  writeFileSync(join(dir, 'odd-body.md'), `${note('261207-070707-ffff', { parent: '261205-050505-eeee' })}\n## Goal\nงาน 仕事\n\n## Result\n---\ntype: agent-task\nid: not-this\nparent: nor-this\n---\n`);
  writeFileSync(join(dir, 'odd-open.md'), '---\ntype: agent-task\nid: 261208-080808-0000\n');
  writeFileSync(join(dir, 'odd-type.md'), '---\ntype: note\nid: 261209-090909-1111\n---\n');
  mkdirSync(join(dir, '00_target_auto.md'));
  try {
    symlinkSync(join(dir, 'missing-target.md'), join(dir, 'dangling.md'), 'file');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EACCES' && code !== 'ENOTSUP') throw error;
  }
  const memo = new TaskScanMemo(dir);
  expect(links(dir).length).toBe(8);
  for (let pass = 0; pass < 2; pass++) {
    expect(memo.scan()).toEqual(links(dir));
    for (const id of ['261201-010101-aaaa', '261202-020202-bbbb', '261203-030303-cccc', '261204-040404-dddd', '261205-050505-eeee', '20261206', '261207-070707-ffff', '261208-080808-0000', '261209-090909-1111', 'not-this', 'target', 'not-found']) {
      expect(memo.find(id)).toBe(findTaskFile(dir, id));
    }
  }
  const absent = new TaskScanMemo(join(dir, 'absent'));
  expect(absent.scan()).toEqual([]);
  expect(absent.find('target')).toBeNull();
});

test('the wait scan sees new, changed and removed notes, and does not re-read untouched ones', () => {
  const dir = join(root, 'changes');
  mkdirSync(dir);
  const parent = join(dir, '2026-12-01_261201-010101-aaaa_codex.md');
  const still = join(dir, '2026-12-01_261201-020202-bbbb_codex.md');
  writeFileSync(parent, note('261201-010101-aaaa'));
  writeFileSync(still, note('261201-020202-bbbb', { parent: 'p1' }));
  utimesSync(still, 1_700_000_000, 1_700_000_000);
  const memo = new TaskScanMemo(dir);
  expect(memo.scan()).toEqual(links(dir));

  // New note and a rewritten note are picked up on the next poll.
  const child = join(dir, '2026-12-02_261202-030303-cccc_claude.md');
  writeFileSync(child, note('261202-030303-cccc', { parent: '261201-010101-aaaa' }));
  writeFileSync(parent, note('261201-010101-aaaa', { parent: 'moved-under-another-task' }));
  expect(memo.scan()).toEqual(links(dir));

  // Same size, same modification time, same file: the note is not read again (this is what makes a poll cheap).
  writeFileSync(still, note('261201-020202-bbbb', { parent: 'p2' }));
  utimesSync(still, 1_700_000_000, 1_700_000_000);
  expect(memo.scan().find((t) => t.id === '261201-020202-bbbb')?.parent).toBe('p1');
  // Any change of the modification time makes it current again.
  utimesSync(still, 1_700_000_100, 1_700_000_100);
  expect(memo.scan()).toEqual(links(dir));

  unlinkSync(child);
  expect(memo.scan()).toEqual(links(dir));
  expect(memo.find('261202-030303-cccc')).toBeNull();
});

test('waitTasks includes hand-offs that appear while it waits and returns fresh task files', async () => {
  const dir = join(root, 'wait');
  const comms = join(dir, 'Agent-Comms');
  const tasksDir = join(comms, 'Tasks');
  mkdirSync(tasksDir, { recursive: true });
  writeFileSync(join(comms, 'README.md'), '# README\n');
  writeFileSync(join(comms, 'Board.md'), '# Board\n');
  const cfg = loadConfig({ paths: { home: dir, runsDir: join(dir, 'runs'), commsDir: comms, tasksDir, boardFile: join(comms, 'Board.md'), readmeFile: join(comms, 'README.md') }, readDirs: [], contextNotes: [] });
  const d = new Dispatcher({ config: cfg, log: () => {}, cacheMs: 0, pollMs: 30 });
  const file = (id: string, who: string) => join(tasksDir, `2026-12-13_${id}_${who}.md`);
  const P = '261213-100000-aaaa';
  const C = '261213-100001-bbbb';
  const G = '261213-100002-cccc';
  // The parent runs in another dispatcher process: this one can only watch its file.
  writeFileSync(file(P, 'codex'), note(P, { status: 'running', mode: 'read-only' }));
  for (let i = 0; i < 20; i++) writeFileSync(join(tasksDir, `2026-11-${String(i + 1).padStart(2, '0')}_2611${String(i + 1).padStart(2, '0')}-000000-0000_codex.md`), note(`2611${String(i + 1).padStart(2, '0')}-000000-0000`, { status: 'done' }));
  const waiting = d.waitTasks([P], 10_000);
  await sleep(60);
  writeFileSync(file(C, 'claude'), note(C, { parent: P, status: 'running', mode: 'read-only' }));
  writeFileSync(file(G, 'claude'), note(G, { parent: C, status: 'done', mode: 'read-only' }));
  await sleep(320);
  writeFileSync(file(P, 'codex'), note(P, { status: 'done', mode: 'read-only' }));
  writeFileSync(file(C, 'claude'), note(C, { parent: P, status: 'done', mode: 'read-only' }));
  const { docs, done } = await waiting;
  expect(done).toBe(true);
  expect(docs.map((x) => `${x.id} ${x.status}`).sort()).toEqual([`${P} done`, `${C} done`, `${G} done`]);
  expect(d.planTaskIds.bind(d, 'not-an-id')).toThrow('invalid plan_id');
});

test('waitPlan reads the folder once and returns what waitTasks returns for the plan ids', async () => {
  const dir = join(root, 'wait-plan');
  const comms = join(dir, 'Agent-Comms');
  const tasksDir = join(comms, 'Tasks');
  mkdirSync(tasksDir, { recursive: true });
  writeFileSync(join(comms, 'README.md'), '# README\n');
  writeFileSync(join(comms, 'Board.md'), '# Board\n');
  const cfg = loadConfig({ paths: { home: dir, runsDir: join(dir, 'runs'), commsDir: comms, tasksDir, boardFile: join(comms, 'Board.md'), readmeFile: join(comms, 'README.md') }, readDirs: [], contextNotes: [] });
  const d = new Dispatcher({ config: cfg, log: () => {}, cacheMs: 0, pollMs: 30 });
  const file = (id: string, who: string) => join(tasksDir, `2026-12-14_${id}_${who}.md`);
  const X = '261214-090000-beef';
  const Y = '261214-090001-cafe';
  // Plan order is by creation time, then id: B before A, though A sorts first by file name.
  const A = '261214-100000-aaaa';
  const B = '261214-100001-bbbb';
  const C = '261214-100002-cccc';
  const D = '261214-100003-dddd';
  writeFileSync(file(A, 'codex'), note(A, { plan: X, created: '2026-12-14T10:00:05+07:00', status: 'running', mode: 'read-only' }));
  writeFileSync(file(B, 'claude'), note(B, { plan: X, created: '2026-12-14T10:00:01+07:00', status: 'done', mode: 'read-only' }));
  writeFileSync(file(D, 'codex'), note(D, { plan: Y, created: '2026-12-14T10:00:02+07:00', status: 'done', mode: 'read-only' }));
  for (let i = 0; i < 20; i++) writeFileSync(join(tasksDir, `2026-11-${String(i + 1).padStart(2, '0')}_2611${String(i + 1).padStart(2, '0')}-000000-0000_codex.md`), note(`2611${String(i + 1).padStart(2, '0')}-000000-0000`, { status: 'done' }));
  expect(d.planTaskIds(X)).toEqual([B, A]);
  const waiting = d.waitPlan(X, 10_000);
  await sleep(60);
  // A hand-off child carries no plan id: it joins the wait through its parent, as in waitTasks.
  writeFileSync(file(C, 'claude'), note(C, { parent: A, created: '2026-12-14T10:00:09+07:00', status: 'done', mode: 'read-only' }));
  writeFileSync(file(A, 'codex'), note(A, { plan: X, created: '2026-12-14T10:00:05+07:00', status: 'done', mode: 'read-only' }));
  const { docs, done } = await waiting;
  expect(done).toBe(true);
  expect(docs.map((x) => `${x.id} ${x.status}`)).toEqual([`${B} done`, `${A} done`, `${C} done`]);
  expect(await d.waitPlan(X, 0)).toEqual(await d.waitTasks(d.planTaskIds(X), 0));
  expect((await d.waitPlan(Y, 0)).docs.map((x) => x.id)).toEqual([D]);
  await expect(d.waitPlan('not-an-id', 0)).rejects.toThrow('invalid plan_id');
  await expect(d.waitPlan('261214-999999-ffff', 0)).rejects.toThrow('plan 261214-999999-ffff has no task files');
});

test('status and result read the note again each time and follow it when it moves', () => {
  const dir = join(root, 'seen');
  const comms = join(dir, 'Agent-Comms');
  const tasksDir = join(comms, 'Tasks');
  mkdirSync(tasksDir, { recursive: true });
  writeFileSync(join(comms, 'README.md'), '# README\n');
  writeFileSync(join(comms, 'Board.md'), '# Board\n');
  const cfg = loadConfig({ paths: { home: dir, runsDir: join(dir, 'runs'), commsDir: comms, tasksDir, boardFile: join(comms, 'Board.md'), readmeFile: join(comms, 'README.md') }, readDirs: [], contextNotes: [] });
  const d = new Dispatcher({ config: cfg, log: () => {}, cacheMs: 0, pollMs: 30 });
  const T = '261214-110000-aaaa';
  const first = join(tasksDir, `2026-12-14_${T}_codex.md`);
  const body = (status: string, result: string) => `${note(T, { status, mode: 'read-only' })}\n## Result\n${result}\n`;
  writeFileSync(first, body('running', '(pending)'));
  expect(d.status(T)).toMatchObject({ status: 'running', task_file: first });
  expect(d.result(T).summary).toBe('(no result yet)');
  // Changed in place: the next call reads the new content, from the same file.
  writeFileSync(first, body('done', 'answer one'));
  expect(d.status(T)).toMatchObject({ status: 'done', task_file: first });
  expect(d.result(T)).toMatchObject({ status: 'done', summary: 'answer one', task_file: first });
  // A copy whose name sorts first does not take over a task that is still where it was read.
  const copy = join(tasksDir, `2026-12-14_${T}_codex 1.md`);
  writeFileSync(copy, body('running', '(pending)'));
  expect(d.status(T)).toMatchObject({ status: 'done', task_file: first });
  unlinkSync(copy);
  // Renamed in Obsidian: found again by content, then read from its new place.
  const moved = join(tasksDir, 'moved.md');
  writeFileSync(moved, body('failed', 'answer two'));
  unlinkSync(first);
  expect(d.result(T)).toMatchObject({ status: 'failed', summary: 'answer two', task_file: moved });
  expect(d.status(T)).toMatchObject({ status: 'failed', task_file: moved });
  // The file now holds another task: not this one any more.
  writeFileSync(moved, note('261214-110001-bbbb', { status: 'done' }));
  expect(() => d.status(T)).toThrow(`Task ${T} not found in ${tasksDir}`);
  unlinkSync(moved);
  expect(() => d.result(T)).toThrow(`Task ${T} not found in ${tasksDir}`);
});

test('bangkokTime keeps its exact shapes with the shared formatter', () => {
  // 2026-12-31 17:00:05 UTC is 2027-01-01 00:00:05 in Bangkok: year rollover and hour 00, not 24.
  expect(bangkokTime(new Date(Date.UTC(2026, 11, 31, 17, 0, 5)))).toEqual({ date: '2027-01-01', time: '00:00', iso: '2027-01-01T00:00:05+07:00', compact: '270101-000005' });
  expect(bangkokTime(new Date(Date.UTC(2026, 9, 8, 18, 30, 12)))).toEqual({ date: '2026-10-09', time: '01:30', iso: '2026-10-09T01:30:12+07:00', compact: '261009-013012' });
  expect(bangkokTime(new Date(Date.UTC(2026, 1, 28, 16, 59, 59))).iso).toBe('2026-02-28T23:59:59+07:00');
});

test('appendBoardLine adds a missing newline by looking at the last byte only', () => {
  const dir = join(root, 'board');
  mkdirSync(dir);
  const board = join(dir, 'Board.md');
  appendBoardLine(board, 'first'); // no file yet
  expect(readFileSync(board, 'utf8')).toBe('first\n');
  appendBoardLine(board, 'second');
  expect(readFileSync(board, 'utf8')).toBe('first\nsecond\n');
  writeFileSync(board, '# Board\nบรรทัดไทยไม่มีขึ้นบรรทัดใหม่');
  appendBoardLine(board, 'third');
  expect(readFileSync(board, 'utf8')).toBe('# Board\nบรรทัดไทยไม่มีขึ้นบรรทัดใหม่\nthird\n');
  writeFileSync(board, '');
  appendBoardLine(board, 'only');
  expect(readFileSync(board, 'utf8')).toBe('only\n');
});
