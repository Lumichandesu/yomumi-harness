import { join } from "node:path";
import { failClosed } from "./paths";
import { sha256Bytes } from "./redaction";

export type HashMap = Map<string, string>;

export function parseSums(text: string): HashMap {
  const map: HashMap = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([a-fA-F0-9]{64})\s+\*?(.*)$/);
    if (!m) throw failClosed("unrecognized SHA256SUMS line");
    const file = m[2]!.trim();
    const hash = m[1]!.toLowerCase();
    if (map.has(file)) throw failClosed(`duplicate hash entry for ${file}`);
    map.set(file, hash);
  }
  return map;
}

export async function verifyAttachments(
  packageDir: string,
  filenames: string[],
  sums: HashMap,
  qa: HashMap,
): Promise<void> {
  const unique = [...new Set(filenames)];
  for (const name of unique) {
    if (name.includes("/") || name.includes("\\") || name.includes("..")) {
      throw failClosed(`illegal attachment name`);
    }
    const expectedSums = sums.get(name);
    const expectedQa = qa.get(name);
    if (!expectedSums) throw failClosed(`attachment missing from SHA256SUMS: ${name}`);
    if (!expectedQa) throw failClosed(`attachment missing from QA v5 hashes: ${name}`);
    if (expectedSums !== expectedQa) {
      throw failClosed(`SHA256SUMS and QA v5 hashes disagree for ${name}`);
    }
    const path = join(packageDir, "pdf", name);
    const file = Bun.file(path);
    if (!(await file.exists())) throw failClosed(`attachment file not found: ${name}`);
    const buf = Buffer.from(await file.arrayBuffer());
    const actual = sha256Bytes(buf);
    if (actual !== expectedSums) throw failClosed(`attachment hash mismatch: ${name}`);
  }
}

export async function readAttachmentBase64(packageDir: string, name: string): Promise<string> {
  const path = join(packageDir, "pdf", name);
  const buf = Buffer.from(await Bun.file(path).arrayBuffer());
  return buf.toString("base64");
}
