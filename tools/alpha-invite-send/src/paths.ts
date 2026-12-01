/** Default codes file on LumiPC. This tool never writes to this path. */
export const DEFAULT_CODES_FILE =
  "D:\\Projects\\Knowledge\\Yomumi Alpha Codes.md";

export const DEFAULT_FROM = "official@yomumi.moe";
export const DEFAULT_REPLY_TO = "support-drafter@yomumi.moe";
export const DEFAULT_THROTTLE_MS = 4000;
export const DEFAULT_MAX_PER_RUN = 300;
export const DEFAULT_SMTP_CREDS_FILE =
  "C:\\Users\\Nick_\\Documents\\Yomumi-Mail-Private\\Brevo-SMTP-Credentials.json.dpapi.json";
export const LIVE_SMTP_HOST = "smtp-relay.brevo.com";
export const LIVE_SMTP_PORT = 587;
export const CODES_BASENAME = "Yomumi Alpha Codes.md";

export function isCodesFilePath(p: string): boolean {
  const norm = p.replace(/\\/g, "/").toLowerCase();
  return norm.endsWith("/yomumi alpha codes.md") || norm.endsWith("yomumi alpha codes.md");
}

export function assertSafeWriteTarget(target: string, codesFile: string): void {
  const a = target.replace(/\\/g, "/");
  const b = codesFile.replace(/\\/g, "/");
  if (a === b || isCodesFilePath(target)) {
    throw failClosed(`refusing to write to the codes file: path rejected`);
  }
}

export function failClosed(message: string): Error {
  const err = new Error(message);
  err.name = "FailClosedError";
  return err;
}

export function isLocalhostBase(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.replace(/^\[|]$/g, "").toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}
export function isLocalhostHost(host: string): boolean {
  const h = host.replace(/^\[|]$/g, "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1";
}
