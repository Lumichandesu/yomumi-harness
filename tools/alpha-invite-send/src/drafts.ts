import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { failClosed } from "./paths";

export type DraftPointer = { file: string; heading: string; scopeLang?: string };

export function parseDraftPointer(raw: string): DraftPointer {
  const m = raw.match(/`([^`]+)`\s*->\s*heading\s*`([^`]+)`(?:\s*\+\s*scope line \(([^)]+)\))?(?:\s+from\s+`([^`]+)`)?/i);
  if (!m) throw failClosed("unrecognized draft pointer format");
  const scopeLang = m[3]?.trim();
  return { file: m[1]!.trim(), heading: m[2]!.trim(), scopeLang: scopeLang || undefined };
}

export function draftPathCandidates(pointerFile: string, packageDir: string): string[] {
  const norm = pointerFile.replace(/\\/g, "/");
  const base = basename(pointerFile);
  const out: string[] = [];
  const add = (p: string) => { if (!out.includes(p)) out.push(p); };
  if (/(^|\/)manifest\//i.test(norm)) add(join(packageDir, "manifest", base));
  if (/(^|\/)src\//i.test(norm)) add(join(packageDir, "src", base));
  add(join(packageDir, "manifest", base));
  add(join(packageDir, "src", base));
  add(join(packageDir, base));
  return out;
}

export function resolveDraftPath(pointerFile: string, packageDir: string, exists: (p: string) => boolean = existsSync): string {
  const candidates = draftPathCandidates(pointerFile, packageDir);
  for (const p of candidates) if (exists(p)) return p;
  throw failClosed(`draft file not found: ${basename(pointerFile)}`);
}

function headingLevel(line: string): number | null {
  const m = line.match(/^(#{1,6})\s+\S/);
  return m ? m[1]!.length : null;
}

export function extractSection(markdown: string, heading: string): string {
  const want = heading.trim();
  const lines = markdown.split(/\r?\n/);
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const lv = headingLevel(line);
    if (lv == null) continue;
    const text = line.replace(/^#{1,6}\s+/, "").trim();
    const full = line.trim();
    if (full === want || `## ${text}` === want || text === want.replace(/^#{1,6}\s+/, "")) {
      start = i + 1;
      level = lv;
      break;
    }
  }
  if (start < 0) throw failClosed(`draft heading not found: ${want}`);
  const body: string[] = [];
  for (let i = start; i < lines.length; i++) {
    const lv = headingLevel(lines[i]!);
    if (lv != null && lv <= level) break;
    body.push(lines[i]!);
  }
  return body.join("\n");
}

export function sectionToBody(section: string): string {
  const fences = [...section.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
  const parts = fences.length ? fences : [section];
  return parts
    .map((p) =>
      p
        .replace(/^\s*(?:Subject|หัวเรื่อง|件名)\s*:\s*.*\n+/i, "")
        .trimEnd()
        .trimStart(),
    )
    .filter(Boolean)
    .join("\n\n")
    .trim();
}

export function parseScopeLines(markdown: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of markdown.split(/\r?\n/)) {
    const m = line.match(/^\s*-\s*([A-Z]{2}(?:-[A-Z0-9]+)?)\s*:\s*(.+)$/);
    if (!m) continue;
    map.set(m[1]!.toUpperCase(), m[2]!.trim());
  }
  return map;
}

const EN_SCOPE_START = "Payments and coin top-ups are not available during the Alpha";

export function applyScopeLine(body: string, lang: string, lines: Map<string, string>): string {
  const key = lang.trim().toUpperCase();
  const line = lines.get(key);
  if (!line) throw failClosed(`scope line not found for language ${key}`);
  if (body.includes(line)) return body;
  const idx = body.indexOf(EN_SCOPE_START);
  if (idx < 0) throw failClosed("EN scope paragraph not found for scope line append");
  const paraEnd = body.indexOf("\n\n", idx);
  const end = paraEnd >= 0 ? paraEnd : body.length;
  return body.slice(0, end) + "\n\n" + line + body.slice(end);
}

const BRACKET_PLACEHOLDER = /\[[^\[\]\r\n]+\]/;

/** Fail closed on leftover [bracketed] placeholders (including [Companies only]) in the template, before code/name substitution. */
export function assertNoBracketPlaceholders(template: string): void {
  const m = template.match(BRACKET_PLACEHOLDER);
  if (!m) return;
  const token = m[0]!;
  const shown = token.length <= 60 ? token : `[bracketed placeholder len=${token.length}]`;
  throw failClosed(`leftover bracketed placeholder ${shown}`);
}

export function renderText(template: string, name: string, code: string): string {
  assertNoBracketPlaceholders(template);
  const out = template.replaceAll("{{NAME}}", () => name).replaceAll("{{INVITE_CODE}}", () => code);

  const leftover = out.match(/\{\{[^}]+\}\}/);
  if (leftover) throw failClosed(`leftover placeholder ${leftover[0]}`);
  return out;
}

export function toHtml(text: string): string {
  const esc = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<pre style="font-family:sans-serif;white-space:pre-wrap">${esc}</pre>`;
}
