import { expect, test } from 'bun:test';
import { runProcess } from '../src/runner';

const run = (script: string, maxOutputBytes?: number) =>
  runProcess({ command: process.execPath, args: ['-e', script], cwd: import.meta.dir, timeoutMs: 20000, maxOutputBytes });

test('a multi-byte character split across two pipe reads is decoded intact', async () => {
  // Thai, Japanese and a symbol: every character is 3 bytes in UTF-8. Each write ends inside a character.
  const text = 'สวัสดี 日本語 ✓';
  const script = `
    const b = Buffer.from(${JSON.stringify(text)}, 'utf8');
    for (const [stream, cut] of [[process.stdout, 4], [process.stderr, 7]]) {
      stream.write(b.subarray(0, cut));
      await Bun.sleep(120);
      stream.write(b.subarray(cut));
    }`;
  const r = await run(script);
  expect(r.exitCode).toBe(0);
  expect(r.stdout).toBe(text);
  expect(r.stderr).toBe(text);
  expect(r.truncated).toBe(false);
});

test('the output cap counts bytes, keeps the start and leaves no hole', async () => {
  // 'ก' is 3 bytes. 40 of them are 120 bytes: over a 100-byte cap although only 40 UTF-16 units long.
  const script = `
    process.stdout.write('A'.repeat(60));
    await Bun.sleep(120);
    process.stdout.write('ก'.repeat(40));
    await Bun.sleep(120);
    process.stdout.write('C'.repeat(10));
    process.stderr.write('small');`;
  const r = await run(script, 100);
  expect(r.exitCode).toBe(0);
  expect(r.truncated).toBe(true);
  // 60 bytes of A, then as many whole 3-byte characters as fit in the remaining 40 bytes; nothing after the cut.
  expect(r.stdout).toBe('A'.repeat(60) + 'ก'.repeat(13));
  expect(Buffer.byteLength(r.stdout, 'utf8')).toBeLessThanOrEqual(100);
  expect(r.stderr).toBe('small');
});
