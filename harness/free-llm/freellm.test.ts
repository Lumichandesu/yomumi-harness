import { describe, expect, test } from 'bun:test';
import { selectProviders } from './freellm';

describe('security text stays on loopback local models', () => {
  test('security topic: only Inkling then gemma, both loopback, no cloud provider', () => {
    const plan = selectProviders('Review this session MFA vulnerability fix');
    expect(plan.refused).toBeUndefined();
    expect(plan.sensitive).not.toBeNull();
    expect(plan.providers.map((p) => p.id)).toEqual(['inkling', 'local']);
    for (const p of plan.providers) expect(['127.0.0.1', 'localhost'].includes(new URL(p.url).hostname)).toBe(true);
  });
  test('security topic with an explicit cloud provider is refused, not sent', () => {
    const plan = selectProviders('Summarize this security audit', 'github');
    expect(plan.providers).toEqual([]);
    expect(plan.refused).toContain('local model');
  });
  test('public easy text may still use free tiers, with local models last', () => {
    const ids = selectProviders('Summarize this public anime release note').providers.map((p) => p.id);
    expect(ids.slice(-2)).toEqual(['inkling', 'local']);
    expect(ids.length).toBeGreaterThan(2);
  });
});
