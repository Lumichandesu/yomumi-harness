// The queue scans that look for a few notes (interrupted runs, a root's hand-off count, the dependents
// of a re-queued task, a renamed note) skip a note without parsing it when its frontmatter cannot hold
// what they look for. What they return must be what scanTasks().filter() returned.
import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findTaskFile, scanTasks, scanTasksWhere, type TaskDoc } from '../src/taskfile';

const root = mkdtempSync(join(tmpdir(), 'agent-dispatch-scan-where-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const ID = '261215-120000-ab12';
const OTHER = '261215-130000-cd34';
const ids = (docs: TaskDoc[]) => docs.map((d) => `${d.id}@${d.file.slice(d.file.lastIndexOf('/') + 1)}`);

/** Header lines that spell a value in every form the frontmatter reader accepts. */
const forms = (v: string) => [
  v,
  `"${v}"`,
  `'${v}'`,
  `[${v}]`,
  `["${v}", x]`,
  `"${[...v].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join('')}"`,
  `|\n  ${v}`,
  `\n  - ${v}`,
  `\n  - "${v}"`,
];

function vault(name: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  let n = 0;
  const put = (text: string) => writeFileSync(join(dir, `${String(n++).padStart(3, '0')}.md`), text);
  for (const [key, value] of [['status', 'running'], ['status', 'queued'], ['status', 'done'], ['id', ID], ['id', OTHER], ['root', ID], ['root', ''], ['depends_on', ID], ['depends_on', OTHER]] as const) {
    for (const form of forms(value)) {
      const lines = [`type: agent-task`, key === 'id' ? '' : `id: ${OTHER}`, `${key}: ${form}`, key === 'status' ? '' : `status: queued`].filter(Boolean);
      put(`---\n${lines.join('\n')}\n---\n# Task\n\n## Request\nrun it\n`);
      put(`\uFEFF---\r\n${lines.join('\r\n')}\r\n---\r\n## Result\r\nok\r\n`);
    }
  }
  // The text in the body only, in a comment, in another key, or in a note that is not a task.
  put(`---\ntype: agent-task\nid: ${OTHER}\nstatus: done\n---\n## Result\nstatus: running ${ID} \\\n`);
  put(`---\ntype: agent-task\nid: ${OTHER}\n# status: running\nstatus: done\ntopic: ${ID}\n---\n`);
  put(`---\ntype: note\nid: ${ID}\nstatus: running\n---\n`);
  put(`---\ntype: agent-task\nid: ${ID}\nstatus: running\n`); // never closed: not a task
  put(`---\ntype: agent-task\n---\n---\nid: ${ID}\nstatus: running\n---\n`); // the second block is body
  put(`# Plain note mentioning ${ID} and running\n`);
  put(`---\ntype: agent-task\nid: ${ID}\nstatus: running\n---`); // closing line ends the file
  put(`---\ntype: agent-task\nid:${ID}\nstatus:running\n---\n`);
  put(`---\ntype: agent-task\nid: ${ID}\nstatus: running\nstatus: done\n---\n`); // the last key wins
  put(`---\ntype: agent-task\nid: ${OTHER}\nstatus: done\nstatus: >\n  running\n---\n`);
  put('');
  return dir;
}

test('each narrowed scan returns what the full scan and a filter return', () => {
  const dir = vault('parity');
  const cases: [string, (d: TaskDoc) => boolean, string][] = [
    ['interrupted runs', (d) => d.status === 'running', 'running'],
    ['a root and its hand-offs', (d) => (d.root || d.id) === ID, ID],
    ['dependents of a re-queue', (d) => d.status === 'queued' && d.depends_on.includes(ID), ID],
    ['a note by id', (d) => d.id === ID, ID],
    ['another note by id', (d) => d.id === OTHER, OTHER],
  ];
  const all = scanTasks(dir);
  for (const [name, keep, mention] of cases) {
    const want = ids(all.filter(keep));
    expect([name, ids(scanTasksWhere(dir, keep, mention))]).toEqual([name, want]);
    expect(want.length).toBeGreaterThan(0);
  }
  // A value spelled with escapes is found through its backslash.
  expect(all.some((d) => d.status === 'running' && /\\u/.test(readFileSync(d.file, 'utf8')))).toBe(true);
});

test('a limit stops at the first notes in file order', () => {
  const dir = vault('limit');
  const all = scanTasks(dir).filter((d) => d.id === ID);
  expect(ids(scanTasksWhere(dir, (d) => d.id === ID, ID, 1))).toEqual(ids(all.slice(0, 1)));
});

test('text a number can print is not used to skip notes', () => {
  const dir = join(root, 'numbers');
  mkdirSync(dir);
  writeFileSync(join(dir, 'a.md'), '---\ntype: agent-task\nid: 1000000000000000000000\n---\n');
  writeFileSync(join(dir, 'b.md'), '---\ntype: agent-task\nid: 1.50\n---\n');
  for (const id of ['1e+21', '1.5']) {
    expect(ids(scanTasksWhere(dir, (d) => d.id === id, id))).toEqual(ids(scanTasks(dir).filter((d) => d.id === id)));
    expect(scanTasksWhere(dir, (d) => d.id === id, id).length).toBe(1);
  }
  // Text with a space could be joined from two lines of a folded value: never used to skip.
  writeFileSync(join(dir, 'c.md'), '---\ntype: agent-task\nid: >\n  two\n  words\n---\n');
  expect(scanTasksWhere(dir, (d) => d.id === 'two words', 'two words').length).toBe(1);
});

test('a renamed note is still found by its content', () => {
  const dir = join(root, 'renamed');
  mkdirSync(dir);
  writeFileSync(join(dir, 'a.md'), `---\ntype: agent-task\nid: ${OTHER}\ndepends_on: [${ID}]\n---\n`);
  writeFileSync(join(dir, 'b.md'), `---\ntype: agent-task\nid: "\\u0032${ID.slice(1)}"\n---\n`);
  writeFileSync(join(dir, 'c.md'), `---\ntype: agent-task\nid: ${ID}\n---\n`);
  expect(findTaskFile(dir, ID)).toBe(join(dir, 'b.md'));
  expect(findTaskFile(dir, '261215-140000-ef56')).toBeNull();
});
