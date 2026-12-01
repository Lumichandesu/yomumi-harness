import { createServer, type Server, type Socket } from "node:net";

export const SMTP_FAKE_KEY = "xsmtpsib-TESTONLY-SMTP-KEY-NOT-REAL-0000";
export const SMTP_FAKE_USER = "smtp-test@example.com";
export const SMTP_CREDS = new URL("./fixtures/smtp-creds.json", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

export type SmtpCapture = {
  userB64?: string;
  passB64?: string;
  from?: string;
  to: string[];
  raw: string;
};

export async function startSmtpStub(): Promise<{
  host: string;
  port: number;
  messages: SmtpCapture[];
  stop: () => Promise<void>;
}> {
  const messages: SmtpCapture[] = [];
  const server: Server = createServer((sock: Socket) => {
    let buf = "";
    let stage: "cmd" | "user" | "pass" | "data" = "cmd";
    const cur: SmtpCapture = { to: [], raw: "" };
    const send = (s: string) => sock.write(s + "\r\n");
    send("220 localhost test smtp");
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (stage === "data") {
        const end = buf.indexOf("\r\n.\r\n");
        if (end < 0) return;
        cur.raw = buf.slice(0, end);
        messages.push({ ...cur, to: [...cur.to] });
        cur.to = [];
        cur.raw = "";
        cur.from = undefined;
        cur.userB64 = undefined;
        cur.passB64 = undefined;
        buf = buf.slice(end + 5);
        stage = "cmd";
        send("250 OK");
        if (!buf.includes("\n")) return;
      }
      while (stage !== "data" && buf.includes("\n")) {
        const idx = buf.indexOf("\n");
        const line = buf.slice(0, idx).replace(/\r$/, "");
        buf = buf.slice(idx + 1);
        if (stage === "user") {
          cur.userB64 = line;
          stage = "pass";
          send("334 UGFzc3dvcmQ6");
          continue;
        }
        if (stage === "pass") {
          cur.passB64 = line;
          stage = "cmd";
          send("235 2.7.0 OK");
          continue;
        }
        const verb = line.split(" ")[0]?.toUpperCase() ?? "";
        if (verb === "EHLO" || verb === "HELO") {
          send("250-localhost");
          send("250-AUTH LOGIN");
          send("250 OK");
        } else if (line.toUpperCase() === "AUTH LOGIN") {
          stage = "user";
          send("334 VXNlcm5hbWU6");
        } else if (verb === "MAIL") {
          const m = line.match(/:<([^>]+)>/i) ?? line.match(/:([^ ]+)/);
          cur.from = m?.[1];
          send("250 OK");
        } else if (verb === "RCPT") {
          const m = line.match(/:<([^>]+)>/i) ?? line.match(/:([^ ]+)/);
          if (m?.[1]) cur.to.push(m[1]);
          send("250 OK");
        } else if (verb === "DATA") {
          stage = "data";
          send("354 go");
        } else if (verb === "QUIT") {
          send("221 bye");
          sock.end();
        } else if (verb === "RSET") {
          send("250 OK");
        } else if (verb === "NOOP") {
          send("250 OK");
        } else {
          send("500 unknown");
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("smtp stub has no port");
  return {
    host: "127.0.0.1",
    port: addr.port,
    messages,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}