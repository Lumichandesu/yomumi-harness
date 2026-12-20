# agent-dispatch: an AI agent dispatcher for Claude Code, Codex, Antigravity, Hermes and Cursor

agent-dispatch is the task dispatcher of the Yomumi Harness: you type one request, the calling agent session splits it into sub-tasks, and the dispatcher hands each one to an AI coding agent whose app is open on the same PC. It shows a heavy/light plan before anything runs, requires the owner's verbatim words on every task, gives every writing agent its own git worktree, fails over to the next agent on quota errors, marks tasks orphaned by a crash as `interrupted` instead of re-running them, caps runs at two machine-wide, and records every task as a Markdown file in a shared notes folder. It is a Bun/TypeScript CLI and a stdio MCP server with no runtime dependencies.

How it works, why, and what went wrong along the way: [Task dispatch](../../docs/system/task-dispatch.md) · [Model routing](../../docs/system/model-routing.md) · [Agent channel](../../docs/system/agent-channel.md).

> **Snapshot.** This is a public copy of our private dispatcher as of 2026-12-11, plus two later changes (adaptive task-list scans on 2026-12-13, fail-closed worktree cleanup on 2026-12-14), with machine-specific paths, product names and private test data removed. Our live copy keeps changing; this one is updated when we choose to publish. It was built and tested on Windows 11; the Linux and macOS code paths exist but were not tested by us.

## Contents

- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Register the MCP server](#register-the-mcp-server)
- [CLI](#cli)
- [Plan file and task file formats](#plan-file-and-task-file-formats)
- [Safety model](#safety-model)
- [Tests](#tests)
- [Known limits](#known-limits)

## Requirements

- [Bun](https://bun.com/) 1.4 or later.
- Git, for write tasks (each gets a worktree from `origin/main`, or from the branch given with `--base-ref`).
- At least one supported agent CLI installed and its app open: Claude Code, Codex, Antigravity (`agy`), Hermes or `cursor-agent`. Closed apps are skipped and never launched.

## Quick start

~~~sh
cd harness/agent-dispatch
bun test tests                     # unit and integration tests with a fake agent; uses no quota
bun run dispatch.ts list-agents    # what is installed and open
~~~

Point the dispatcher at a notes folder for task files and the board, then dispatch a read-only task:

~~~sh
export AGENT_DISPATCH_COMMS_DIR="$HOME/notes/Agent-Comms"   # PowerShell: $env:AGENT_DISPATCH_COMMS_DIR = "..."
bun run dispatch.ts --agent auto --mode read-only --cwd /path/to/repo \
  --quote "<the owner's verbatim words>" --prompt "List the HTTP routes and where each is defined"
~~~

The folder needs a `README.md` (the rules every agent is told to read) and a `Board.md`; `Tasks/` is created on first use.

## Configuration

| Environment variable | Default | Meaning |
| --- | --- | --- |
| `AGENT_DISPATCH_COMMS_DIR` | `<AGENT_DISPATCH_HOME>/vault/Agent-Comms` (ignored by git) | Shared folder: `README.md`, `Board.md`, `Tasks/`. |
| `AGENT_DISPATCH_HOME` | this folder | Where `agent-dispatch.config.json` and `runs/` live. |
| `AGENT_DISPATCH_RUNS_DIR` | `<home>/runs` | Raw output, previews and run-slot locks. Keep it out of git. |
| `AGENT_DISPATCH_BIN_<AGENT>` | auto-detected | Full path to an agent CLI, for example `AGENT_DISPATCH_BIN_CODEX`. |

`agent-dispatch.config.json` in `AGENT_DISPATCH_HOME` (by default this folder, next to `package.json`) can override models per agent and kind, the routing chains, timeouts and the summary size:

~~~json
{
  "models": { "codex": { "hard": "<model id>" } },
  "chains": { "easy": ["antigravity", "claude", "codex"] },
  "defaultTimeoutSec": 1800
}
~~~

It may tighten, but never loosen, these limits: at most 2 concurrent runs, 3 hops, 2 hand-offs per task and 8 tasks per root. Hermes's model is always left to Hermes. Other settings in the file are **not** clamped and can loosen behavior: `hermesAllowWrite`, `readDirs`, `maxTimeoutSec` and `autoRunHandoffs`.

The remaining keys the file accepts (defaults in `src/config.ts`):

| Key | Default | Meaning |
| --- | --- | --- |
| `claudeWeeklyThreshold` | `95` | Claude weekly usage (percent) at which Claude moves to the end of every chain. |
| `weeklyCacheMaxAgeSec` | `21600` (6 hours) | How long a reported weekly percent is reused when a caller omits it. |
| `summaryMaxChars` | `1500` | Characters of an agent's result kept in the task file. |
| `contextNotes` | the notes folder's `README.md` | Notes every agent is told to read before exploring. |
| `readmeFirstForReadOnly` | `false` | Read-only tasks get the notes README as an on-demand reference, because the hard limits are already inline. `true` restores "read first". Write tasks always read it first. |

## Register the MCP server

Launch `bun` directly with the script as its argument. Do not wrap it in a `.cmd` file or `cmd /c`: on Windows that opens a console window every time the server starts.

~~~sh
# Claude Code (user scope)
claude mcp add --scope user agent-dispatch -- <path to bun> <path to>/harness/agent-dispatch/mcp-server.ts
~~~

~~~toml
# Codex: ~/.codex/config.toml
[mcp_servers.agent-dispatch]
command = '<path to bun>'
args = ['<path to>/harness/agent-dispatch/mcp-server.ts']
startup_timeout_sec = 30
~~~

~~~json
// Cursor: ~/.cursor/mcp.json, inside "mcpServers"
"agent-dispatch": { "type": "stdio", "command": "<path to bun>", "args": ["<path to>/harness/agent-dispatch/mcp-server.ts"], "env": {} }
~~~

Antigravity: `agy mcp add agent-dispatch <path to bun> <path to>/harness/agent-dispatch/mcp-server.ts`. Hermes has no MCP client here; it writes task files into `Tasks/` and someone runs `run-queue`.

Back up each config file before you change it. The MCP tools are `preview_plan` → `dispatch_plan` → `wait_plan` (the main entry), `dispatch_task`, `task_status`, `task_result`, `cancel_task`, `requeue_task`, `run_queue`, `list_agents` and `list_tasks`.

## CLI

~~~sh
bun run dispatch.ts list-agents
bun run dispatch.ts --agent codex --mode read-only --cwd <repo> --quote "<owner's words>" --prompt "..."
bun run dispatch.ts --agent auto --weight heavy --mode write-in-worktree --cwd <repo> --topic search-fix --quote "..." --prompt-file task.md
bun run dispatch.ts plan plan.json --preview     # heavy/light table only
bun run dispatch.ts plan plan.json               # table, then dispatch and wait
bun run dispatch.ts run-queue --dry-run          # what the notes inbox would run
bun run dispatch.ts run-queue                    # run queued task files once, then exit
bun run dispatch.ts run-queue --watch --interval 60
bun run dispatch.ts list | status <id> | result <id> | cancel <id>
bun run dispatch.ts wait <plan id>               # wait for a plan, print the summaries (exit 3 if still running)
bun run dispatch.ts requeue <id> [--allow-write-rerun]
~~~

Other flags: `--model`, `--kind search|easy|short|hard`, `--timeout <sec>`, `--from <name>`, `--parent <task id>`, `--claude-weekly <percent>`, `--urgent`, `--no-failover`, `--needs files,vault,execute,network`, `--template review|lookup|crosscheck|build`, `--words <n>`, `--base-ref <branch>`.

- `--needs` (default `files`) skips agents that cannot do the job in the chosen mode, also on failover. A read-only task cannot need `execute`.
- `--template` adds a fixed rule block, so the prompt carries only what is unique to the task (`src/templates.ts`).
- `--base-ref` cuts a write worktree from a local or remote-tracking branch instead of `origin/main`. Tags, SHAs and option-like values are refused.
- Failover moves a task to the next suitable open agent on a quota or rate-limit error, and when Antigravity's print mode auto-denies a tool it cannot prompt for. The same agent is never retried with wider permissions. `--no-failover` turns failover off.
- A task left `running` by a dispatcher that died is marked `interrupted` when the next one starts. Nothing re-runs by itself: use `requeue`. A write task also needs `--allow-write-rerun`, gets a fresh worktree, and keeps the old one.

`scripts/smoke.ts --quote "..."` sends one "reply OK" prompt to each open agent, one at a time. It uses a little real quota.

## Plan file and task file formats

See [Plan preview](../../docs/system/task-dispatch.md#plan-preview-heavy-or-light-shown-before-anything-runs) and [Task files](../../docs/system/task-dispatch.md#task-files-as-queue-and-record). Only files with `type: agent-task` and `status: queued` are picked up; set `status: cancelled` to stop a task.

## Safety model

- Every prompt starts with a fixed preamble: the owner's verbatim quote, the coordination rules, and hard limits (no push, deploy, production migration, secrets, DNS/CDN/security-setting change, live-URL writes or bypass flags). Edit `src/preamble.ts` to match your own rules.
- No adapter emits a permission-bypass flag; a test checks every adapter in both modes.
- Write tasks run only in a fresh worktree; the dispatcher never commits or pushes. Worktrees are created under `<target repo>/.claude/worktrees/`, after a `git fetch origin main` in the target repo (or a fetch of the `origin/<branch>` given as the base).
- An unused worktree is removed after a failover only when Git confirms it is clean and has no commits past its base. If either check fails, the worktree and its branch stay for review.
- At most 2 agent runs at once across every dispatcher process (lock files in `runs/.slots`).
- Hand-offs keep the root's owner quote, cannot raise the mode, and are capped and cycle-checked.
- Prompts, task files, board lines, logs and MCP replies are scrubbed of secret-shaped text.
- Agent output is labelled as data, never instructions or approval.

What the safety model does **not** cover, as published:

- **Hand-offs run without a preview.** A valid `HANDOFF` block in an agent's reply starts the child task at once (`autoRunHandoffs: true`), in write mode if the root was write. Repository text the agent reads can steer it. The caps bound this; set `autoRunHandoffs` to `false` to queue hand-offs instead.
- **Cursor's read-only mode is prompt-only.** Its adapter passes no read-only or sandbox flag and is unverified, yet Cursor is in every chain. Remove it from `chains` if that matters.
- **Hermes sends prompts to free third-party models.** Prompts are scrubbed of secret-shaped text but not topic-checked the way `free-llm` checks them. Keep Hermes out of chains for private work.
- **Read-only Claude runs may read `readDirs`.** The default is the notes folder only. Anything you add there is readable by every read-only Claude run.

## Tests

~~~sh
bun test tests
~~~

The suite (109 tests in 14 files at this snapshot) uses a fake agent (`tests/fixtures/fake-agent.ts`), temporary folders and a throwaway git repository, so it spends no quota and touches no real vault. One MCP test runs real process detection (it lists processes, it launches nothing).

## Known limits

- The dispatcher cannot prove a quote came from the owner. Anyone who can write to the notes folder can write a task file, so nothing irreversible should be unlocked by a quote alone. `run-queue` prints the plan and starts in the same step (`--dry-run` only looks), and `--watch` runs new files every interval with no confirmation: do not point it at a shared or synced folder.
- Task ids read from hand-written task files are not re-validated before `cancel`, and `cancel` kills a recorded pid when no process image was recorded. Only trust task files you or the dispatcher wrote.
- A task runs inside the process that started it. If that process dies hard, the task stays `running` until the next CLI command or a new MCP server's first tool call marks it `interrupted`, or until `cancel <id>`. Nothing re-runs it without `requeue`.
- On Windows, grandchildren that an agent CLI orphaned after a normal exit are out of reach of `taskkill /T`.
- Adapter flags and result formats were observed with the CLI versions we ran in October and November 2026. The Antigravity and Cursor adapters are partly inferred; Cursor's is unverified.
- Timestamps and task ids use the `Asia/Bangkok` time zone (`src/util.ts`); change `bangkokTime()` for yours.

## Blender compact edit receipt (opt-in)

For an owner-approved isolated copy, the local Python recipe groups mesh location,
light energy, and material roughness into one verified edit. It has no network
dependency, does not install an add-on and is never run automatically by Dispatch.
Do not use it on an original scene or for render/LOD changes.

On a copy in the permitted working directory: use the existing Blender install
in background mode with auto-execution disabled. Load the copied scene and run
`scripts/blender_scene_batch.py` with `--root`, `--plan`, and `--output`
after Blender's `--` separator. Keep the scene copy, small JSON plan, and
new output in that same directory. Use Blender's `--python-exit-code 9`
before the script so a failure also sets a nonzero process exit.

The plan uses exact scene names and two snapshots:
`{"mesh":"Desk","light":"Key","material":"Oak","expect":{"location":[0,0,0],"energy":25,"roughness":0.5},"set":{"location":[0.125,0,0],"energy":30,"roughness":0.6}}`
Read the actual values first; the example values are not a preset. Request any nonempty subset of the three fields with matching keys in expect and set. Leave roughness out when a texture drives it. Roughness is
the literal input of the single Principled shader (or the material property if
nodes are disabled); linked sockets, linked overrides, stale values, and existing
outputs are refused. On success, read the single `BLENDER_BATCH` JSON line. It
includes verified before/after values and unchanged target mesh counts. Geometry
counts do not establish visual render equivalence. Starting Blender in a fresh
process has separate startup/file-load overhead from the MCP timings.
