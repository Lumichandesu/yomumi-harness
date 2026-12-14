// One fix round on a failing scoped run: what the agent reads, and how long it waits,
// until it holds both the verdict and the failed tests.
//
// two-step: `run-scoped`, then the tests again with a report of the agent's own, then `detail`.
// one-step: `run-scoped --detail`.
// Usage: bun fix-round.ts [--runs N]
import { encode } from "gpt-tokenizer/encoding/o200k_base";
import { mkdtempSync, rmSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const binary = join(root, "target", "release", process.platform === "win32" ? "yomumi-evidence.exe" : "yomumi-evidence");
const at = process.argv.indexOf("--runs"), runs = at < 0 ? 61 : Number(process.argv[at + 1]);
const work = mkdtempSync(join(tmpdir(), "yomumi-fix-round-"));
const report = join(work, "report.xml");
const tokens = (text: string) => encode(text).length;
const run = (cmd: string[], env: Record<string, string>) => Bun.spawnSync(cmd, { cwd: root, env: { ...process.env, ...env }, stderr: "ignore" }).stdout.toString("utf8").trimEnd();
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
const stat = (ns: number[]) => { ns.sort((a, b) => a - b); return { medianMs: Number((quantile(ns, 0.5) / 1e6).toFixed(4)), p99Ms: Number((quantile(ns, 0.99) / 1e6).toFixed(4)), maxMs: Number((ns[ns.length - 1] / 1e6).toFixed(4)) }; };

const cases = [
  { name: "1 of 2 tests fails", file: "examples/fixture.test.ts", tests: "2", env: { HARNESS_EXAMPLE_QUANTITY: "3" } },
  { name: "10 of 100 tests fail", file: "examples/token-scale.test.ts", tests: "100", env: { HARNESS_TOKEN_SCALE_FAIL: "1" } },
];
try {
  const results = cases.map(({ name, file, tests, env }) => {
    const scoped = [binary, "run-scoped", "--expect-tests", tests, "--expect-file", file];
    const twoStep = () => {
      const summary = run(scoped, env);
      run(["bun", "--no-env-file", "test", "--reporter=junit", `--reporter-outfile=${report}`, `./${file}`], env);
      return [summary, run([binary, "detail", report], env)];
    };
    const oneStep = () => [run([...scoped, "--detail"], env)];
    const time = { twoStep: [] as number[], oneStep: [] as number[] };
    let read = { twoStep: [""], oneStep: [""] };
    for (let i = 0; i < runs; i++) {
      for (const way of i % 2 ? (["oneStep", "twoStep"] as const) : (["twoStep", "oneStep"] as const)) {
        const start = Bun.nanoseconds();
        read[way] = way === "twoStep" ? twoStep() : oneStep();
        time[way].push(Bun.nanoseconds() - start);
      }
    }
    const [summary, page] = read.twoStep.map((text) => JSON.parse(text)), one = JSON.parse(read.oneStep[0]);
    const { detail, ...rest } = one;
    // Same facts either way: the page is the one `detail` prints without the run totals
    // that the summary beside it states, and the rest is the plain summary.
    for (const key of ["schemaVersion", "kind", "tests", "failures", "errors", "skipped"]) delete page[key];
    if (JSON.stringify(detail) !== JSON.stringify(page) || JSON.stringify(rest) !== JSON.stringify(summary)) throw new Error(`the two ways disagree: ${name}`);
    const two = read.twoStep.reduce((sum, text) => sum + tokens(text), 0), single = tokens(read.oneStep[0]);
    const a = stat(time.twoStep), b = stat(time.oneStep);
    return { case: name, twoStep: { commands: 3, testRuns: 2, tokens: two, ...a }, oneStep: { commands: 1, testRuns: 1, tokens: single, ...b },
      fewerTokensPercent: Number((100 * (1 - single / two)).toFixed(4)), fasterMedianPercent: Number((100 * (1 - b.medianMs / a.medianMs)).toFixed(4)), fasterP99Percent: Number((100 * (1 - b.p99Ms / a.p99Ms)).toFixed(4)) };
  });
  console.log(JSON.stringify({ encoding: "o200k_base", tokenizer: "gpt-tokenizer@2.9.0", bun: Bun.version, platform: process.platform, cpu: cpus()[0]?.model, runsPerWay: runs,
    note: "Tokens are the tool results only, not the commands or the rest of a task. Times include starting every process and running the tests.", results }, null, 2));
} finally {
  rmSync(work, { recursive: true, force: true });
}
