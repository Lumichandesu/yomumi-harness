import { connect as tcpConnect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import type { Socket } from "node:net";
import { randomUUID } from "node:crypto";
import { failClosed, isLocalhostHost, LIVE_SMTP_HOST } from "./paths";
import type { BrevoPayload, BrevoResult } from "./brevo";

export type SmtpTransport = {
  host: string;
  port: number;
  username: string;
  password: string;
  startTls: boolean;
};

function smtpFail(code?: number): Error {
  return failClosed(code != null ? `smtp request failed with code ${code}` : "smtp request failed");
}

function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function wrap76(b64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join("\r\n");
}

function address(email: string, name?: string): string {
  if (name && name.trim()) return `${encodeHeader(name.trim())} <${email}>`;
  return email;
}

function stuff(raw: string): string {
  return raw.replace(/^\./gm, "..").replace(/\r?\n/g, "\r\n");
}

const INLINE_CID = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+$/;
const INLINE_TYPE = /^image\/(png|jpeg|gif)$/;

/** The text/html part, wrapped in multipart/related with its inline images when there are any. */
function htmlParts(payload: BrevoPayload): string[] {
  const html = [
    `Content-Type: text/html; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    "",
    wrap76(Buffer.from(payload.htmlContent, "utf8").toString("base64")),
  ];
  const images = payload.inlineImages ?? [];
  if (!images.length) return html;
  const related = `rel_${randomUUID().replace(/-/g, "")}`;
  const out = [`Content-Type: multipart/related; boundary="${related}"; type="text/html"`, "", `--${related}`, ...html];
  for (const img of images) {
    if (!INLINE_CID.test(img.cid)) throw failClosed("inline image has an invalid content id");
    if (!INLINE_TYPE.test(img.contentType)) throw failClosed("inline image has an unsupported type");
    if (!payload.htmlContent.includes(`cid:${img.cid}`)) throw failClosed("inline image is not used by the HTML");
    const filename = img.name.replace(/["\\\r\n]/g, "_");
    out.push(
      `--${related}`,
      `Content-Type: ${img.contentType}; name="${filename}"`,
      `Content-Transfer-Encoding: base64`,
      `Content-ID: <${img.cid}>`,
      `Content-Disposition: inline; filename="${filename}"`,
      "",
      wrap76(img.content.replace(/\s+/g, "")),
    );
  }
  out.push(`--${related}--`);
  return out;
}

export function buildMime(payload: BrevoPayload, messageId: string): string {
  const mixed = `mix_${randomUUID().replace(/-/g, "")}`;
  const alt = `alt_${randomUUID().replace(/-/g, "")}`;
  const to = payload.to[0];
  if (!to) throw failClosed("smtp payload missing recipient");
  const headers = [
    `From: ${address(payload.sender.email, payload.sender.name)}`,
    `To: ${address(to.email, to.name)}`,
    `Reply-To: ${address(payload.replyTo.email)}`,
    `Subject: ${encodeHeader(payload.subject)}`,
    `Message-ID: ${messageId}`,
    `Date: ${new Date().toUTCString()}`,
    `MIME-Version: 1.0`,
    `Content-Type: multipart/mixed; boundary="${mixed}"`,
  ];
  const parts: string[] = [
    headers.join("\r\n"),
    "",
    `--${mixed}`,
    `Content-Type: multipart/alternative; boundary="${alt}"`,
    "",
    `--${alt}`,
    `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: base64`,
    "",
    wrap76(Buffer.from(payload.textContent, "utf8").toString("base64")),
    `--${alt}`,
    ...htmlParts(payload),
    `--${alt}--`,
  ];
  for (const att of payload.attachment ?? []) {
    const filename = att.name.replace(/["\\\r\n]/g, "_");
    parts.push(
      `--${mixed}`,
      `Content-Type: application/octet-stream; name="${filename}"`,
      `Content-Disposition: attachment; filename="${filename}"`,
      `Content-Transfer-Encoding: base64`,
      "",
      wrap76(att.content.replace(/\s+/g, "")),
    );
  }
  parts.push(`--${mixed}--`, "");
  return parts.join("\r\n");
}

type Reply = { code: number };

class SmtpSession {
  private sock!: Socket;
  private buf = "";
  constructor(private readonly host: string) {}

  async open(port: number, startTls: boolean): Promise<void> {
    this.sock = await new Promise<Socket>((resolve, reject) => {
      const s = tcpConnect({ host: this.host, port }, () => resolve(s));
      s.setTimeout(30_000);
      s.on("error", reject);
      s.on("timeout", () => reject(smtpFail()));
    });
    this.arm();
    await this.expect(220);
    const ehlo1 = await this.ehlo();
    if (startTls) {
      if (!ehlo1.has("STARTTLS")) throw failClosed("smtp STARTTLS is required");
      await this.command("STARTTLS", 220);
      await this.upgradeTls();
      await this.ehlo();
    }
  }

  private arm(): void {
    this.sock.on("data", (chunk: Buffer) => {
      this.buf += chunk.toString("utf8");
    });
  }

  private async upgradeTls(): Promise<void> {
    const plain = this.sock;
    plain.removeAllListeners("data");
    this.buf = "";
    this.sock = await new Promise<Socket>((resolve, reject) => {
      const t = tlsConnect(
        { socket: plain, host: this.host, servername: this.host, minVersion: "TLSv1.2" },
        () => resolve(t),
      );
      t.setTimeout(30_000);
      t.on("error", reject);
      t.on("timeout", () => reject(smtpFail()));
    });
    this.arm();
  }

  private async readReply(): Promise<Reply> {
    for (;;) {
      const idx = this.buf.indexOf("\n");
      if (idx < 0) {
        await new Promise<void>((resolve, reject) => {
          const onData = () => {
            cleanup();
            resolve();
          };
          const onErr = (e: Error) => {
            cleanup();
            reject(e);
          };
          const onEnd = () => {
            cleanup();
            reject(smtpFail());
          };
          const onTimeout = () => {
            cleanup();
            reject(smtpFail());
          };
          const cleanup = () => {
            this.sock.off("data", onData);
            this.sock.off("error", onErr);
            this.sock.off("end", onEnd);
            this.sock.off("timeout", onTimeout);
          };
          this.sock.once("data", onData);
          this.sock.once("error", onErr);
          this.sock.once("end", onEnd);
          this.sock.once("timeout", onTimeout);
        });
        continue;
      }
      const line = this.buf.slice(0, idx + 1);
      this.buf = this.buf.slice(idx + 1);
      const m = line.match(/^(\d{3})([ -])/);
      if (!m) throw smtpFail();
      const code = Number(m[1]);
      if (m[2] === " ") return { code };
      // hyphen: continue reading this multiline reply
      if (!this.buf.includes("\n")) {
        // loop will wait for more
      }
      // if this wasn't the last line, keep going; last line is checked by space
    }
  }

  private async expect(wanted: number): Promise<Reply> {
    const r = await this.readReply();
    if (r.code !== wanted) throw smtpFail(r.code);
    return r;
  }

  private async command(line: string, wanted: number): Promise<Reply> {
    this.sock.write(line + "\r\n");
    return this.expect(wanted);
  }

  private async ehlo(): Promise<Set<string>> {
    this.sock.write(`EHLO yomumi-alpha-invite\r\n`);
    const caps = new Set<string>();
    // Read a possibly multiline 250 reply, recording capability tokens.
    for (;;) {
      const idxWait = async () => {
        while (!this.buf.includes("\n")) {
          await new Promise<void>((resolve, reject) => {
            const onData = () => {
              this.sock.off("error", onErr);
              this.sock.off("end", onEnd);
              this.sock.off("timeout", onTimeout);
              resolve();
            };
            const onErr = (e: Error) => reject(e);
            const onEnd = () => reject(smtpFail());
            const onTimeout = () => reject(smtpFail());
            this.sock.once("data", onData);
            this.sock.once("error", onErr);
            this.sock.once("end", onEnd);
            this.sock.once("timeout", onTimeout);
          });
        }
      };
      await idxWait();
      const idx = this.buf.indexOf("\n");
      const line = this.buf.slice(0, idx + 1).replace(/\r?\n$/, "");
      this.buf = this.buf.slice(idx + 1);
      const m = line.match(/^(\d{3})([ -])(.*)$/);
      if (!m) throw smtpFail();
      const code = Number(m[1]);
      if (code !== 250) throw smtpFail(code);
      const rest = (m[3] ?? "").trim();
      const token = rest.split(/\s+/)[0];
      if (token) caps.add(token.toUpperCase());
      if (m[2] === " ") return caps;
    }
  }

  async authLogin(username: string, password: string): Promise<void> {
    await this.command("AUTH LOGIN", 334);
    this.sock.write(Buffer.from(username, "utf8").toString("base64") + "\r\n");
    await this.expect(334);
    this.sock.write(Buffer.from(password, "utf8").toString("base64") + "\r\n");
    await this.expect(235);
  }

  async sendMail(from: string, to: string, mime: string): Promise<void> {
    await this.command(`MAIL FROM:<${from}>`, 250);
    await this.command(`RCPT TO:<${to}>`, 250);
    await this.command("DATA", 354);
    this.sock.write(stuff(mime));
    if (!mime.endsWith("\r\n")) this.sock.write("\r\n");
    this.sock.write(".\r\n");
    await this.expect(250);
  }

  async quit(): Promise<void> {
    try {
      this.sock.write("QUIT\r\n");
    } catch {
      // ignore
    }
    try {
      this.sock.end();
    } catch {
      // ignore
    }
  }
}

export async function sendSmtp(payload: BrevoPayload, transport: SmtpTransport): Promise<BrevoResult> {
  if (transport.host.toLowerCase() === LIVE_SMTP_HOST && process.env.BUN_TEST) {
    throw failClosed("refusing live SMTP during tests");
  }
  if (transport.host.toLowerCase() === LIVE_SMTP_HOST && !transport.startTls) {
    throw failClosed("smtp STARTTLS is required");
  }
  if (transport.host.toLowerCase() !== LIVE_SMTP_HOST && !isLocalhostHost(transport.host)) {
    throw failClosed("--smtp-host is allowed only for localhost");
  }
  const to = payload.to[0]?.email;
  if (!to) throw failClosed("smtp payload missing recipient");
  const messageId = `<${randomUUID()}@yomumi.moe>`;
  const mime = buildMime(payload, messageId);
  const session = new SmtpSession(transport.host);
  try {
    await session.open(transport.port, transport.startTls);
    await session.authLogin(transport.username, transport.password);
    await session.sendMail(payload.sender.email, to, mime);
    return { messageId };
  } catch (e) {
    if (e instanceof Error && e.name === "FailClosedError") throw e;
    throw smtpFail();
  } finally {
    await session.quit();
  }
}