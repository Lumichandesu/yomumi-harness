import { join, basename } from "node:path";
import { failClosed } from "./paths";

export type DraftPointer = { file: string; heading: string };

export function parseDraftPointer(raw: string): DraftPointer {
  const m = raw.match(/`([^`]+)`\s*->\s*heading\s*`([^`]+)`/i);
  if (!m) throw failClosed("unrecognized draft pointer format");
  return { file: m[1]!.trim(), heading: m[2]!.trim() };
}

/** Resolve a vault/box draft path to package-dir/src/<basename>. */
export function resolveDraftPath(pointerFile: string, packageDir: string): string {
  const base = basename(pointerFile);
  return join(packageDir, "src", base);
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

/** Collect fenced code blocks; if none, use the raw section. Strip leading Subject lines. */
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

export function renderText(template: string, name: string, code: string): string {
  const out = template.replaceAll("{{NAME}}", name).replaceAll("{{INVITE_CODE}}", code);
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
