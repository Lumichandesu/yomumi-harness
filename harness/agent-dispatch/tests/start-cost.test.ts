// A fresh process used to build the Bangkok date formatter and load node:crypto before its command started,
// whether or not the command would ever write. Both now wait for first use. What they give is the same.
import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ID_RE, bangkokTime, newId, writeFileAtomic } from '../src/util';

const root = mkdtempSync(join(tmpdir(), 'agent-dispatch-start-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('bangkokTime gives the same four forms as before', () => {
  expect(bangkokTime(new Date('2026-10-08T18:30:12Z'))).toEqual({ date: '2026-10-09', time: '01:30', iso: '2026-10-09T01:30:12+07:00', compact: '261009-013012' });
  expect(bangkokTime(new Date('2026-12-31T17:00:00Z'))).toEqual({ date: '2027-01-01', time: '00:00', iso: '2027-01-01T00:00:00+07:00', compact: '270101-000000' });
});

test('ids keep their shape: the time, then four lowercase hex digits', () => {
  const at = new Date('2026-10-08T18:30:12Z');
  const ids = Array.from({ length: 200 }, () => newId(at));
  for (const id of ids) {
    expect(ID_RE.test(id)).toBe(true);
    expect(id.startsWith('261009-013012-')).toBe(true);
  }
  expect(new Set(ids).size).toBeGreaterThan(100); // 200 draws from 65,536 values
});

test('an atomic write leaves the file and no temp file', () => {
  const dir = join(root, 'atomic');
  const file = join(dir, 'note.md');
  writeFileAtomic(file, 'one');
  writeFileAtomic(file, 'two');
  expect(readFileSync(file, 'utf8')).toBe('two');
  expect(readdirSync(dir)).toEqual(['note.md']);
});

test('a process that only reads builds no date formatter; the first use builds one, once', () => {
  const script = join(root, 'probe.ts');
  writeFileSync(
    script,
    `let built = 0;
const Real = Intl.DateTimeFormat;
(Intl as any).DateTimeFormat = function (...a: any[]) { built++; return new (Real as any)(...a); };
const util = await import(${JSON.stringify(join(import.meta.dir, '..', 'src', 'util.ts'))});
await import(${JSON.stringify(join(import.meta.dir, '..', 'src', 'dispatcher.ts'))});
const afterImport = built;
util.bangkokTime(); util.newId(); util.bangkokTime();
console.log(JSON.stringify({ afterImport, afterUse: built }));
`,
  );
  const p = Bun.spawnSync([process.execPath, script], { stdout: 'pipe', stderr: 'pipe' });
  expect(p.stderr.toString()).toBe('');
  expect(JSON.parse(p.stdout.toString())).toEqual({ afterImport: 0, afterUse: 1 });
});
