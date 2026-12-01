import { describe, expect, test } from 'bun:test';
import { loadConfig } from '../src/config';
import { classify, isLoopbackUrl, LOCAL_SECURITY_MODELS, route } from '../src/routing';
import type { AgentStatus } from '../src/registry';

const allOpen = (['claude', 'codex', 'antigravity', 'cursor', 'hermes'] as const).map((id) => ({ id, installed: true, running: true })) as unknown as AgentStatus[];

describe('security work never routes to a cloud agent', () => {
  const cfg = loadConfig();
  test('security prompts are flagged even when the planner says light', () => {
    for (const p of ['Fix the gitleaks findings', 'Add HKDF cron signature check', 'Harden session MFA', 'Triage leaked secrets']) {
      expect(classify(p, 'write-in-worktree', { weight: 'light' }).security).toBe(true);
    }
    expect(classify('Fix a typo in the README', 'write-in-worktree').security).toBeUndefined();
  });
  test('auto and explicit targets both yield no cloud agent for security', () => {
    for (const to of ['auto', 'claude-opus', 'codex']) {
      const r = route({ to, kind: 'hard', mode: 'write-in-worktree', security: true }, allOpen, cfg);
      expect(r.chosen).toBeNull();
      expect(r.fallbacks).toEqual([]);
      expect(r.reason).toContain('local-only');
      expect(r.skipped.length).toBeGreaterThan(0);
    }
  });
  test('non-security work still routes normally', () => {
    expect(route({ to: 'auto', kind: 'easy', mode: 'write-in-worktree' }, allOpen, cfg).chosen).not.toBeNull();
  });
  test('local security models: Inkling primary, gemma fallback, loopback only', () => {
    expect(LOCAL_SECURITY_MODELS.map((m) => m.id)).toEqual(['inkling-2-mini', 'gemma-4-12b-it']);
    for (const m of LOCAL_SECURITY_MODELS) expect(isLoopbackUrl(m.url)).toBe(true);
  });
});
