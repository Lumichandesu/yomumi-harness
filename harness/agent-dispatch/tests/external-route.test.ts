import { describe, expect, test } from 'bun:test';
import { decideExternalRoute } from '../src/external-route';

// Dummy prompts only. Nothing is sent anywhere: decideExternalRoute is a pure local decision.
const ENV = { DEEPSEEK_HARNESS_ENABLED: 'true', DEEPSEEK_HARNESS_URL: 'http://127.0.0.1:65000/dummy' };
const ok = (prompt: string, kind = 'summary') => decideExternalRoute({ prompt, kind, sensitivity: 'non-sensitive' }, ENV);

describe('DeepSeek Harness route: default deny', () => {
  test('untagged or wrongly tagged tasks never go external', () => {
    for (const sensitivity of [undefined, '', 'sensitive', 'Non-Sensitive', 'public']) {
      expect(decideExternalRoute({ prompt: 'Summarize the history of tea', kind: 'summary', sensitivity }, ENV).allowed).toBe(false);
    }
  });
  test('flag is OFF by default: URL alone does not enable the route', () => {
    for (const flag of [undefined, '', 'false', '1', 'TRUE']) {
      expect(decideExternalRoute({ prompt: 'Summarize the history of tea', kind: 'summary', sensitivity: 'non-sensitive' }, { DEEPSEEK_HARNESS_URL: 'http://127.0.0.1:65000/dummy', DEEPSEEK_HARNESS_ENABLED: flag }).allowed).toBe(false);
    }
  });
  test('no code route exists: code/review/hard kinds stay local even with the flag on', () => {
    for (const kind of ['code', 'codegen', 'review', 'hard', 'short']) {
      expect(decideExternalRoute({ prompt: 'Write a haiku about rain', kind, sensitivity: 'non-sensitive' }, ENV).target).toBe('local');
    }
  });
  test('route disabled when the URL is not configured', () => {
    expect(decideExternalRoute({ prompt: 'Summarize the history of tea', kind: 'summary', sensitivity: 'non-sensitive' }, { DEEPSEEK_HARNESS_ENABLED: 'true' }).allowed).toBe(false);
  });
  test('only draft/summary/research kinds qualify', () => {
    for (const kind of ['code', 'hard', 'review', 'security', 'easy', undefined]) {
      expect(decideExternalRoute({ prompt: 'Summarize the history of tea', kind, sensitivity: 'non-sensitive' }, ENV).allowed).toBe(false);
    }
  });
  test('attachments are always denied', () => {
    expect(decideExternalRoute({ prompt: 'Summarize this', kind: 'summary', sensitivity: 'non-sensitive', attachments: ['notes.md'] }, ENV).allowed).toBe(false);
  });
  test('plain public drafting is allowed only with the explicit tag', () => {
    expect(ok('Draft a friendly paragraph about autumn festivals in Kyoto', 'draft').allowed).toBe(true);
    expect(ok('Research the public history of the Gregorian calendar', 'research').target).toBe('deepseek-harness');
  });
});

describe('security, code, secret and Yomumi tasks never hit DeepSeek, even when tagged non-sensitive', () => {
  const tricky = [
    'Summarize how our session MFA works',
    'Write a short note about the gitleaks findings',
    'Draft a blog post about rotating API keys',
    'Summarize this: const key = process.env.EDGE_PROXY_SECRET;',
    'Explain this snippet: function add(a, b) { return a + b; }',
    'Summarize the arrow fn x => x * 2 for beginners',
    'Research best practices, see apps/api/src/index.ts',
    'Summarize the diff --git a/foo b/foo',
    'Draft release notes for the pull request we merged',
    'Summarize the codebase layout',
    'Proofread: ```print("hi")```',
    'Summarize D:\\Projects\\Knowledge\\notes',
    'Draft an intro for Yomumi readers',
    'Summarize the yomumi-platform README',
    'Translate this: password: hunter2',
    'Summarize postgres://user:pw@host/db outage',
    'Summarize this token sk-abcdefghijklmnopqrstuvwxyz',
    'Draft an email to someone@example.com',
    'Summarize the .env layout',
    'Research the CVE-2024-3094 exploit chain',
    'Summarize the attached config.yaml',
  ];
  for (const prompt of tricky) {
    test(`denied: ${prompt.slice(0, 50)}`, () => {
      for (const kind of ['draft', 'summary', 'research']) {
        const d = ok(prompt, kind);
        expect(d.allowed).toBe(false);
        expect(d.target).toBe('local');
      }
    });
  }
});
