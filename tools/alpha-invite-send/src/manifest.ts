import { failClosed } from "./paths";
import { matchesWave, normalizeEmail, requireWaveFilter } from "./email";

export type ManifestRow = {
  id: string;
  name: string;
  group: string;
  language: string;
  channel: string;
  address: string;
  attachments: string[];
  subject: string;
  draft: string;
  send_state: string;
  wave: string;
};

export function isSendable(row: { channel: string; send_state: string }): boolean {
  return row.channel.trim() === "email" && row.send_state.trim() === "CHECK then send";
}

export function parseAttachmentList(raw: string): string[] {
  return raw
    .split(/\s*\+\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** RFC-style CSV with quotes; no comment lines. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows = splitCsvRows(text);
  if (rows.length < 2) throw failClosed("manifest is empty");
  const header = rows[0]!.map((h) => h.trim());
  if (new Set(header).size !== header.length) throw failClosed("manifest has duplicate columns");
  const out: Record<string, string>[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cols = rows[i]!;
    if (cols.length === 1 && cols[0] === "") continue;
    if (cols.length !== header.length) {
      throw failClosed(`manifest row ${i + 1} has ${cols.length} columns, expected ${header.length}`);
    }
    const rec: Record<string, string> = {};
    for (let j = 0; j < header.length; j++) rec[header[j]!] = cols[j] ?? "";
    out.push(rec);
  }
  return out;
}

function splitCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
      continue;
    }
    if (c === '"') {
      q = true;
      continue;
    }
    if (c === ",") {
      row.push(cell);
      cell = "";
      continue;
    }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
      continue;
    }
    cell += c;
  }
  if (q) throw failClosed("manifest has an unclosed quote");
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function loadManifest(csvText: string): ManifestRow[] {
  const records = parseCsv(csvText);
  if (!records.length) throw failClosed("manifest is empty");
  const required = ["id", "name", "channel", "address", "attachments", "subject", "draft", "send_state"];
  const missing = required.filter((c) => !(c in (records[0] ?? {})));
  if (missing.length) throw failClosed(`manifest missing columns: ${missing.join(", ")}`);

  return records.map((r) => ({
    id: (r.id ?? "").trim(),
    name: (r.name ?? "").trim(),
    group: (r.group ?? "").trim(),
    language: (r.language ?? "").trim(),
    channel: (r.channel ?? "").trim(),
    address: (r.address ?? "").trim(),
    attachments: parseAttachmentList(r.attachments ?? ""),
    subject: (r.subject ?? "").trim(),
    draft: (r.draft ?? "").trim(),
    send_state: (r.send_state ?? "").trim(),
    wave: (r.wave ?? "").trim(),
  }));
}

export function sendableRows(all: ManifestRow[], opts?: { wave?: string }): ManifestRow[] {
  if (opts?.wave != null) requireWaveFilter(all.map((r) => r.wave), opts.wave);
  let rows = all.filter(isSendable);
  if (opts?.wave != null) rows = rows.filter((r) => matchesWave(r.wave, opts.wave!));
  if (rows.length === 0) {
    throw failClosed(
      opts?.wave
        ? `empty wave ${opts.wave.trim()}`
        : "no sendable email rows (channel=email and send_state='CHECK then send')",
    );
  }
  const ids = new Set<string>();
  const addrs = new Set<string>();
  let dupAddrs = 0;
  for (const r of rows) {
    if (!r.id) throw failClosed("sendable row missing id");
    if (!r.name) throw failClosed(`sendable row ${r.id} missing name`);
    if (!r.address) throw failClosed(`sendable row ${r.id} missing address`);
    if (!r.subject) throw failClosed(`sendable row ${r.id} missing subject`);
    if (!r.draft) throw failClosed(`sendable row ${r.id} missing draft pointer`);
    if (!r.attachments.length) throw failClosed(`sendable row ${r.id} missing attachments`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.address)) {
      throw failClosed(`sendable row ${r.id} has an invalid address`);
    }
    const idKey = r.id.toLowerCase();
    const addrKey = normalizeEmail(r.address);
    if (ids.has(idKey)) throw failClosed("duplicate sendable recipient id");
    if (addrs.has(addrKey)) dupAddrs++;
    ids.add(idKey);
    addrs.add(addrKey);
  }
  if (dupAddrs) throw failClosed(`duplicate sendable recipients: ${dupAddrs}`);
  return rows;
}
