/**
 * Task files in Obsidian (`Agent-Comms/Tasks/*.md`) are the canonical queue entries.
 * YAML frontmatter holds the state; the body holds the request, the routing plan, a concise
 * result and a short log. Raw output stays in `runs/<id>/` and is only linked.
 */
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Mode, Status } from './config';
import { MODES } from './config';
import { parseFrontmatter, parseSections, renderFrontmatter, type FMData } from './frontmatter';
import { redactSecrets } from './redact';
import { bangkokTime, oneLine, writeFileAtomic } from './util';

export const TASK_TYPE = 'agent-task';

export interface TaskDoc {
  id: string;
  root: string;
  parent: string;
  hop: number;
  plan: string;
  key: string;
  from: string;
  to: string;
  agent: string;
  weight: string;
  kind: string;
  model: string;
  mode: Mode;
  /** Needs (files, vault, execute, network); empty = default (files). */
  needs: string[];
  /** Named rule block (templates.ts) and its word limit. */
  template: string;
  words: number | null;
  cwd: string;
  topic: string;
  /** Write mode: the validated base ref the worktree was cut from (default origin/main). */
  base: string;
  branch: string;
  worktree: string;
  status: Status;
  depends_on: string[];
  owner_quote: string;
  timeout_sec: number;
  urgent: boolean;
  failover: boolean;
  claude_weekly_percent: number | null;
  attempts: number;
  created: string;
  updated: string;
  started: string;
  ended: string;
  run_log: string;
  /** Body sections. */
  request: string;
  routing: string;
  result: string;
  log: string[];
  /** Path of the task file (not stored in frontmatter). */
  file: string;
}

const ORDER = [
  'type', 'id', 'root', 'parent', 'hop', 'plan', 'key', 'from', 'to', 'agent', 'weight', 'kind', 'model', 'mode',
  'needs', 'template', 'words', 'cwd', 'topic', 'base', 'branch', 'worktree', 'status', 'depends_on', 'owner_quote', 'timeout_sec', 'urgent', 'failover',
  'claude_weekly_percent', 'attempts', 'created', 'updated', 'started', 'ended', 'run_log',
];

export function taskFileName(doc: Pick<TaskDoc, 'id' | 'created' | 'agent' | 'to'>): string {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(doc.created)?.[0] ?? bangkokTime().date;
  const who = (doc.agent || doc.to || 'auto').replace(/[^a-z0-9-]/gi, '');
  return `${date}_${doc.id}_${who}.md`;
}

export function renderTask(doc: TaskDoc): string {
  const data: FMData = { type: TASK_TYPE };
  for (const k of ORDER) {
    if (k === 'type') continue;
    const v = (doc as any)[k];
    data[k] = v === undefined ? '' : v;
  }
  if (data.claude_weekly_percent === null) data.claude_weekly_percent = '';
  if (data.words === null) data.words = '';
  // Optional fields stay out of the file while unused (fewer tokens for every reader).
  for (const k of ['needs', 'template', 'words', 'base']) {
    const v = data[k];
    if (v === '' || (Array.isArray(v) && !v.length)) delete data[k];
  }
  const title = `# Task ${doc.id}: ${oneLine(doc.request, 70)}`;
  const body = [
    title,
    '',
    '## Request',
    demote(redactSecrets(doc.request.trim())),
    '',
    '## Routing',
    doc.routing.trim() || '(not routed yet)',
    '',
    '## Result',
    demote(doc.result.trim()) || '(pending)',
    '',
    '## Log',
    ...(doc.log.length ? doc.log.map((l) => `- ${l}`) : ['- (empty)']),
    '',
  ].join('\n');
  return renderFrontmatter(data, ORDER) + '\n' + body;
}

