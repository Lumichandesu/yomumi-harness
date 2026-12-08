import { describe, expect, test } from "bun:test";
import { renderText, assertNoBracketPlaceholders } from "../src/drafts";

describe("leftover bracketed placeholders", () => {
  test("fails closed on [Companies only] in the template", () => {
    expect(() => renderText("Hello {{NAME}}\n[Companies only]\nCode: {{INVITE_CODE}}", "Ada", "FAKE-CODE-0001")).toThrow(
      /leftover bracketed placeholder \[Companies only\]/,
    );
  });

  test("fails closed on other [bracketed] placeholders", () => {
    expect(() => assertNoBracketPlaceholders("Dear [Company],")).toThrow(/leftover bracketed placeholder \[Company\]/);
  });

  test("allows a rendered body with no bracketed placeholders", () => {
    const out = renderText("Hello {{NAME}}, code={{INVITE_CODE}}.", "Ada", "FAKE-CODE-0001");
    expect(out).toBe("Hello Ada, code=FAKE-CODE-0001.");
  });

  test("does not treat brackets inside the substituted code as a leftover placeholder", () => {
    const out = renderText("Hello {{NAME}}, code={{INVITE_CODE}}.", "Ada", "FAKE[CODE]0001-XX");
    expect(out).toContain("FAKE[CODE]0001-XX");
  });
});
