import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { assertSafeWriteTarget } from "./paths";

export type IdempotencyRecord = {
  recipientHash: string;
  messageId: string;
  at: string;
};

export async function loadIdempotency(path: string): Promise<Map<string, IdempotencyRecord>> {
  const map = new Map<string, IdempotencyRecord>();
  const file = Bun.file(path);
  if (!(await file.exists())) return map;
  const text = await file.text();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const rec = JSON.parse(line) as IdempotencyRecord;
    if (rec.recipientHash) map.set(rec.recipientHash, rec);
  }
  return map;
}

export async function appendIdempotency(
  path: string,
  codesFile: string,
  existing: Map<string, IdempotencyRecord>,
  rec: IdempotencyRecord,
): Promise<void> {
  assertSafeWriteTarget(path, codesFile);
  existing.set(rec.recipientHash, rec);
  await atomicWriteJsonl(path, [...existing.values()]);
}

export async function atomicWriteJsonl(path: string, records: IdempotencyRecord[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const body = records.map((r) => JSON.stringify(r)).join("\n") + (records.length ? "\n" : "");
  const tmp = `${path}.${process.pid}.tmp`;
  await Bun.write(tmp, body);
  const { rename } = await import("node:fs/promises");
  await rename(tmp, path);
}
