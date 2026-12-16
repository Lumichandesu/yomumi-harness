import { describe, expect, test } from "bun:test";
import { renderLetterHtml, escapeHtml, linkify, codesInHtml, alphaEntryLink, LOGO_CID } from "../src/letter-html";
import { buildMime } from "../src/smtp";
import type { BrevoPayload } from "../src/brevo";

const CODE = "Ab3&k<9>Zq!x7#Lm2*Pw";

const EN = `Dear Example Studio,

My name is Lumi, and I am the founder of Yomumi (yomumi.moe), an independent reading and publishing platform.

About Yomumi
- Available now: web novels and webtoons.
- There are no ads on Yomumi, ever.

How to join
Your invitation code: ${CODE}
1. Open https://alpha.yomumi.moe
2. Enter the code above
3. Create your account at https://yomumi.moe/signup/

Yours sincerely,

Chollasith Laewongnil (Lumi)
Founder, Yomumi
official@yomumi.moe · yomumi.moe`;

const JA = `株式会社サンプル
ご担当者様

突然のご連絡にて失礼いたします。
よむみ（Yomumi）創業者のLumiと申します。

■ ご参加の手順
招待コード：${CODE}
1. https://alpha.yomumi.moe を開く
2. 上記の招待コードを入力する

Chollasith Laewongnil（Lumi）
Yomumi 創業者`;

const TH_EN = `เรียน บริษัท ตัวอย่าง จำกัด

วิธีเข้าร่วม
รหัสเชิญ: ${CODE}
1. เปิด https://alpha.yomumi.moe

English version

Dear Example,

How to join
Your invitation code: ${CODE}
1. Open https://alpha.yomumi.moe`;

const opts = (lang: string) => ({ code: CODE, subject: "Invitation", lang, logoSrc: `cid:${LOGO_CID}` });

