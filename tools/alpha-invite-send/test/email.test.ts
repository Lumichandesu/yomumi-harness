import { describe, expect, test } from "bun:test";
import { matchesWave, normalizeEmail, waveToken } from "../src/email";

describe("normalizeEmail", () => {
  test("lowercases ordinary addresses", () => {
    expect(normalizeEmail("  A.B@Example.COM ")).toBe("a.b@example.com");
  });
  test("strips gmail dots and plus tags, treats googlemail as gmail", () => {
    expect(normalizeEmail("First.Last+tag@GoogleMail.com")).toBe("firstlast@gmail.com");
    expect(normalizeEmail("firstlast@gmail.com")).toBe("firstlast@gmail.com");
  });
});

describe("wave matching", () => {
  const w1 = "W1 2026-12-03 07:00 BKK";
  const w2 = "W2 2026-12-04 07:00 BKK";
  test("accepts the exact cell and short forms W1/W2/1/2", () => {
    expect(waveToken(w1)).toBe("W1");
    expect(matchesWave(w1, w1)).toBe(true);
    expect(matchesWave(w1, "W1")).toBe(true);
    expect(matchesWave(w1, "w1")).toBe(true);
    expect(matchesWave(w1, "1")).toBe(true);
    expect(matchesWave(w2, "W2")).toBe(true);
    expect(matchesWave(w2, "2")).toBe(true);
    expect(matchesWave(w1, "W2")).toBe(false);
    expect(matchesWave(w1, "")).toBe(false);
  });
});
