import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { assertSafeWriteTarget, failClosed } from "./paths";
import type { ManifestRow } from "./manifest";

export type Assignment = {
  id: string;
  email: string;
  code: string;
};

export function assignCodes(rows: ManifestRow[], unused: string[]): Assignment[] {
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
