/**
 * Branded HTML body for the Alpha invite letters (owner request, 10 Dec 2026): the Yomumi logo on
 * top and the invitation code shown large in its own box, like a verification-code email.
 *
 * The plain-text letter stays the source of truth (it is sent as the text/plain part); this module
 * only lays the same text out. Every character of the letter is HTML-escaped. The code is printed
 * exactly as issued: no spaces, separators or invisible characters are added, so copying it from
 * the box gives the exact code.
 *
 * Layout rules read from the text: blocks are separated by blank lines; the first line of a block
 * is a heading when it starts with "■" or is a short line without end punctuation that is followed
 * by more lines (never in the first block, the greeting); "- ", "・", "· " lines are bullet lists;
 * "1. " lines are numbered steps; a line holding the code becomes the large code box; the block
 * that starts with the founder's name is the signature; a lone "English version" line becomes a
 * divider.
 */

export type LetterHtmlOptions = {
  /** The invitation code exactly as it appears in the text. */
  code: string;
  subject: string;
  /** Manifest language, for example "JA" or "TH+EN". */
  lang?: string;
  /** "cid:..." when the logo travels with the email; without it a text wordmark is used. */
  logoSrc?: string;
};

export const LOGO_CID = "yomumi-logo@yomumi.moe";
export const LOGO_FILE = "yomumi-logo-email.png";
/** Display size of the logo; the PNG is three times this for sharp screens. */
export const LOGO_WIDTH = 160;
export const LOGO_HEIGHT = 48;

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'Hiragino Sans','Hiragino Kaku Gothic ProN'," +
  "'Yu Gothic','Meiryo','Apple SD Gothic Neo','Malgun Gothic','PingFang TC','Microsoft JhengHei','Leelawadee UI'," +
  "'Noto Sans','Noto Sans JP','Noto Sans KR','Noto Sans TC','Noto Sans Thai',sans-serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono','Courier New',monospace";
const INK = "#18181b";
const BODY = "#3f3f46";
const MUTED = "#71717a";
const LINE = "#e4e4e7";
const SOFT = "#f4f4f5";
const LINK = "#1d4ed8";
const CODE_BG = "#f4f8fc";
const CODE_LINE = "#c7dcf2";
// The code boxes of the Alpha entry page (yomumi-platform apps/web/alpha-local/public/style.css, .code-slot).
const SLOT_BG = "#fff9fb";
const SLOT_LINE = "#74859a";
const SLOT_INK = "#263247";

const BULLET = /^(?:- |・|· |• )\s*/;
const ORDERED = /^\d+\.\s+/;
const SECTION_MARK = /^■\s*/;
const SIGNATURE_START = "Chollasith Laewongnil";
const DIVIDER_LINE = "English version";

const HTML_LANG: Record<string, string> = {
  EN: "en", JA: "ja", KO: "ko", "ZH-TW": "zh-Hant", FR: "fr", ES: "es", "PT-BR": "pt-BR", "TH+EN": "th", TH: "th",
};

