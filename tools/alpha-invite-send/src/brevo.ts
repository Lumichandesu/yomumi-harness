import { failClosed, isLocalhostBase } from "./paths";
import { errorStatus } from "./log";

export const LIVE_API_ROOT = "https://api.brevo.com";

export type BrevoPayload = {
  sender: { email: string; name?: string };
  replyTo: { email: string };
  to: { email: string; name?: string }[];
  subject: string;
  textContent: string;
  htmlContent: string;
  attachment?: { name: string; content: string }[];
  /** SMTP only: images shown inside the HTML (multipart/related), e.g. the logo. Never sent to the HTTP API. */
  inlineImages?: { cid: string; name: string; contentType: string; content: string }[];
};

export type BrevoResult = { messageId: string };

export function apiUrl(base: string | undefined, liveApi = false): string {
  if (base && liveApi) {
    throw failClosed("use either --api-base (localhost) or --live-api, not both");
  }
  if (base) {
    if (!isLocalhostBase(base)) throw failClosed("--api-base is allowed only for localhost");
    return `${base.replace(/\/$/, "")}/v3/smtp/email`;
  }
  if (liveApi) return `${LIVE_API_ROOT}/v3/smtp/email`;
  throw failClosed("missing --api-base (localhost) or --live-api; refusing to call the live API");
}

export async function sendBrevo(
  payload: BrevoPayload,
  apiKey: string,
  base: string | undefined,
  liveApi = false,
): Promise<BrevoResult> {
  const url = apiUrl(base, liveApi);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify({ ...payload, inlineImages: undefined }),
  });
  let json: { messageId?: string; code?: string; message?: string } = {};
  try {
    json = (await res.json()) as typeof json;
  } catch {
    json = {};
  }
  if (!res.ok) {
    errorStatus(res.status, typeof json.code === "string" ? json.code : undefined);
    throw failClosed(`brevo request failed with http ${res.status}`);
  }
  const messageId = json.messageId;
  if (!messageId) throw failClosed("brevo response missing messageId");
  return { messageId };
}
