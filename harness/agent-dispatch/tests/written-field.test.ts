import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listNewestTasks, scanQueuedTasks, scanTasks } from '../src/taskfile';

// The task list and the queue scan read `type`, `created` and `status` without the frontmatter
// parser when a note holds them in the form the dispatcher writes. Every note here pins that those
// reads give what the parser gives, including the lines that look written but are not.

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) if (root.startsWith(join(tmpdir(), 'harness-written-'))) rmSync(root, { recursive: true, force: true });
});

function vault(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-written-'));
  roots.push(root);
  // Plain written notes, enough of them that the list takes its quick path (four times the limit).
  for (let n = 0; n < 120; n++) {
    const day = String(1 + (n % 20)).padStart(2, '0');
    writeFileSync(join(root, `plain-${String(n).padStart(3, '0')}.md`), `---\ntype: "agent-task"\nid: "plain-${n}"\nstatus: "${n % 3 ? 'done' : 'queued'}"\ncreated: "2026-11-${day}T10:00:00.000+07:00"\n---\n\n## Request\nplain ${n}\n`);
  }
  return root;
}

const head = (lines: string[]) => `---\n${lines.join('\n')}\n---\n\n## Request\nbody\n`;
const LATEST = 'created: "2026-12-31T23:00:00.000+07:00"';

const tricky: Record<string, string> = {
  // The parser keeps the last of two lines with one key.
  'two-created': head(['type: "agent-task"', 'id: "two-created"', LATEST, 'created: "2026-01-01T00:00:00.000+07:00"']),
  // A line separator inside the quotes stops the parser's key line from matching: no date at all.
  'separator': head(['type: "agent-task"', 'id: "separator"', 'created: "2026-12-31T23:00:00.000+07:00 "']),
  // Not key lines: a comment, an indented line, an item of a block list.
  'comment': head(['type: "agent-task"', 'id: "comment"', `# ${LATEST}`]),
  'indented': head(['type: "agent-task"', 'id: "indented"', 'topic: |', `  ${LATEST}`]),
  'block-item': head(['type: "agent-task"', 'id: "block-item"', 'depends_on:', `- ${LATEST}`]),
  // A longer key that starts with the same letters.
  'longer-key': head(['type: "agent-task"', 'id: "longer-key"', 'created_at: "2026-12-31T23:59:00.000+07:00"', 'created: "2026-11-30T00:00:00.000+07:00"']),
  // Other spellings the parser accepts, read by the parser.
  'single-quoted': head(["type: 'agent-task'", 'id: "single-quoted"', "created: '2026-12-31T22:00:00.000+07:00'"]),
  'unquoted': head(['type: agent-task', 'id: "unquoted"', 'created: 2026-12-31T21:00:00.000+07:00', 'status: queued']),
  'escaped': head(['type: "agent-task"', 'id: "escaped"', 'created: "2026-12-31T20:00:00.000+07:00\\u0020"']),
  'trailing-space': head(['type: "agent-task" ', 'id: "trailing-space"', 'created: "2026-12-31T19:00:00.000+07:00" ']),
  'crlf': head(['type: "agent-task"', 'id: "crlf"', 'created: "2026-12-31T18:00:00.000+07:00"']).replace(/\n/g, '\r\n'),
  'bom': '﻿' + head(['type: "agent-task"', 'id: "bom"', 'created: "2026-12-31T17:00:00.000+07:00"']),
  // Not a task, in the written form.
  'other-type': head(['type: "note"', 'id: "other-type"', LATEST]),
  // Status lines the queue scan must not take as another status.
  'two-status': head(['type: "agent-task"', 'id: "two-status"', 'status: "done"', 'status: "queued"']),
  'status-separator': head(['type: "agent-task"', 'id: "status-separator"', 'status: "done "']),
  'status-empty': head(['type: "agent-task"', 'id: "status-empty"', 'status: ""']),
  'status-comment': head(['type: "agent-task"', 'id: "status-comment"', '# status: "done"']),
  'status-block': head(['type: "agent-task"', 'id: "status-block"', 'request: >', '  status: "done"']),
};

test('the task list orders written and hand-written notes as the full scan does', () => {
  const root = vault();
  for (const [name, text] of Object.entries(tricky)) writeFileSync(join(root, `${name}.md`), text);
  const full = scanTasks(root).sort((a, b) => b.created.localeCompare(a.created));
  for (const limit of [1, 3, 5, 10, 20]) expect(listNewestTasks(root, limit)).toEqual(full.slice(0, limit));
  // The notes whose dates only look written are not the newest.
  const newest = listNewestTasks(root, 10).map((t) => t.id);
  for (const id of ['two-created', 'separator', 'comment', 'indented', 'block-item', 'other-type']) expect(newest).not.toContain(id);
  expect(newest).toContain('single-quoted');
  expect(newest).toContain('longer-key');
});

test('the queue scan finds the same queued notes as the full scan', () => {
  const root = vault();
  for (const [name, text] of Object.entries(tricky)) writeFileSync(join(root, `${name}.md`), text);
  const queued = scanQueuedTasks(root);
  expect(queued).toEqual(scanTasks(root).filter((t) => t.status === 'queued'));
  const ids = queued.map((t) => t.id);
  for (const id of ['two-status', 'status-separator', 'status-empty', 'status-comment', 'status-block', 'unquoted']) expect(ids).toContain(id);
  expect(ids).toContain('plain-0');
  expect(ids).not.toContain('plain-1');
});
