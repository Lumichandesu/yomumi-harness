import { failClosed } from "./paths";

/** Lowercase; for gmail.com / googlemail.com, strip dots and +tags. */
export function normalizeEmail(address: string): string {
  const s = address.trim().toLowerCase();
  const at = s.lastIndexOf("@");
  if (at < 0) return s;
  let local = s.slice(0, at);
  let domain = s.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") {
    const plus = local.indexOf("+");
    if (plus >= 0) local = local.slice(0, plus);
    local = local.replace(/\./g, "");
  }
  return `${local}@${domain}`;
}

/** First token W1 / W2 / … from a wave cell or --wave value; also accepts a bare number. */
export function waveToken(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const m = t.match(/^(W\d+)\b/i);
  if (m) return m[1]!.toUpperCase();
  if (/^\d+$/.test(t)) return `W${t}`;
  return null;
}

/** Exact wave-cell match, or short form W1 / W2 / 1 / 2. */
export function matchesWave(rowWave: string, filter: string): boolean {
  const f = filter.trim();
  const r = rowWave.trim();
  if (!f) return false;
  if (r === f) return true;
  const ft = waveToken(f);
  const rt = waveToken(r);
  if (ft && rt) return ft === rt;
  return false;
}

export function requireWaveFilter(allWaves: string[], filter: string): void {
  const f = filter.trim();
  if (!f) throw failClosed("empty --wave");
  if (!allWaves.some((w) => matchesWave(w, f))) throw failClosed(`unknown wave ${f}`);
}
