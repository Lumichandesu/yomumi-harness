// The key=value pattern used to rescan the rest of a run of name characters from every position in it. One
// long unbroken run in an agent's output (hex, base64url, a row of dots) then held the dispatcher for seconds
// at the end of that run. The pattern now refuses to start in the middle of a run. What it redacts is the same.
import { expect, test } from 'bun:test';
import { redactSecrets } from '../src/redact';

// The pattern as it was before the change, kept only to compare against.
const BEFORE =
  /((?:["']?)[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|auth[_-]?key|credential|session[_-]?key|database_url|connection[_-]?string)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)(?![0-9]+(?:["',;}\s]|$))([^\s"',;}{]{6,})(["']?)/gi;
const before = (s: string) => s.replace(BEFORE, (_m, lead, q1, _value, q2) => `${lead}${q1}[REDACTED]${q2}`);

test('redacts exactly what the previous pattern redacted, on 40,000 generated strings', () => {
  // Pieces that reach every part of the pattern: key names, name characters, quotes, separators, values that
  // are only digits, and letters outside ASCII. None of them can form a match for another redaction pattern.
  const atoms = ['token', 'password', 'api_key', 'API-KEY', 'Secret', 'pwd', 'a', 'Z', '9', '0', '12345678', '_', '.', '-', '"', "'", ':', '=', ' ', '\n', '\t', ',', ';', '{', '}', 'x1y2z3w4', 'ก', '€', 'connection_string', 'credential', 'sessionkey', 'k', 'é', 'İ', 'ſ', 'K'];
  let seed = 0x9e3779b9;
  const next = () => {
    seed ^= seed << 13;
    seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed;
  };
  let changed = 0;
  for (let i = 0; i < 40000; i++) {
    let s = '';
    const pieces = 1 + (next() % 14);
    for (let k = 0; k < pieces; k++) s += atoms[next() % atoms.length];
    const want = before(s);
    if (want !== s) changed++;
    if (redactSecrets(s) !== want) throw new Error(`differs on ${JSON.stringify(s)}`);
  }
  expect(changed).toBeGreaterThan(1000); // the strings do exercise the pattern
});

test('a match that follows another one directly is still found', () => {
  expect(redactSecrets('token="abcdef"password=hunter22')).toBe('token="[REDACTED]"password=[REDACTED]');
  expect(redactSecrets('a_token=abc_secret=xyz123456 next')).toBe('a_token=[REDACTED] next');
  expect(redactSecrets('x.api_key: "EXAMPLEEXAMPLE1234", retries: 3')).toBe('x.api_key: "[REDACTED]", retries: 3');
});

test('a 64 KB unbroken run no longer stalls redaction, and a secret after it is still redacted', () => {
  const hex = Array.from({ length: 64 * 1024 }, (_, i) => '0123456789abcdef'[(i * 31 + (i >> 5)) % 16]).join('');
  const names = 'token_secret.password-'.repeat(3000); // 66,000 name characters with key names inside
  const started = performance.now();
  expect(redactSecrets(`${hex}\napi_key = "EXAMPLEEXAMPLE1234"\n`)).toBe(`${hex}\napi_key = "[REDACTED]"\n`);
  expect(redactSecrets(`${names} = "EXAMPLEEXAMPLE1234"`)).toBe(`${names} = "[REDACTED]"`);
  expect(redactSecrets('.'.repeat(64 * 1024))).toBe('.'.repeat(64 * 1024));
  // Each of the three took 3 to 10 seconds before. The bound is loose on purpose.
  expect(performance.now() - started).toBeLessThan(1000);
});
