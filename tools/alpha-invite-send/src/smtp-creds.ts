import { failClosed } from "./paths";
import { unprotectCurrentUser } from "./dpapi";

export const DPAPI_PROTECTION = "WindowsDPAPI-CurrentUser";

export type SmtpCreds = {
  username: string;
  smtpKey: string;
};

type Wrapper = {
  protection?: string;
  protectedData?: string;
  username?: string;
  smtpKey?: string;
  smtp_key?: string;
};

function asCreds(username: unknown, smtpKey: unknown): SmtpCreds {
  if (typeof username !== "string" || !username.trim()) {
    throw failClosed("SMTP credentials could not be decrypted or parsed");
  }
  if (typeof smtpKey !== "string" || !smtpKey.trim()) {
    throw failClosed("SMTP credentials could not be decrypted or parsed");
  }
  return { username: username.trim(), smtpKey: smtpKey.trim() };
}

function parseInner(text: string): SmtpCreds {
  let parsed: Wrapper;
  try {
    parsed = JSON.parse(text) as Wrapper;
  } catch {
    throw failClosed("SMTP credentials could not be decrypted or parsed");
  }
  return asCreds(parsed.username, parsed.smtpKey ?? parsed.smtp_key);
}

/** Load username + SMTP key. Never put values in Error.message. */
export async function loadSmtpCreds(path: string): Promise<SmtpCreds> {
  const f = Bun.file(path);
  if (!(await f.exists())) throw failClosed("SMTP credentials file not found");
  let raw: string;
  try {
    raw = await f.text();
  } catch {
    throw failClosed("SMTP credentials file not readable");
  }
  let parsed: Wrapper;
  try {
    parsed = JSON.parse(raw) as Wrapper;
  } catch {
    throw failClosed("SMTP credentials could not be decrypted or parsed");
  }
  if (parsed.protection === DPAPI_PROTECTION || typeof parsed.protectedData === "string") {
    if (parsed.protection !== DPAPI_PROTECTION || typeof parsed.protectedData !== "string" || !parsed.protectedData) {
      throw failClosed("SMTP credentials could not be decrypted or parsed");
    }
    let inner: string;
    try {
      const cipher = Buffer.from(parsed.protectedData, "base64");
      if (cipher.length === 0) throw new Error("empty");
      inner = new TextDecoder().decode(unprotectCurrentUser(cipher));
    } catch {
      throw failClosed("SMTP credentials could not be decrypted or parsed");
    }
    return parseInner(inner);
  }
  return asCreds(parsed.username, parsed.smtpKey ?? parsed.smtp_key);
}

/** Existence + decrypt/parse only. No values, no network. */
export async function preflightSmtpCreds(path: string): Promise<void> {
  const creds = await loadSmtpCreds(path);
  creds.smtpKey = "";
  creds.username = "";
}