export function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function unescapeHtml(s: string): string {
  return s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

/** The code each code box shows, as a reader copies it: the boxes' characters with nothing between. */
export function codesInHtml(html: string): string[] {
  return [...html.matchAll(/class="ym-code"[^>]*>([\s\S]*?)<\/div>/g)]
    .map((m) => unescapeHtml(m[1].replace(/<[^>]*>/g, "")));
}

// Full URLs and e-mail addresses only, matched in already-escaped text. A bare "yomumi.moe" in prose
// stays text: Brevo rewrites every link into a tracking redirect, and fewer links read cleaner
// (the Thai + English letter had 11 links and landed in spam at our own server, 11 Dec 2026).
const LINK_RE = /(https?:\/\/[^\s<>"'（）()&]+[^\s<>"'（）()&.,;:!?。、，])|([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;

export function linkify(escaped: string): string {
  return escaped.replace(LINK_RE, (m: string, url?: string) => {
    const href = url ? url : `mailto:${m}`;
    return `<a href="${href}" style="color:${LINK};text-decoration:underline;">${m}</a>`;
  });
}

const inline = (s: string) => linkify(escapeHtml(s));

/** The Alpha entry page as the letters write it. */
export const ALPHA_ENTRY = "https://alpha.yomumi.moe";

// The Alpha entry page with this code already in its code field (owner request, 11 Dec 2026). The page
// (yomumi-platform apps/web/alpha-local/src/scripts/app.ts) reads #invite=<base64url of the code>, fills
// the field and removes the fragment at once; a fragment never reaches a server. Base64url only keeps
// the code's symbols (# % & + ?) away from link rewriters such as Brevo's click tracking. The visible
// link text and the plain-text part keep the bare address.
export function alphaEntryLink(code: string): string {
  return `${ALPHA_ENTRY}/#invite=${Buffer.from(code, "utf8").toString("base64url")}`;
}

function isHeading(line: string, blockLength: number, firstBlock: boolean): boolean {
  if (firstBlock) return false;
  const t = line.trim();
  if (SECTION_MARK.test(t)) return true;
  if (blockLength < 2 || !t || t.length > 48) return false;
  if (BULLET.test(t) || ORDERED.test(t) || /https?:\/\/|@/.test(t)) return false;
  return !/[.。:：,，、!?！？;)]$/.test(t);
}

function paragraph(lines: string[], margin = "0 0 16px"): string {
  return `<p style="margin:${margin};">${lines.map(inline).join("<br>")}</p>`;
}

function list(tag: "ul" | "ol", items: string[]): string {
  const li = items
    .map((i) => `<li style="margin:0 0 6px;padding-left:2px;">${inline(i)}</li>`)
    .join("");
  return `<${tag} style="margin:0 0 16px;padding-left:22px;">${li}</${tag}>`;
}

// The code is shown like the code boxes on the Alpha entry page (owner request, 11 Dec 2026):
// two rows of ten boxes, #fff9fb fill, 1px #74859a border, 3px radius, #263247 text, weight 600.
// Each character is an inline-block <span> and nothing sits between the spans, so copying the
// selection gives the code exactly (no space, tab or line break) and the Alpha page's single input
// takes the whole pasted code. Each box takes 9.2% of a row at most 360px wide (7.8% plus 0.7% margins):
// ten fit and an eleventh does not, with or without box-sizing support, from a 250px row up, so the
// row breaks after ten without a <br> (a <br> would be copied as a line break). One click selects the
// whole code where user-select:all is honoured; no mail client runs scripts, so a real copy button
// cannot work inside the e-mail. Outlook for Windows ignores inline-block and shows the characters in
// one line, each with its border. Phones get smaller boxes from the media query.
function codeSlots(code: string): string {
  return [...code]
    .map((ch) =>
      `<span style="display:inline-block;box-sizing:border-box;width:7.8%;height:32px;margin:0 0.7% 6px;` +
      `background:${SLOT_BG};border:1px solid ${SLOT_LINE};border-radius:3px;color:${SLOT_INK};` +
      `font-family:${MONO};font-size:16px;line-height:30px;font-weight:600;text-align:center;vertical-align:top;">` +
      `${escapeHtml(ch)}</span>`)
    .join("");
}

function codeBox(line: string, code: string): string {
  const at = line.indexOf(code);
  const label = line.slice(0, at).replace(/[\s:：]+$/u, "").trim();
  const after = line.slice(at + code.length).trim();
  return [
    label ? `<p style="margin:4px 0 8px;font-size:14px;line-height:1.5;color:${MUTED};">${escapeHtml(label)}</p>` : "",
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;margin:0 0 20px;">`,
    `<tr><td align="center" style="background:${CODE_BG};border:1px solid ${CODE_LINE};border-radius:12px;padding:18px 8px 12px;">`,
    `<div class="ym-code" dir="ltr" style="width:100%;max-width:360px;margin:0 auto;font-size:0;line-height:0;text-align:center;`,
    `-webkit-user-select:all;user-select:all;">${codeSlots(code)}</div>`,
    `</td></tr></table>`,
    after ? paragraph([after]) : "",
  ].join("");
}

function renderLines(lines: string[], code: string, out: string[]): void {
  const holdsCode = (l: string) => code !== "" && l.includes(code);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (holdsCode(line)) {
      out.push(codeBox(line, code));
      i++;
    } else if (BULLET.test(line)) {
      const items: string[] = [];
      while (i < lines.length && BULLET.test(lines[i]!) && !holdsCode(lines[i]!)) items.push(lines[i++]!.replace(BULLET, ""));
      out.push(list("ul", items));
    } else if (ORDERED.test(line)) {
      const items: string[] = [];
      while (i < lines.length && ORDERED.test(lines[i]!) && !holdsCode(lines[i]!)) items.push(lines[i++]!.replace(ORDERED, ""));
      out.push(list("ol", items));
    } else {
      const para: string[] = [];
      while (i < lines.length && !BULLET.test(lines[i]!) && !ORDERED.test(lines[i]!) && !holdsCode(lines[i]!)) para.push(lines[i++]!);
      out.push(paragraph(para));
    }
  }
}

function signature(lines: string[]): string {
  const [name, ...rest] = lines;
  const parts = [`<strong style="color:${INK};font-weight:600;">${inline(name ?? "")}</strong>`, ...rest.map(inline)];
  return `<p style="margin:8px 0 0;font-size:15px;line-height:1.6;">${parts.join("<br>")}</p>`;
}

export function renderLetterHtml(text: string, opts: LetterHtmlOptions): string {
  const blocks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n+/)
    .map((b) => b.split("\n").map((l) => l.replace(/\s+$/, "")).filter((l) => l.trim() !== ""))
    .filter((b) => b.length > 0);

  const body: string[] = [];
  blocks.forEach((block, n) => {
    const first = block[0]!;
    if (block.length === 1 && first.trim() === DIVIDER_LINE) {
      body.push(
        `<div style="border-top:1px solid ${LINE};margin:32px 0 20px;line-height:0;font-size:0;">&nbsp;</div>`,
        `<p style="margin:0 0 16px;font-size:13px;letter-spacing:0.06em;text-transform:uppercase;color:${MUTED};">${escapeHtml(DIVIDER_LINE)}</p>`,
      );
      return;
    }
    if (first.trimStart().startsWith(SIGNATURE_START)) {
      body.push(signature(block));
      return;
    }
    let lines = block;
    if (isHeading(first, block.length, n === 0)) {
      const title = first.trim().replace(SECTION_MARK, "");
      body.push(`<h2 style="margin:28px 0 10px;font-family:${FONT};font-size:17px;line-height:1.4;font-weight:700;color:${INK};">${inline(title)}</h2>`);
      lines = block.slice(1);
    }
    renderLines(lines, opts.code, body);
  });

  const bare = `href="${ALPHA_ENTRY}"`;
  const content = opts.code ? body.join("\n").split(bare).join(`href="${alphaEntryLink(opts.code)}"`) : body.join("\n");
  const lang = HTML_LANG[(opts.lang ?? "").trim().toUpperCase()] ?? "en";
  const breaking = lang === "ko" ? "word-break:keep-all;" : "line-break:strict;";
  const logo = opts.logoSrc
    ? `<img src="${escapeHtml(opts.logoSrc)}" width="${LOGO_WIDTH}" height="${LOGO_HEIGHT}" alt="Yomumi" ` +
      `style="display:block;border:0;outline:none;text-decoration:none;width:${LOGO_WIDTH}px;height:${LOGO_HEIGHT}px;">`
    : `<span style="font-family:${FONT};font-size:20px;font-weight:600;letter-spacing:6px;color:${INK};">YOMUMI</span>`;

  return [
    `<!DOCTYPE html>`,
    `<html lang="${lang}">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<meta name="color-scheme" content="light only">`,
    `<meta name="supported-color-schemes" content="light">`,
    `<title>${escapeHtml(opts.subject)}</title>`,
    `<style>`,
    `@media only screen and (max-width:540px){`,
    `.ym-card{border-radius:0 !important;}`,
    `.ym-pad{padding-left:20px !important;padding-right:20px !important;}`,
    `.ym-code span{height:28px !important;line-height:26px !important;font-size:14px !important;}`,
    `}`,
    `</style>`,
    `</head>`,
    `<body style="margin:0;padding:0;background:${SOFT};">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${SOFT};">`,
    `<tr><td align="center" style="padding:32px 12px;">`,
    `<table role="presentation" class="ym-card" width="600" cellpadding="0" cellspacing="0" border="0" `,
    `style="width:100%;max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:14px;">`,
    `<tr><td class="ym-pad" style="padding:32px 40px 0;">${logo}</td></tr>`,
    `<tr><td class="ym-pad" style="padding:20px 40px 0;"><div style="border-top:1px solid ${LINE};line-height:0;font-size:0;">&nbsp;</div></td></tr>`,
    `<tr><td class="ym-pad" style="padding:24px 40px 36px;font-family:${FONT};font-size:16px;line-height:1.7;color:${BODY};${breaking}">`,
    content,
    `</td></tr>`,
    `</table>`,
    `<p style="margin:20px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED};">`,
    `Yomumi · yomumi.moe</p>`,
    `</td></tr>`,
    `</table>`,
    `</body>`,
    `</html>`,
  ].join("\n");
}
