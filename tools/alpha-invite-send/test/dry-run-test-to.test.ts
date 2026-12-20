import { describe, expect, test } from "bun:test";
import { baseArgs, runCli, workdir, KEY } from "./helpers";

describe("dry-run --test-to", () => {
  test("dry-run without --test-to fails closed", async () => {
    const wd = await workdir();
    const r = await runCli(baseArgs(wd, ["--dry-run"]), { BREVO_API_KEY: KEY });
    expect(r.exit).toBe(1);
    expect(r.stderr).toMatch(/--dry-run requires --test-to/);
  });
});
