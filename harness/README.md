# Yomumi Harness tools: agent dispatcher and free-tier offload source code

This folder holds the source code of two parts of the Yomumi Harness, our multi-agent AI coding harness for one developer PC: [`agent-dispatch`](agent-dispatch/README.md), the dispatcher that hands sub-tasks to Claude Code, Codex, Antigravity, Hermes and Cursor, and [`free-llm`](free-llm/README.md), the free-tier LLM offload with a local refusal check. Both are Bun/TypeScript, MIT licensed with the rest of the repository, and documented in [the harness system docs](../docs/system/README.md).

| Folder | What it is | Tests |
| --- | --- | --- |
| [`agent-dispatch/`](agent-dispatch/README.md) | CLI and stdio MCP server: plan preview, routing by difficulty and capability, failover on quota errors, worktree per writer, Markdown task files, crash recovery with explicit re-queue, peer hand-offs, a machine-wide run cap. | `bun test tests` (109 tests in 14 files, fake agent, no quota) |
| [`free-llm/`](free-llm/README.md) | One CLI (`freellm.ts`) and its modules: refuse sensitive text locally, then try free providers within a budget, then a local model. Also a managed local `llama-server` route and a CI receipt reader. | `bun test` (32 tests in 9 files; needs no API key and no local model) |

## What these copies are

- **Snapshots, not the live tools.** They were first copied from our private checkouts on 2026-11-27 and refreshed on 2026-12-11, each time cleaned of machine paths, product names and private test data. Two dispatcher changes followed on 2026-12-13 and 2026-12-14 (adaptive task-list scans, fail-closed worktree cleanup); the [changelog](../CHANGELOG.md) lists them. Our live copies keep changing; these are updated only when we publish again.
- **Reference code.** They run (the dispatcher's tests pass on Windows 11 with Bun 1.4.5; on 2026-12-14 both suites also passed on Linux with Bun 1.4.4, which exercises the fake agent and temporary folders, not the real agent CLIs), but they encode our rules: the preamble's hard limits, the routing table, the weekly budget threshold and the time zone. Read and adapt them before you use them.
- **Not included:** the code-mode MCP gateway (several of its connectors touch private product systems), a profile-sync script, and our registration backups and run logs.

The Rust CLI at the repository root (`yomumi-evidence`) is separate and does not depend on anything here. `cargo test` does not run these tests; run `bun test tests` inside `agent-dispatch/` and `bun test` inside `free-llm/`.
