import { describe, expect, test } from "bun:test";
import { renderText } from "../src/drafts";

describe("renderText", () => {
  test("substitutes name and code when the code contains JS replacement patterns", () => {
    const code = "FAKE$&INV$'ITE$$-XX";
    const out = renderText("Hello {{NAME}}, code={{INVITE_CODE}}.", "Ada", code);
    expect(out).toBe("Hello Ada, code=FAKE$&INV$'ITE$$-XX.");
    expect(out).not.toContain("{{INVITE_CODE}}");
    expect(out).not.toContain("{{NAME}}");
  });
});
