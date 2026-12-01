import { failClosed, isLocalhostBase } from "./paths";
import { errorStatus } from "./log";

export type BrevoPayload = {
  sender: { email: string; name?: string };
  replyTo: { email: string };
  to: { email: string; name?: string }[];
  subject: string;
  textContent: string;
  htmlContent: string;
  attachment?: { name: string; content: string }[];
};

export type BrevoResult = { messageId: string };

export function apiUrl(base: string | undefined): string {
  const root = (base ?? "https://api.brevo.com").replace(/\/$/, "");
  if (base && !isLocalhostBase(base)) {
    throw failClosed("--api-base is allowed only for localhost");
  }
  return `${root}/v3/smtp/email`;
}

export async function sendBrevo(
  payload: BrevoPayload,
  apiKey: string,
  base: string | undefined,
): Promise<BrevoResult> {
  const url = apiUrl(base);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "api-key": apiKey,
    },
    body: JSON.stringify(payload),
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
