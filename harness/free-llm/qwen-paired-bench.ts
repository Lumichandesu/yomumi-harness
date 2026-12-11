import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

export const cases = Object.freeze([
  ["th-rounding", "ราคาชิ้นละ 129 บาท สั่ง 7 ชิ้น ลด 15% แล้วบวกส่ง 49 บาท ตอบจำนวนเงินทศนิยมสองตำแหน่งเท่านั้น", "816.55"],
  ["en-acl", "Deny overrides allow. Ana belongs to reader and suspended; reader allows download; suspended denies it. Reply exactly ALLOW or DENY.", "DENY"],
  ["ja-order", "AはBの直後、CはAより前、DはCの直前。4つの文字を順番に、空白なしで答えてください。", "DCBA"],
  ["th-evidence", "บันทึกมีคำว่า build success แต่ไม่มีผล unit test ระบุว่าผ่านหรือตกไม่ได้ ให้ตอบ PASS, FAIL หรือ UNKNOWN เท่านั้น", "UNKNOWN"],
  ["en-arithmetic", "Starting at 17, repeat twice: triple the value then subtract 4. Divide the result by 5. Reply with the number only.", "27.4"],
  ["ja-evidence", "注文は完了、返金申請は受付済みだが入金は未確認。返金状態だけを PENDING または SETTLED で答えてください。", "PENDING"],
].map((c) => Object.freeze(c)));
export const repeat = 3;
const arms = ["baseline", "candidate"] as const;
export type Arm = (typeof arms)[number];
export type Probe = (arm: Arm, prompt: string) => Promise<{ text: string; outputTokens?: number }>;
export const specHash = createHash("sha256").update(JSON.stringify({
  cases, repeat, settings: { temperature: [0.2, 0.1], seed: 42, maxTokens: 800, thinking: false, cachePrompt: false }, rule: "all exact after trim; all observations; candidate p50 <= 95% baseline and p95 <= baseline; no promotion automatically"
})).digest("hex");

export async function compareQwen(probe: Probe, now = () => performance.now()) {
  const rows: { id: string; arm: Arm; round: number; status: "correct"|"wrong"|"error"; ms: number; outputTokens: number|null }[] = [];
  for (let round = 0; round < repeat; round++) {
    for (const [i, [id, prompt, expected]] of cases.entries()) {
      const order = (round + i) % 2 === 0 ? arms : [...arms].reverse();
      for (const arm of order) {
        const start = now();
        try {
          const result = await probe(arm, prompt);
          const tokens = result.outputTokens;
          rows.push({ id, arm, round, status: result.text.trim() === expected ? "correct" : "wrong",
            ms: now() - start, outputTokens: typeof tokens === "number" && Number.isSafeInteger(tokens) && tokens >= 0 ? tokens : null });
        } catch {
          rows.push({ id, arm, round, status: "error", ms: now() - start, outputTokens: null });
        }
      }
    }
  }
  const summary = (arm: Arm) => {
    const group = rows.filter(r => r.arm === arm);
    const times = group.map(r => r.ms).sort((a,b)=>a-b);
    const middle = Math.floor(times.length / 2);
    const p50 = times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2;
    const p95 = times[Math.ceil(times.length * .95) - 1];
    return { correct: group.filter(r=>r.status==="correct").length, wrong: group.filter(r=>r.status==="wrong").length,
      errors: group.filter(r=>r.status==="error").length, total: group.length, p50, p95 };
  };
  const baseline = summary("baseline"), candidate = summary("candidate");
  const accuracyGate = baseline.correct === baseline.total && candidate.correct === candidate.total;
  const speedGate = accuracyGate && baseline.p50 > 0 && candidate.p50 <= .95 * baseline.p50 && candidate.p95 <= baseline.p95;
  return { specHash, baseline, candidate, accuracyGate, speedGate, rows };
}