/** Keep user text from creating new ## sections that would break parsing. */
function demote(text: string): string {
  return text.replace(/^##(?=\s)/gm, '###');
}

function str(v: unknown): string {
  if (v === null || v === undefined) return '';
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** Parse a task file. Returns null for notes that are not agent tasks. */
export function parseTask(text: string, file: string): TaskDoc | null {
  const fm = parseFrontmatter(text);
  if (!fm || fm.data.type !== TASK_TYPE) return null;
  const d = fm.data;
  const sections = parseSections(fm.body);
  const mode = str(d.mode) as Mode;
  const weekly = d.claude_weekly_percent;
  return {
    id: str(d.id),
    root: str(d.root),
    parent: str(d.parent),
    hop: Number(d.hop) || 0,
    plan: str(d.plan),
    key: str(d.key),
    from: str(d.from) || 'owner',
    to: str(d.to) || 'auto',
    agent: str(d.agent),
    weight: str(d.weight),
    kind: str(d.kind),
    model: str(d.model),
    mode: MODES.includes(mode) ? mode : ('' as Mode),
    needs: Array.isArray(d.needs) ? d.needs.map(String) : str(d.needs) ? str(d.needs).split(/[,\s]+/).filter(Boolean) : [],
    template: str(d.template),
    words: typeof d.words === 'number' ? d.words : null,
    cwd: str(d.cwd),
    topic: str(d.topic),
    base: str(d.base),
    branch: str(d.branch),
    worktree: str(d.worktree),
    status: (str(d.status) || 'queued') as Status,
    depends_on: Array.isArray(d.depends_on) ? d.depends_on.map(String) : str(d.depends_on) ? str(d.depends_on).split(/[,\s]+/).filter(Boolean) : [],
    owner_quote: str(d.owner_quote),
    timeout_sec: Number(d.timeout_sec) || 0,
    urgent: d.urgent === true,
    failover: d.failover !== false,
    claude_weekly_percent: typeof weekly === 'number' ? weekly : null,
    attempts: Number(d.attempts) || 0,
    created: str(d.created),
    updated: str(d.updated),
    started: str(d.started),
    ended: str(d.ended),
    run_log: str(d.run_log),
    request: sections['Request'] ?? str(d.request),
    routing: sections['Routing'] ?? '',
    result: sections['Result'] === '(pending)' ? '' : sections['Result'] ?? '',
    log: (sections['Log'] ?? '')
      .split('\n')
      .map((l) => l.replace(/^-\s*/, '').trim())
      .filter((l) => l && l !== '(empty)'),
    file,
  };
}

export function readTask(file: string): TaskDoc | null {
  try {
    return parseTask(readFileSync(file, 'utf8'), file);
  } catch {
    return null;
  }
}

export function writeTask(doc: TaskDoc): void {
  doc.updated = bangkokTime().iso;
  writeFileAtomic(doc.file, renderTask(doc));
}

export function listTaskFiles(tasksDir: string): string[] {
  if (!existsSync(tasksDir)) return [];
  return readdirSync(tasksDir, { withFileTypes: true })
    .filter((entry) => {
      if (!entry.name.toLowerCase().endsWith('.md')) return false;
      if (entry.isFile()) return true;
      if (!entry.isSymbolicLink()) return false;
      try {
        return statSync(join(tasksDir, entry.name)).isFile();
      } catch {
        return false;
      }
    })
    .map((entry) => join(tasksDir, entry.name))
    .sort();
}

export function scanTasks(tasksDir: string): TaskDoc[] {
  const out: TaskDoc[] = [];
  for (const f of listTaskFiles(tasksDir)) {
    const t = readTask(f);
    if (t) out.push(t);
  }
  return out;
}

/**
 * Where the frontmatter of a note ends: the index of the closing `\n---` that parseFrontmatter()
 * finds, or null when this quick look cannot tell and the note must be parsed in full.
 */
function headerEnd(content: string): number | null {
  const start = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  let bodyStart: number;
  if (content.startsWith('---\n', start)) bodyStart = start + 4;
  else if (content.startsWith('---\r\n', start)) bodyStart = start + 5;
  else return null;
  const end = content.indexOf('\n---', bodyStart);
  return end < 0 ? null : end;
}

/**
 * Whether `mention` can stand in for a frontmatter value: a value equal to it, or a list holding it,
 * can only be read from frontmatter that contains it as written. That holds for text without spaces,
 * commas, quotes, comment marks or backslashes that is not the way a number prints (`1e+21` can be read
 * from `1000000000000000000000`). Task ids (`261215-120000-ab12`) and status names qualify.
 */
function literalMention(mention: string | undefined): mention is string {
  return !!mention && /^[A-Za-z0-9_.:+-]+$/.test(mention) && !/^-?[0-9.]+(e[+-]?[0-9]+)?$/i.test(mention);
}

/**
 * The task notes that pass `keep`, in file order, as scanTasks().filter(keep) gives them. Every call
 * reads every note from disk again (no cache across requests); what it saves is the parse.
 * `mention` (see literalMention) is text that every note `keep` accepts holds in its frontmatter.
 * A note whose frontmatter contains neither that text nor a backslash (the one way a quoted value
 * can spell text it does not contain) is skipped unparsed. Every other note is parsed in full.
 */
export function scanTasksWhere(tasksDir: string, keep: (doc: TaskDoc) => boolean, mention: string, limit = Infinity): TaskDoc[] {
  const literal = literalMention(mention) ? mention : null;
  const out: TaskDoc[] = [];
  for (const file of listTaskFiles(tasksDir)) {
    if (out.length >= limit) break;
    try {
      const content = readFileSync(file, 'utf8');
      const end = literal === null ? null : headerEnd(content);
      if (end !== null && !within(content, literal!, end) && !within(content, '\\', end)) continue;
      const doc = parseTask(content, file);
      if (doc && keep(doc)) out.push(doc);
    } catch {
      // As in readTask(): an unreadable or unparseable note is not a task.
    }
  }
  return out;
}

function within(content: string, text: string, end: number): boolean {
  const at = content.indexOf(text);
  return at >= 0 && at < end;
}

/**
 * The frontmatter as parseFrontmatter() splits it into lines (the text between the opening `---`
 * and the closing `\n---`), for a note with no byte-order mark and no carriage return before the
 * close. Null otherwise, and the note is parsed in full.
 */
function writtenHead(content: string): string | null {
  if (!content.startsWith('---\n')) return null;
  const end = content.indexOf('\n---', 4);
  if (end < 0) return null;
  const head = content.slice(4, end);
  return head.includes('\r') ? null : head;
}

/**
 * A frontmatter value read without the parser, for the form renderFrontmatter() writes. It is the
 * value only when exactly one line of `head` starts with `key` and that line is `key: "value"`, the
 * value holding no quote, backslash or line separator. parseFrontmatter() then visits that line as
 * a key line and reads the same string from it, and no other line can set the key: a key line starts
 * with its key, and no block can swallow a line that starts with a letter. Undefined otherwise.
 */
function writtenField(head: string, key: string): string | undefined {
  let at = 0;
  if (!head.startsWith(key)) {
    at = head.indexOf('\n' + key) + 1;
    if (at === 0) return undefined;
  }
  if (head.indexOf('\n' + key, at) >= 0) return undefined;
  const open = key + ': "';
  if (!head.startsWith(open, at)) return undefined;
  const nl = head.indexOf('\n', at);
  const close = (nl < 0 ? head.length : nl) - 1;
  if (close < at + open.length || head.charCodeAt(close) !== 34) return undefined;
  const value = head.slice(at + open.length, close);
  return /["\\\u2028\u2029]/.test(value) ? undefined : value;
}

/**
 * The queued task notes, in file order, as scanTasks().filter((t) => t.status === 'queued') gives
 * them. Every note is read on every call; a note whose status line, as writtenField() reads it,
 * names another status is skipped unparsed. Every other note is parsed in full.
 */
export function scanQueuedTasks(tasksDir: string): TaskDoc[] {
  const out: TaskDoc[] = [];
  for (const file of listTaskFiles(tasksDir)) {
    try {
      const content = readFileSync(file, 'utf8');
      const head = writtenHead(content);
      const status = head === null ? undefined : writtenField(head, 'status');
      if (status !== undefined && status !== '' && status !== 'queued') continue;
      const doc = parseTask(content, file);
      if (doc && doc.status === 'queued') out.push(doc);
    } catch {
      // As in readTask(): an unreadable or unparseable note is not a task.
    }
  }
  return out;
}

const NEED_FULL_TASK = Symbol('unconfirmed task header');
const MAX_LIST_RETAINED_BYTES = 8 * 1024 * 1024;

function createdInTaskHeader(content: string): string | null | typeof NEED_FULL_TASK {
  const start = content.charCodeAt(0) === 0xfeff ? 1 : 0;
  let bodyStart: number;
  if (content.startsWith('---\n', start)) bodyStart = start + 4;
  else if (content.startsWith('---\r\n', start)) bodyStart = start + 5;
  else return content.length < 5 ? NEED_FULL_TASK : null;
  const end = content.indexOf('\n---', bodyStart);
  if (end < 0) return NEED_FULL_TASK;
  const head = writtenHead(content);
  if (head !== null) {
    const type = writtenField(head, 'type');
    if (type !== undefined && type !== TASK_TYPE) return null;
    const created = type === undefined ? undefined : writtenField(head, 'created');
    if (created !== undefined) return created;
  }
  const header = parseFrontmatter(content.slice(0, end + 4))?.data;
  if (!header || header.type !== TASK_TYPE) return null;
  const created = header.created;
  return created === undefined ? '' : typeof created === 'string' ? created : NEED_FULL_TASK;
}

/** Only for the read-only task list. Read each note once, retaining at most the newest limit
 * documents and parsing their bodies. Do not use a cross-request cache or alter queue scans. */
export function listNewestTasks(tasksDir: string, limit: number): TaskDoc[] {
  const files = listTaskFiles(tasksDir);
  const fullScan = () => files.flatMap((file) => {
    const task = readTask(file);
    return task ? [task] : [];
  }).sort((a, b) => (b.created || '').localeCompare(a.created || '')).slice(0, limit);
  if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 100 || files.length < limit * 4) return fullScan();
  type Entry = { file: string; created: string; content: string; doc?: TaskDoc };
  const rows: Entry[] = [];
  let retained = 0;
  for (const file of files) {
    try {
      const content = readFileSync(file, 'utf8');
      const header = createdInTaskHeader(content);
      if (header === null) continue;
      const doc = header === NEED_FULL_TASK ? parseTask(content, file) : undefined;
      if (doc === null) continue;
      const created = header === NEED_FULL_TASK ? doc!.created : header;

      if (rows.length === limit && created.localeCompare(rows.at(-1)!.created) <= 0) continue;
      let left = 0;
      let right = rows.length;
      while (left < right) {
        const middle = (left + right) >>> 1;
        if (rows[middle]!.created.localeCompare(created) < 0) right = middle;
        else left = middle + 1; // filename order for equal timestamps, as in the stable sort
      }
      rows.splice(left, 0, { file, created, content, doc });
      retained += content.length * 2;
      if (rows.length > limit) retained -= rows.pop()!.content.length * 2;
      if (retained > MAX_LIST_RETAINED_BYTES) return fullScan();
    } catch {
      // As in readTask(), unreadable or unparseable notes do not join the list.
    }
  }
  try {
    const result: TaskDoc[] = [];
    for (const row of rows) {
      const doc = row.doc ?? parseTask(row.content, row.file);
      if (!doc || doc.created !== row.created) return fullScan();
      result.push(doc);
    }
    return result;
  } catch {
    return fullScan();
  }
}

/**
 * Repeated scans of one Tasks folder while a caller waits. A note is read and parsed again only when
 * its size, modification time or file identity changed, so a poll costs one directory listing and one
 * stat per note instead of reading every archived task. Only the header fields a wait needs are kept
 * (id, parent, plan, created); the tasks being waited for are always re-read in full. One instance serves one wait and is then
 * dropped: nothing is cached across requests.
 */
export type TaskLinks = { id: string; parent: string; plan: string; created: string };
type MemoEntry = { mtimeMs: number; size: number; ino: number; links: TaskLinks | null };

/** Header fields as parseTask() reads them, from the same frontmatter parse, without the body. */
function taskLinks(text: string): TaskLinks | null {
  const fm = parseFrontmatter(text);
  if (!fm || fm.data.type !== TASK_TYPE) return null;
  const d = fm.data;
  return { id: str(d.id), parent: str(d.parent), plan: str(d.plan), created: str(d.created) };
}

/**
 * A note's links and the stat they were read under, from one open of the file. A second open
 * for the stat made the first poll of a wait slower than a scan without a memo.
 */
function readLinks(file: string): MemoEntry | null {
  const fd = openSync(file, 'r');
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    let links: TaskLinks | null = null;
    try {
      links = taskLinks(readFileSync(fd, 'utf8'));
    } catch {
      // Unreadable: listed, but not a task for this scan, as readTask() treats it.
    }
    return { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, links };
  } finally {
    closeSync(fd);
  }
}

export class TaskScanMemo {
  private seen = new Map<string, MemoEntry>();
  private names: string[] = [];
  private byId = new Map<string, string>();
  /** The folder with its trailing separator: `prefix + name` equals `join(tasksDir, name)`. */
  private readonly prefix: string;

  constructor(private readonly tasksDir: string) {
    this.prefix = join(tasksDir, 'x').slice(0, -1);
  }

  /** The header fields of every task note, in the file order scanTasks() uses. */
  scan(): TaskLinks[] {
    const next: typeof this.seen = new Map();
    const links: TaskLinks[] = [];
    this.names = [];
    this.byId = new Map();
    const all = existsSync(this.tasksDir) ? readdirSync(this.tasksDir) : [];
    for (const name of all.filter((n) => n.toLowerCase().endsWith('.md')).sort()) {
      const file = this.prefix + name;
      let entry = this.seen.get(name);
      try {
        if (entry) {
          const st = statSync(file);
          if (!st.isFile()) continue;
          if (entry.mtimeMs !== st.mtimeMs || entry.size !== st.size || entry.ino !== st.ino) entry = undefined;
        }
        entry ??= readLinks(file) ?? undefined;
      } catch {
        continue;
      }
      if (!entry) continue;
      next.set(name, entry);
      this.names.push(name);
      if (entry.links) {
        links.push(entry.links);
        if (!this.byId.has(entry.links.id)) this.byId.set(entry.links.id, file);
      }
    }
    this.seen = next;
    return links;
  }

  /** The file findTaskFile() would return for this id, answered from the last scan. */
  find(id: string): string | null {
    const marker = `_${id}_`;
    const named = this.names.find((name) => name.includes(marker));
    return named ? this.prefix + named : this.byId.get(id) ?? null;
  }
}

export function findTaskFile(tasksDir: string, id: string): string | null {
  const marker = `_${id}_`;
  // Polling a normal task should not stat every archived file in the queue.
  if (existsSync(tasksDir)) {
    const matchingNames = readdirSync(tasksDir)
      .filter((name) => name.toLowerCase().endsWith('.md') && name.includes(marker))
      .sort();
    for (const name of matchingNames) {
      const file = join(tasksDir, name);
      try {
        if (statSync(file).isFile()) return file;
      } catch {
        // A concurrent rename/removal is handled by the next candidate or legacy scan.
      }
    }
  }
  // Retain content-based discovery for files renamed outside the dispatcher.
  return scanTasksWhere(tasksDir, (t) => t.id === id, id, 1)[0]?.file ?? null;
}

export function appendBoardLine(boardFile: string, line: string): void {
  let prefix = '';
  try {
    // Only the last byte decides whether a newline is missing; the board grows with every task.
    const fd = openSync(boardFile, 'r');
    try {
      const size = fstatSync(fd).size;
      const last = Buffer.alloc(1);
      if (size > 0 && readSync(fd, last, 0, 1, size - 1) === 1 && last[0] !== 0x0a) prefix = '\n';
    } finally {
      closeSync(fd);
    }
  } catch {}
  appendFileSync(boardFile, `${prefix}${redactSecrets(line)}\n`, 'utf8');
}

export function boardLine(t: { time?: string; what: string }): string {
  const now = bangkokTime();
  return `- ${now.date} ${t.time ?? now.time} (Asia/Bangkok) — agent-dispatch: ${t.what}`;
}

export function logLine(text: string): string {
  const now = bangkokTime();
  return `${now.date} ${now.time} ${redactSecrets(text)}`;
}
