/**
 * DeepSeek Harness route (owner request 2026-12-01): NON-sensitive work only, e.g. drafting, summaries or
 * research on non-Yomumi or public material. DEFAULT DENY. A task goes there only when ALL of these hold:
 *   1. the caller explicitly tagged it `sensitivity: 'non-sensitive'` (no tag = deny);
 *   2. the kind is draft / summary / research (never code, review or security);
 *   3. the text passes the local screen below (no code, no Yomumi/vault/repo content, no secrets, no security topic);
 *   4. DEEPSEEK_HARNESS_ENABLED=true AND DEEPSEEK_HARNESS_URL is set (flag OFF by default).
 * Verified 2026-12-01: the app is CLOUD (profile provider `deepseek-account`, model `deepseek-flash`,
 * api.deepseek.com, live outbound 443). So there is NO code route at all (Engineering Lead decision); code,
 * review and security kinds are always local.
 * Everything else stays on local Inkling 2 Mini, then gemma-4-12b-it (see LOCAL_SECURITY_MODELS in routing.ts).
 * The screen is a guard rail, not a guarantee: callers must still never tag Yomumi material as non-sensitive.
 */
export type ExternalKind = 'draft' | 'summary' | 'research';
export interface ExternalRouteInput {
  prompt: string;
  kind?: string;
  sensitivity?: string;
  attachments?: string[]; // file paths the task would send along
}
export interface ExternalRouteDecision {
  allowed: boolean;
  target: 'deepseek-harness' | 'local';
  reason: string;
}

const ALLOWED_KINDS: readonly string[] = ['draft', 'summary', 'research'];

const SCREEN: [RegExp, string][] = [
  [/\b(yomumi|yomumi\.moe|lumichan|megumi|nightlab|agent-comms|obsidian|knowledge\/|\.obsidian)\b/i, 'Yomumi / vault reference'],
  [/[a-z]:\\projects\b|\/workspace\/yomumi|yomumi-(platform|harness|api|web)|apps\/(api|web)\//i, 'Yomumi repo or vault path'],
  [/\b(security|secrets?|credentials?|passwords?|tokens?|api[_ -]?keys?|private key|gitleaks|csp|hmac|hkdf|auth(entication|orization)?|sessions?|mfa|totp|passkeys?|vulnerab\w*|exploits?|cve-\d+|leak(ed|s)?|rotate|rotation)\b/i, 'security or secret topic'],
  [/(sk-[A-Za-z0-9_-]{16,}|[sr]k_(live|test)_[A-Za-z0-9]{8,}|whsec_|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|glpat-|xox[a-z]-|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\.|postgres(ql)?:\/\/|[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@)/, 'secret-shaped text'],
  [/\.env\b|\benv\.[A-Z_]{3,}|process\.env|DATABASE_URL|EDGE_PROXY_SECRET/i, 'environment or secret variable'],
  [/```|\b(function|const|let|var|import|export|class|interface|def|return|async|await)\b[\s\S]{0,40}[({=;]|=>|\b(diff --git|@@ -\d)|\.(ts|tsx|js|mjs|py|rs|go|java|sql|astro|json|toml|ya?ml|ps1|sh)\b|\b(code|codebase|repo(sitory)?|source file|pull request|commit|refactor|implement|patch|stack trace)\b/i, 'code or repository content'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'e-mail address (possible personal data)'],
];

export function screenExternalText(text: string): string | null {
  for (const [re, why] of SCREEN) if (re.test(text)) return why;
  return null;
}

export function deepseekHarnessUrl(env: Record<string, string | undefined> = process.env): string | null {
  const v = (env.DEEPSEEK_HARNESS_URL || '').trim();
  return v ? v : null;
}

export function decideExternalRoute(input: ExternalRouteInput, env: Record<string, string | undefined> = process.env): ExternalRouteDecision {
  const deny = (reason: string): ExternalRouteDecision => ({ allowed: false, target: 'local', reason: `local (Inkling, then gemma): ${reason}` });
  if (input.sensitivity !== 'non-sensitive') return deny('not explicitly tagged non-sensitive (default deny)');
  if (!input.kind || !ALLOWED_KINDS.includes(input.kind)) return deny(`kind "${input.kind ?? ''}" is not draft/summary/research`);
  if (input.attachments?.length) return deny('file attachments are never sent to the external route');
  const hit = screenExternalText(input.prompt);
  if (hit) return deny(`screen matched: ${hit}`);
  if ((env.DEEPSEEK_HARNESS_ENABLED || '').trim() !== 'true') return deny('DEEPSEEK_HARNESS_ENABLED is off (default)');
  if (!deepseekHarnessUrl(env)) return deny('DEEPSEEK_HARNESS_URL not configured (route disabled)');
  return { allowed: true, target: 'deepseek-harness', reason: 'explicitly tagged non-sensitive public drafting; screen passed' };
}
