# Changelog

## Unreleased

### Added

- `compact` and `compare` read JUnit XML from Node's built-in test runner, with `--node-exit` and `--node-file`. Node 22 reports name no test file, so scope is the caller's declaration of one file per report, and a scoped verdict also requires `--expect-tests`. Run durations keep their source text and compare at 0.0001 ms without floating point. Bun checks and Bun output are unchanged. See [Node test runner reports](docs/guide/13-node-junit.md).

- `run-node-scoped` runs one Node test file, captures its exit and reports in the same invocation, and returns a scoped verdict only when the file event, test totals, JUnit totals and exit agree. See [Node test runner reports](docs/guide/13-node-junit.md).

### Harness snapshots (2026-12-13 and 2026-12-14)

- `agent-dispatch`: preserve a worktree when Git cannot verify its status or exact base; never treat an error as a clean result.
- `agent-dispatch`: list tasks without a separate stat for every regular note; defer reading Markdown sections into task objects on large lists. Small lists use the full parser, and edits are visible on the next request without an answer cache.

### Harness snapshots (2026-12-11)

- `agent-dispatch`: `wait_plan` replaces polling; `requeue_task` and the `interrupted` status recover from a dead dispatcher; `needs` routes by what an agent can do in a mode; task templates, word limits and `base_ref`; smaller replies and prompts; a task cancelled while it waits for a slot never starts.
- `agent-dispatch`: read-only Claude runs may search and fetch the web, and write-mode Claude runs may execute a short list of test and build commands.
- `agent-dispatch`: opt-in Blender guidance and a receipt script for one verified scene edit on a copy.
- `free-llm`: managed loopback model roles, read-only CI evidence commands, and small fixed prompt sets for comparing local model settings.

### Documentation

- README: who the harness is for and how to start, with the dispatcher quick start next to the evidence CLI. The Thai and Japanese landing pages carry the same opening.
- Docs brought in line with the code on `main`: Node test-runner support is named wherever the evidence CLI is described; the dispatcher pages cover `wait_plan`, `requeue_task`, the `interrupted` status, `needs`, templates, `base_ref`, failover on a headless tool denial and the fail-closed worktree cleanup; the harness READMEs give the current test counts (109 and 32) and snapshot dates. The plan example no longer sends a file task to Hermes, which has no file access. No code changed.
- [SECURITY.md](SECURITY.md): how to report a vulnerability privately, what counts as one for each part, which documented limits are not new reports, and what is out of scope.
- The three landing pages link to [yomumi.moe](https://yomumi.moe).
- Source snapshots of the harness [task dispatcher](harness/agent-dispatch/README.md) and [free-tier offload](harness/free-llm/README.md) under `harness/` (Bun/TypeScript, first published 2026-11-27, cleaned of machine paths and private test data). They are separate from the Rust CLI and do not change it.
- [Harness system docs](docs/system/README.md): how the wider Yomumi Harness runs several AI coding agents on one PC (task dispatch, model routing, weekly token budget, free-tier offload, agent channel, code-mode MCP gateway, evidence-first verification, machine load, crash recovery), with a glossary, FAQ, category comparison and an architecture diagram. Documentation only; no CLI behavior changed.
- Thai and Japanese landing pages ([README.th.md](README.th.md), [README.ja.md](README.ja.md)) and a social preview image ([docs/assets/social-preview.png](docs/assets/social-preview.png)).

### Fixed

- Validate nested Bun `describe` suite totals bottom-up, avoiding false rejections on valid nested reports.

- Disable Bun's automatic `.env` loading in `run-scoped`; the command also continues to clear `BUN_OPTIONS`.
- Bound `run-scoped` to a 300-second default Bun deadline. An expired run is unverified and never uses the partial report.

- Reject reports whose declared top-level suite counts disagree with their testcase rows, even when the overall totals match.

- Treat missing or blank testcase names as incomplete evidence in both commands, rather than allowing a scoped pass for unidentifiable rows.

- Reject repeated runner exit flags in Rust compact and compare instead of silently using the last value.

- Keep new regressions in the capped default comparison list ahead of fixes and changed failures. Retained rows stay in report order; totals, verdicts, and exit codes are unchanged.

- Treat explicit Bun JUnit retry markers (`flakyFailure`, `rerunFailure`) as incomplete evidence instead of ignoring them. Both commands stop with exit 2 even when the runner's final exit is 0. Plain reports keep their existing behavior.
- Reports from a runner that discards retry history cannot be checked for retries from XML alone. See [Retry limitations](docs/guide/04-reference.md#retries).

### Changed

- Rust is the sole supported CLI and verification path; the old comparator is accessible in Git history for the recorded benchmark.

### Added
- `run-scoped --baseline REPORT` requires the same test identities and execution counts as the trusted full Bun JUnit report.
- `run-scoped` invokes local Bun, captures its exit and a fresh JUnit report, and verifies the explicitly expected files and test count in one Rust command.
- Scoped `compact --expect-tests N` can reject missing rows (such as a Bun `.only` run) when a trusted full-run count is known.
- Rust `compare --summary-only` emits complete category counts and report hashes without per-test rows. Default output and exit codes are unchanged.
- Rust `compare --diagnostics` adds a fixed reason code to incomplete comparisons without exposing report paths or changing default output.
- Built-in help for `compact` and `compare`, including scope inputs and exit meanings. Normal invocations still return JSON.

- [No-Bun replay](examples/replay/README.md), [local review integration](docs/guide/08-integrate.md), and [examples where the failure total doesn't move](docs/guide/09-equal-counts.md).
