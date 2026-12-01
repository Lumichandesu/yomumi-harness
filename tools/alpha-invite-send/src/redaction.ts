import { createHash } from "node:crypto";

/** Structure-preserving mask: letters -> X, digits -> #, separators kept. */
export function maskCode(value: string): string {
  return value.replace(/\p{L}/gu, "X").replace(/\p{N}/gu, "#");
}

export function recipientHash(email: string, code: string): string {
  return createHash("sha256").update(`${email}${code}`, "utf8").digest("hex");
}

export function sha256Bytes(buf: Uint8Array | Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export function looksLikeSecret(haystack: string, secret: string): boolean {
  return secret.length > 0 && haystack.includes(secret);
}

/** Redact any known secrets from a string (codes, key). Used only for tests/helpers. */
export function assertClean(text: string, secrets: string[], label: string): void {
  for (const s of secrets) {
    if (s && text.includes(s)) {
      throw new Error(`redaction failure in ${label}`);
    }
  }
}