describe("branded letter HTML", () => {
  test("shows the logo and the code in boxes like the Alpha page, escaped, copied as one string", () => {
    const html = renderLetterHtml(EN, opts("EN"));
    expect(html).toContain(`src="cid:${LOGO_CID}"`);
    expect(html).toContain('alt="Yomumi"');
    expect(html).not.toContain(CODE); // raw <, >, & never reach the HTML
    expect(codesInHtml(html)).toEqual([CODE]);
    const box = html.match(/class="ym-code"[^>]*>([\s\S]*?)<\/div>/)![1];
    expect(box.split("<span ").length - 1).toBe(20); // one box per character
    expect(box).not.toMatch(/>\s+</); // nothing between the boxes, so a copy has no spaces
    expect(box).not.toContain("<br");
    expect(box).toContain(`>${escapeHtml("&")}</span>`);
    expect(box).toContain("border:1px solid #74859a"); // the Alpha page's box border and fill
    expect(box).toContain("background:#fff9fb");
    expect(html).toContain(">Your invitation code</p>");
    expect(html).toMatch(/class="ym-code"[^>]*user-select:all/);
    expect(html).not.toContain("bgcolor="); // no button: the steps already link the Alpha site
    expect(html).toContain(`href="${alphaEntryLink(CODE)}"`); // the code rides along
    expect(html).toContain(">https://alpha.yomumi.moe</a>"); // the visible text stays the bare address
  });

  test("the Alpha link fills the code in: base64url fragment, bare address as its text", () => {
    const link = alphaEntryLink(CODE);
    const payload = link.split("#invite=")[1]!;
    expect(link.startsWith("https://alpha.yomumi.moe/#invite=")).toBe(true);
    expect(payload).toMatch(/^[A-Za-z0-9_-]{27}$/); // no symbol left for a link rewriter to touch
    expect(Buffer.from(payload, "base64url").toString("utf8")).toBe(CODE);
    const html = renderLetterHtml(TH_EN, opts("TH+EN"));
    expect(html.split(`href="${link}"`).length - 1).toBe(2); // Thai and English steps
    expect(html).not.toContain('href="https://alpha.yomumi.moe"');
    expect(renderLetterHtml(EN, { ...opts("EN"), code: "" })).toContain('href="https://alpha.yomumi.moe"');
  });

  test("turns section lines, bullets and steps into headings and lists", () => {
    const html = renderLetterHtml(EN, opts("EN"));
    expect(html).toContain(">About Yomumi</h2>");
    expect(html).toContain(">How to join</h2>");
    expect(html).toMatch(/<ul[^>]*><li[^>]*>Available now: web novels and webtoons\.<\/li>/);
    expect(html).toMatch(/<ol[^>]*><li[^>]*>Open <a href="https:\/\/alpha\.yomumi\.moe\/#invite=[A-Za-z0-9_-]{27}"/);
    expect(html).not.toContain(">Dear Example Studio,</h2>");
    expect(html).toContain('<html lang="en">');
  });

  test("links full URLs and e-mail addresses only, without nesting links", () => {
    const html = renderLetterHtml(EN, opts("EN"));
    expect(html).toContain('<a href="mailto:official@yomumi.moe"');
    expect(html).toContain('<a href="https://yomumi.moe/signup/"');
    expect(html).not.toMatch(/<a [^>]*>[^<]*<a /);
    expect(linkify("see yomumi.moe.")).toBe("see yomumi.moe."); // a bare domain stays text
    expect(html.split("<a ").length - 1).toBe(3); // alpha, signup, mailto: nothing Brevo need not track
  });

  test("Japanese: greeting stays a paragraph, the section mark becomes a heading, signature is bold", () => {
    const html = renderLetterHtml(JA, opts("JA"));
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain("株式会社サンプル<br>ご担当者様");
    expect(html).not.toContain(">株式会社サンプル</h2>");
    expect(html).toContain(">ご参加の手順</h2>");
    expect(html).not.toContain("■");
    expect(html).toContain(">招待コード</p>");
    expect(html).toMatch(/<strong[^>]*>Chollasith Laewongnil（Lumi）<\/strong><br>Yomumi 創業者/);
  });

  test("Thai with English: both code boxes and the English divider", () => {
    const html = renderLetterHtml(TH_EN, opts("TH+EN"));
    expect(codesInHtml(html)).toEqual([CODE, CODE]);
    expect(html).toContain(">รหัสเชิญ</p>");
    expect(html).toMatch(/text-transform:uppercase;[^>]*>English version<\/p>/);
    expect(html).toContain('<html lang="th">');
  });

  test("without a logo source it falls back to a text wordmark and references no image", () => {
    const html = renderLetterHtml(EN, { code: CODE, subject: "Invitation", lang: "EN" });
    expect(html).not.toContain("<img");
    expect(html).toContain(">YOMUMI</span>");
  });

  test("never leaves placeholders, scripts or unescaped markup from the text", () => {
    const html = renderLetterHtml(`${EN}\n\n<script>alert(1)</script> {{NAME}}`, opts("EN"));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("MIME with an inline logo", () => {
  const base: BrevoPayload = {
    sender: { email: "official@yomumi.moe", name: "Lumi, Yomumi" },
    replyTo: { email: "support-drafter@yomumi.moe" },
    to: [{ email: "someone@example.com", name: "Someone" }],
    subject: "Invitation",
    textContent: "plain",
    htmlContent: `<img src="cid:${LOGO_CID}">`,
    attachment: [{ name: "a.pdf", content: Buffer.from("pdf").toString("base64") }],
  };
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");

  test("wraps the HTML and the logo in multipart/related inside the alternative part", () => {
    const mime = buildMime({ ...base, inlineImages: [{ cid: LOGO_CID, name: "yomumi-logo.png", contentType: "image/png", content: png }] }, "<id@yomumi.moe>");
    const alt = mime.indexOf("multipart/alternative");
    const rel = mime.indexOf("multipart/related");
    const att = mime.indexOf('filename="a.pdf"');
    expect(alt).toBeGreaterThan(0);
    expect(rel).toBeGreaterThan(alt);
    expect(att).toBeGreaterThan(rel);
    expect(mime).toContain(`Content-ID: <${LOGO_CID}>`);
    expect(mime).toContain('Content-Disposition: inline; filename="yomumi-logo.png"');
  });

  test("without inline images the structure is unchanged", () => {
    const mime = buildMime(base, "<id@yomumi.moe>");
    expect(mime).not.toContain("multipart/related");
  });

  test("refuses an image the HTML does not use, or a bad content id", () => {
    expect(() => buildMime({ ...base, htmlContent: "<p>no logo</p>", inlineImages: [{ cid: LOGO_CID, name: "x.png", contentType: "image/png", content: png }] }, "<id@y>")).toThrow();
    expect(() => buildMime({ ...base, inlineImages: [{ cid: "bad cid>", name: "x.png", contentType: "image/png", content: png }] }, "<id@y>")).toThrow();
    expect(() => buildMime({ ...base, inlineImages: [{ cid: LOGO_CID, name: "x.svg", contentType: "image/svg+xml", content: png }] }, "<id@y>")).toThrow();
  });
});
