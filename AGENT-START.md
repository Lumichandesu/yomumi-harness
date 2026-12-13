# First read for agents

| Need | Route |
| --- | --- |
| Check a single Bun run | `yomumi-evidence compact REPORT --bun-exit EXIT --expect-file FILE` |
| Check what changed | `yomumi-evidence compare BEFORE AFTER --before-exit EXIT --after-exit EXIT` |
| A vague request could change what we build or what we call a pass | [Reframe the problem first](docs/guide/12-reframe.md) |
| Need an example or stuck on a verdict | [Field guide](docs/guide/README.md) |
| Run one Node test file and verify it in the same invocation | `run-node-scoped`: [Node test runner reports](docs/guide/13-node-junit.md) |
| Check a single Node test-runner report you already have | `yomumi-evidence compact REPORT --node-exit EXIT --node-file FILE --expect-file FILE --expect-tests N` |
| Hand a sub-task to another open agent app | [agent-dispatch quick start](harness/agent-dispatch/README.md#quick-start): preview the plan, show it to the owner, then dispatch |
| Need the whole multi-agent harness: dispatch, routing, budget, agent channel | [Harness system docs](docs/system/README.md) |

Build with `cargo build --release --locked`; use the binary in `target/release/` (with `.exe` on Windows). Capture exits from the actual invocations. Never turn `unverified`, `incomplete`, or a missing verdict into a pass. `matched` only means comparable: inspect the change list. Don't send raw reports to a provider. No automatic engine fallback.
