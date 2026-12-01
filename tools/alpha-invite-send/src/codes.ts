import { failClosed } from "./paths";
import { maskCode } from "./redaction";

export type CodeStatus = "unused" | "used";
export type Layout = "list" | "table" | "codeblock" | "labeled" | "mixed";

export type SectionSummary = {
  heading: string;
  layout: Layout;
  unused: number;
  used: number;
  masked: string[];
};

export type CodeEntry = {
  id?: string;
  status: CodeStatus;
  value: string;
};

export type ParseResult = {
  unused: string[];
  used: string[];
  sections: SectionSummary[];
  total: number;
  entries: CodeEntry[];
};

export interface CodesParser {
  parse(markdown: string): ParseResult;
}

const CODE_TOKEN = /\b[A-Za-z0-9](?:[A-Za-z0-9-]{6,62})[A-Za-z0-9]\b/g;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const URL = /^https?:\/\//i;

function isCodeLike(token: string): boolean {
  if (EMAIL.test(token) || URL.test(token)) return false;
  // ISO timestamps / dates in prose are not codes.
  if (/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/i.test(token)) return false;
  const alnum = token.replace(/[^A-Za-z0-9]/g, "");
  if (alnum.length < 8) return false;
  if (alnum.length >= 16) return true;
  if (/\d/.test(token)) return true;
  if (token.includes("-")) return true;
  return false;
}

function tokensIn(line: string): string[] {
  const found = line.match(CODE_TOKEN) ?? [];
  return found.filter(isCodeLike);
}

type Marker = CodeStatus | "none";

function headingMarker(heading: string): Marker {
  const h = heading.toLowerCase();
  const used = /\bused\b|\bissued\b|\bspent\b|\bassigned\b|\btaken\b|\brevoked\b|\bexpired\b/.test(h);
  const unused = /\bunused\b|\bavailable\b|\bfree\b|\bunissued\b|\bremaining\b|\bactive\b/.test(h);
  if (used && unused) return "none";
  if (used) return "used";
  if (unused) return "unused";
  return "none";
}

function lineMarker(line: string): Marker {
  const l = line.toLowerCase();
  // checkboxes
  if (/\[[xX]\]/.test(line) && !/\[[ ]\]/.test(line)) {
    if (/\bunused\b|\bavailable\b/.test(l)) return "unused";
    return "used";
  }
  if (/\[[ ]\]/.test(line)) return "unused";
  const unused = /\bunused\b|\bavailable\b|\bfree\b|\bunissued\b|\bremaining\b|\bactive\b/.test(l);
  const used = /\bused\b|\bissued\b|\bspent\b|\bassigned\b|\btaken\b|\brevoked\b|\bexpired\b/.test(l);
  if (used && unused) return "none";
  if (used) return "used";
  if (unused) return "unused";
  return "none";
}

type Item = { value: string; status: Marker; layout: Layout; id?: string };

