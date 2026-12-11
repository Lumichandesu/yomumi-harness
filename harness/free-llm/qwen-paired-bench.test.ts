import { expect, test } from "bun:test";
import { cases, compareQwen } from "./qwen-paired-bench";
const expected = new Map(cases.map(([, prompt, answer]) => [prompt, answer]));
test("records all paired observations and compares median and p95", async () => {
  let clock = 0;
  const result = await compareQwen(async (arm, prompt) => {
    clock += arm === "baseline" ? 100 : 93;
    return { text: expected.get(prompt)!, outputTokens: 3 };
  }, () => clock);
  expect(result.rows).toHaveLength(36);
  expect(result.baseline).toEqual({ correct:18, wrong:0, errors:0, total:18,p50:100,p95:100 });
  expect(result.candidate.p50).toBe(93);
  expect(result.speedGate).toBe(true);
});
test("fast errors and wrong answers cannot win", async () => {
  let clock = 0, n = 0;
  const result = await compareQwen(async (arm,prompt) => {
    clock += arm === "baseline" ? 100 : 1;
    if (arm === "candidate" && n++ === 0) throw Error("timeout");
    if (arm === "candidate" && n === 2) return {text:"wrong"};
    return {text:expected.get(prompt)!};
  }, () => clock);
  expect(result.candidate.correct).toBe(16);
  expect(result.candidate.errors).toBe(1);
  expect(result.candidate.wrong).toBe(1);
  expect(result.accuracyGate).toBe(false);
  expect(result.speedGate).toBe(false);
  expect(result.rows.every(r=>r.outputTokens===null)).toBe(true);
});
