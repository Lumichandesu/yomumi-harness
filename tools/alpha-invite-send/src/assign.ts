import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { assertSafeWriteTarget, failClosed } from "./paths";
import type { ManifestRow } from "./manifest";
import type { CodeEntry } from "./codes";

export type Assignment = {
  id: string;
  email: string;
  code: string;
};

export function assignCodes(
  rows: ManifestRow[],
  unused: string[],
  entries: CodeEntry[] = [],
): Assignment[] {
  const labeled = entries.filter((e) => e.id);
  if (labeled.length) {
    const byId = new Map<string, CodeEntry>();
    for (const e of labeled) {
      const key = e.id!.trim();
      if (byId.has(key)) throw failClosed(`duplicate code label ${key}`);
      byId.set(key, e);
    }
    const out: Assignment[] = [];
    for (const r of rows) {
      const e = byId.get(r.id) ?? byId.get(r.id.toUpperCase()) ?? byId.get(r.id.toLowerCase());
      if (!e) throw failClosed(`no code entry for recipient ${r.id}`);
      if (e.status !== "unused") throw failClosed(`code for ${r.id} is not available`);
      if (!e.value) throw failClosed(`missing code for ${r.id}`);
      out.push({ id: r.id, email: r.address, code: e.value });
    }
    const codes = out.map((a) => a.code);
    if (new Set(codes).size !== codes.length) throw failClosed("duplicate codes");
    return out;
  }

  const unique = new Set(unused);
  if (unique.size !== unused.length) throw failClosed("duplicate codes");
  if (unused.length < rows.length) {
    throw failClosed(
      `not enough unused codes: need ${rows.length}, have ${unused.length}`,
    );
  }
  return rows.map((r, i) => ({
    id: r.id,
    email: r.address,
    code: unused[i]!,
  }));
}

export function alreadyAssignedIds(assignments: Assignment[]): Set<string> {
  return new Set(assignments.map((a) => a.id));
}

export async function loadAssignmentFile(path: string): Promise<Assignment[]> {
  const f = Bun.file(path);
  if (!(await f.exists())) return [];
  const raw = JSON.parse(await f.text());
  if (!Array.isArray(raw)) throw failClosed("assignment file is not a list");
  const out: Assignment[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") throw failClosed("assignment file has a bad row");
    const id = String((row as Assignment).id ?? "").trim();
    const email = String((row as Assignment).email ?? "").trim();
    const code = String((row as Assignment).code ?? "").trim();
    if (!id || !email || !code) throw failClosed("assignment file row missing id, email, or code");
    out.push({ id, email, code });
  }
  return out;
}

export function mergeAssignments(previous: Assignment[], next: Assignment[]): Assignment[] {
  const byId = new Map<string, Assignment>();
  for (const a of previous) byId.set(a.id, a);
  for (const a of next) {
    const prev = byId.get(a.id);
    if (prev) continue;
    byId.set(a.id, a);
  }
  return [...byId.values()];
}

export function assertCodeSupply(
  rows: ManifestRow[],
  unused: string[],
  entries: CodeEntry[],
  already: Set<string>,
): void {
  const needRows = rows.filter((r) => !already.has(r.id));
  const assigned = rows.length - needRows.length;
  if (entries.some((e) => e.id)) {
    const byId = new Map<string, CodeEntry>();
    for (const e of entries) {
      if (!e.id) continue;
      byId.set(e.id, e);
      byId.set(e.id.toUpperCase(), e);
      byId.set(e.id.toLowerCase(), e);
    }
    let have = 0;
    for (const r of needRows) {
      const e = byId.get(r.id) ?? byId.get(r.id.toUpperCase()) ?? byId.get(r.id.toLowerCase());
      if (e && e.status === "unused" && e.value) have++;
    }
    if (have < needRows.length) {
      throw failClosed(
        `not enough unused codes: need ${needRows.length}, have ${have}, already assigned ${assigned}`,
      );
    }
    return;
  }
  if (unused.length < needRows.length) {
    throw failClosed(
      `not enough unused codes: need ${needRows.length}, have ${unused.length}, already assigned ${assigned}`,
    );
  }
}

export async function writeAssignmentFile(
  path: string,
  codesFile: string,
  assignments: Assignment[],
): Promise<void> {
  assertSafeWriteTarget(path, codesFile);
  await mkdir(dirname(path), { recursive: true });
  const body = JSON.stringify(
    assignments.map((a) => ({ id: a.id, email: a.email, code: a.code })),
    null,
    2,
  );
  const tmp = `${path}.${process.pid}.tmp`;
  await Bun.write(tmp, body);
  const { rename } = await import("node:fs/promises");
  await rename(tmp, path);
}
