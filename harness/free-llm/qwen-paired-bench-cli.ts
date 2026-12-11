import { withLocalModel } from "./local-managed";
import { compareQwen, specHash } from "./qwen-paired-bench";
const system = "Follow the requested response format exactly. Return only the final answer.";
console.log(JSON.stringify({ specHash, status: "starting" }));
try {
  const score = await withLocalModel("primary", "paired-bench", async (complete) => {
    await complete("Reply only READY.", "Ready?", 0.2);
    return compareQwen((arm, prompt) => complete(system, prompt, arm === "baseline" ? 0.2 : 0.1));
  });
  console.log(JSON.stringify({ status: "measured", ...score }));
} catch (error) {
  console.error(JSON.stringify({ status: "not_measured", reason: error instanceof Error ? error.message : "unknown" }));
  process.exitCode = 4;
}
