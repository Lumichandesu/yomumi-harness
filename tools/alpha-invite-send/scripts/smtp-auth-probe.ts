// Brevo SMTP login probe: connect, STARTTLS, EHLO, AUTH LOGIN, then QUIT. No MAIL FROM, so it sends no
// mail and uses no quota. Prints SMTP reply codes and the server's reply text only, never the username or
// the SMTP key. Use it after a send fails before its first message, or after the public IP changes
// (Brevo answers an unauthorized IP with a refusal at login).
// Run from the tool dir: bun --no-env-file scripts/smtp-auth-probe.ts
import { connect as tcpConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { loadSmtpCreds } from "../src/smtp-creds";
import { DEFAULT_SMTP_CREDS_FILE, LIVE_SMTP_HOST, LIVE_SMTP_PORT } from "../src/paths";

let sock: Socket;
let buf = "";
const arm = () => sock.on("data", (c: Buffer) => { buf += c.toString("utf8"); });

async function reply(): Promise<{ code: number; text: string }> {
  const lines: string[] = [];
  const deadline = Date.now() + 20_000;
  for (;;) {
    const i = buf.indexOf("\n");
    if (i < 0) {
      if (Date.now() > deadline || sock.destroyed) return { code: 0, text: "no reply (timeout or connection closed)" };
      await new Promise((r) => setTimeout(r, 50));
      continue;
    }
    const line = buf.slice(0, i).replace(/\r$/, "");
    buf = buf.slice(i + 1);
    lines.push(line);
    const m = line.match(/^(\d{3})([ -])/);
    if (!m) return { code: 0, text: "unparsable reply" };
    if (m[2] === " ") return { code: Number(m[1]), text: lines.join(" / ") };
  }
}

// Sends `line` (never printed: two of the lines are credentials) and prints only the reply.
async function step(name: string, line: string | null, wanted: number, showText = false): Promise<boolean> {
  if (line !== null) sock.write(line + "\r\n");
  const r = await reply();
  const ok = r.code === wanted;
  console.log(`${name}: ${r.code}${ok && !showText ? "" : "  " + r.text.slice(0, 300)}`);
  return ok;
}

const creds = await loadSmtpCreds(DEFAULT_SMTP_CREDS_FILE);
sock = await new Promise<Socket>((resolve, reject) => {
  const s = tcpConnect({ host: LIVE_SMTP_HOST, port: LIVE_SMTP_PORT }, () => resolve(s));
  s.setTimeout(30_000);
  s.on("error", reject);
  s.on("timeout", () => reject(new Error("tcp timeout")));
});
arm();
let ok =
  (await step("greeting", null, 220)) &&
  (await step("EHLO", "EHLO yomumi-alpha-invite", 250)) &&
  (await step("STARTTLS", "STARTTLS", 220));
if (ok) {
  const plain = sock;
  plain.removeAllListeners("data");
  buf = "";
  sock = await new Promise<Socket>((resolve, reject) => {
    const t = tlsConnect(
      { socket: plain, host: LIVE_SMTP_HOST, servername: LIVE_SMTP_HOST, minVersion: "TLSv1.2" },
      () => resolve(t),
    );
    t.on("error", reject);
  });
  arm();
  ok =
    (await step("EHLO (TLS)", "EHLO yomumi-alpha-invite", 250)) &&
    (await step("AUTH LOGIN", "AUTH LOGIN", 334)) &&
    (await step("username", Buffer.from(creds.username, "utf8").toString("base64"), 334)) &&
    (await step("SMTP key", Buffer.from(creds.smtpKey, "utf8").toString("base64"), 235, true));
}
try {
  sock.write("QUIT\r\n");
  sock.end();
} catch {
  // ignore
}
console.log(ok ? "RESULT: login accepted, this IP may send" : "RESULT: login refused or failed (reply above)");
process.exit(ok ? 0 : 1);