function parseTable(block: string, sectionMarker: Marker): Item[] {
  const lines = block.split(/\r?\n/).filter((l) => l.trim().startsWith("|"));
  if (lines.length < 2) return [];
  const header = splitRow(lines[0]!);
  const sep = lines[1]!;
  if (!/^\s*\|?[\s:|-]+\|/.test(sep)) return [];
  const codeIdx = header.findIndex((c) => /code|invite|token/i.test(c));
  const statusIdx = header.findIndex((c) => /status|state|used|unused|marker/i.test(c));
  if (codeIdx < 0) {
    // maybe a single-column list of codes
    const items: Item[] = [];
    for (const line of lines.slice(2)) {
      const cells = splitRow(line);
      if (cells.every((c) => !c.trim())) continue;
      if (isSeparatorRow(cells) || isHeaderRepeat(cells, header)) continue;
      const codes = cells.flatMap(tokensIn);
      if (codes.length > 1) throw failClosed("ambiguous table row: multiple code-like tokens");
      if (codes.length === 1) {
        const status = mergeMarker(sectionMarker, lineMarker(line));
        items.push({ value: codes[0]!, status, layout: "table" });
      } else if (cells.some((c) => c.trim())) {
        // non-empty row with no code in a table that has no code column
        if (tokensIn(line).length) throw failClosed("ambiguous table row");
      }
    }
    return items;
  }
  const labelIdx = header.findIndex((c) => /^(label|id|name)$/i.test(c));
  const items: Item[] = [];
  for (const line of lines.slice(2)) {
    const cells = splitRow(line);
    if (cells.every((c) => !c.trim())) continue;
    if (isSeparatorRow(cells) || isHeaderRepeat(cells, header)) continue;
    let raw = (cells[codeIdx] ?? "").trim().replace(/^`+|`+$/g, "");
    let status = sectionMarker;
    if (statusIdx >= 0) status = mergeMarker(status, lineMarker(cells[statusIdx] ?? ""));
    status = mergeMarker(status, lineMarker(line));
    const label = labelIdx >= 0 ? (cells[labelIdx] ?? "").trim() : "";
    const id = label ? label.split(/\s+/)[0] : undefined;
    if (!raw) {
      if (status === "unused") throw failClosed("empty code on an available row");
      continue;
    }
    if (/\s/.test(raw)) throw failClosed("ambiguous table code cell: whitespace");
    if (/^https?:\/\//i.test(raw)) throw failClosed("code cell looks like a URL");
    if (raw.length < 8 || raw.length > 256) throw failClosed("code cell has an unexpected length");
    items.push({ value: raw, status, layout: "table", id });
  }
  return items;
}

function splitRow(line: string): string[] {
  const t = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return t.split("|").map((c) => c.trim());
}

const VAULT_HEADER = ["label", "group", "code", "status", "expires"];

function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

function isVaultHeaderRow(cells: string[]): boolean {
  if (cells.length !== VAULT_HEADER.length) return false;
  return VAULT_HEADER.every((h, i) => (cells[i] ?? "").toLowerCase() === h);
}

function isHeaderRepeat(cells: string[], header: string[]): boolean {
  if (isVaultHeaderRow(cells)) return true;
  if (cells.length !== header.length) return false;
  return cells.every((c, i) => c.toLowerCase() === (header[i] ?? "").toLowerCase());
}

function resolveDuplicateLabels<T extends { id?: string; status: string }>(items: T[]): T[] {
  const noId: T[] = [];
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = item.id?.trim();
    if (!id) {
      noId.push(item);
      continue;
    }
    const key = id.toLowerCase();
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const out = [...noId];
  for (const group of groups.values()) {
    const active = group.filter((i) => i.status === "unused");
    if (active.length > 1) {
      throw failClosed(`duplicate active label ${group[0]!.id}`);
    }
    if (active.length === 1) {
      out.push(active[0]!);
      continue;
    }
    const used = group.filter((i) => i.status === "used");
    if (used.length) out.push(used[0]!);
  }
  return out;
}

function mergeMarker(a: Marker, b: Marker): Marker {
  if (a === "none") return b;
  if (b === "none") return a;
  if (a !== b) throw failClosed("ambiguous used/unused markers on the same item");
  return a;
}

function parseList(block: string, sectionMarker: Marker): Item[] {
  const items: Item[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (!/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) continue;
    const codes = tokensIn(line);
    if (codes.length > 1) throw failClosed("ambiguous list item: multiple code-like tokens");
    if (codes.length === 0) {
      // prose bullet; fail only if it looks like a failed code line
      if (/`[^`]+`/.test(line)) throw failClosed("ambiguous list item: fenced token is not a code");
      continue;
    }
    const status = mergeMarker(sectionMarker, lineMarker(line));
    items.push({ value: codes[0]!, status, layout: "list" });
  }
  return items;
}

function parseCodeBlocks(block: string, sectionMarker: Marker): Item[] {
  const items: Item[] = [];
  const re = /```[^\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const body = m[1] ?? "";
    for (const line of body.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      const codes = tokensIn(t);
      if (codes.length > 1) throw failClosed("ambiguous code-block line: multiple code-like tokens");
      if (codes.length === 0) {
        if (t.startsWith("#") || t.startsWith("//") || /^status\s*[:=]/i.test(t)) continue;
        throw failClosed("ambiguous code-block line: not a single code");
      }
      if (t !== codes[0] && !lineMarker(t)) {
        // allow "CODE unused" / "CODE  used"
        const rest = t.replace(codes[0]!, "").trim();
        if (rest && lineMarker(t) === "none") {
          throw failClosed("ambiguous code-block line: extra text");
        }
      }
      const status = mergeMarker(sectionMarker, lineMarker(t));
      items.push({ value: codes[0]!, status, layout: "codeblock" });
    }
  }
  return items;
}

function parseLabeled(block: string, sectionMarker: Marker): Item[] {
  const items: Item[] = [];
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/(?:invite\s*code|code)\s*[:=]\s*(.+)$/i);
    if (!m) continue;
    const codes = tokensIn(m[1] ?? "");
    if (codes.length !== 1) throw failClosed("ambiguous labeled line: expected one code");
    const status = mergeMarker(sectionMarker, lineMarker(line));
    items.push({ value: codes[0]!, status, layout: "labeled" });
  }
  return items;
}

function stripCodeBlocks(block: string): string {
  return block.replace(/```[\s\S]*?```/g, "");
}

function splitSections(markdown: string): { heading: string; body: string }[] {
  const lines = markdown.split(/\r?\n/);
  const sections: { heading: string; body: string }[] = [];
  let heading = "(preamble)";
  let buf: string[] = [];
  const flush = () => {
    sections.push({ heading, body: buf.join("\n") });
    buf = [];
  };
  for (const line of lines) {
    if (/^#{1,6}\s+/.test(line)) {
      flush();
      heading = line.replace(/^#{1,6}\s+/, "").trim();
      continue;
    }
    buf.push(line);
  }
  flush();
  return sections;
}

export class MarkdownCodesParser implements CodesParser {
  parse(markdown: string): ParseResult {
    const unused: string[] = [];
    const used: string[] = [];
    const seen = new Map<string, CodeStatus>();
    const sections: SectionSummary[] = [];
    const entries: CodeEntry[] = [];

    for (const sec of splitSections(markdown)) {
      const sectionMarker = headingMarker(sec.heading);
      const tableItems = parseTable(sec.body, sectionMarker);
      const listItems = parseList(stripCodeBlocks(sec.body), sectionMarker);
      const blockItems = parseCodeBlocks(sec.body, sectionMarker);
      const labeledItems = parseLabeled(stripCodeBlocks(sec.body), sectionMarker);

      // Prefer structured extracts; if more than one layout produced items, that's ok if values agree
      const byValue = new Map<string, Item>();
      const layouts = new Set<Layout>();
      for (const item of [...tableItems, ...listItems, ...blockItems, ...labeledItems]) {
        const prev = byValue.get(item.value);
        if (prev) throw failClosed("duplicate code");
        byValue.set(item.value, { ...item });
        layouts.add(item.layout);
      }

      // Loose code-like tokens in prose of a marked section, not already captured: fail closed
      const captured = new Set(byValue.keys());
      const remainder = stripCodeBlocks(sec.body);
      // skip table lines already parsed
      for (const line of remainder.split(/\r?\n/)) {
        if (line.trim().startsWith("|")) continue;
        if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) continue;
        if (/(?:invite\s*code|code)\s*[:=]/i.test(line)) continue;
        const extra = tokensIn(line).filter((t) => !captured.has(t));
        if (extra.length > 0) {
          throw failClosed(
            `ambiguous uncaptured code-like token in section "${sec.heading}"`,
          );
        }
      }

      const masked: string[] = [];
      let u = 0;
      let d = 0;
      for (const item of byValue.values()) {
        if (item.status === "none") {
          throw failClosed(
            `code with no used/unused marker in section "${sec.heading}"`,
          );
        }
        const prev = seen.get(item.value);
        if (prev) throw failClosed("duplicate code");
        seen.set(item.value, item.status);
        if (item.status === "unused") {
          unused.push(item.value);
          u++;
        } else {
          used.push(item.value);
          d++;
        }
        entries.push({ id: item.id, status: item.status, value: item.value });
        masked.push(maskCode(item.value));
      }

      if (byValue.size > 0 || headingMarker(sec.heading) !== "none") {
        let layout: Layout = "mixed";
        if (layouts.size === 1) layout = [...layouts][0]!;
        else if (layouts.size === 0) layout = "list";
        sections.push({
          heading: sec.heading,
          layout,
          unused: u,
          used: d,
          masked,
        });
      }
    }

    const resolved = resolveDuplicateLabels(entries);
    unused.length = 0;
    used.length = 0;
    entries.length = 0;
    for (const e of resolved) {
      entries.push(e);
      if (e.status === "unused") unused.push(e.value);
      else used.push(e.value);
    }

    if (unused.length + used.length === 0) {
      throw failClosed("no codes found in codes file");
    }

    return { unused, used, sections, total: unused.length + used.length, entries };
  }
}

export function formatProbe(result: ParseResult, sourceLabel: string): string {
  const lines: string[] = [];
  lines.push(`source: ${sourceLabel}`);
  lines.push(`total: ${result.total}`);
  lines.push(`unused: ${result.unused.length}`);
  lines.push(`used: ${result.used.length}`);
  lines.push("sections:");
  for (const s of result.sections) {
    lines.push(`  - heading: ${s.heading}`);
    lines.push(`    layout: ${s.layout}`);
    lines.push(`    unused: ${s.unused}  used: ${s.used}`);
    if (s.masked.length) {
      const patterns = [...new Set(s.masked)];
      lines.push(`    masked_patterns: ${patterns.join(", ")}`);
      lines.push(`    masked_codes: ${s.masked.join(", ")}`);
    }
  }
  // belt: ensure no original-looking leftover? cannot know. Mask is applied.
  return lines.join("\n") + "\n";
}

export async function readCodesFile(path: string): Promise<string> {
  const file = Bun.file(path);
  if (!(await file.exists())) {
    throw failClosed("codes file not found");
  }
  return file.text();
}
