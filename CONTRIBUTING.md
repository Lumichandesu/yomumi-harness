# Contributing

Small, reproducible changes are welcome. This repo is the evidence layer for Bun and Node test-runner reports, plus reference snapshots of two harness tools. It is not a host for private platform tooling. Keep fixtures synthetic and remove any private filenames, secrets, customer data, or raw production reports from contributions.

## Before asking for review

1. State the decision the reviewer needs. If the request could mean different things, use the [Reframe checklist](docs/guide/12-reframe.md) to pick the problem from actual evidence. Link the existing behavior or add a minimal fixture and the expected verdict.
2. Run `cargo test --locked` and `cargo build --release --locked` from the repository root. Changes that alter output or exits need an explicit compatibility note and a targeted case. For runner behavior, reproduce the [first real Bun run](docs/guide/01-first-run.md) or the [detail-cap regression](docs/guide/10-bounded-summaries.md).
3. For a change under `harness/`, run `bun test tests` in `harness/agent-dispatch` or `bun test` in `harness/free-llm`; `cargo test` does not cover them. Those folders are snapshots of tools maintained elsewhere: read [what these copies are](harness/README.md#what-these-copies-are) first.
4. For measurement claims, use the [measurement guide](docs/guide/03-measurement.md). Include the scope and denominator. A failing or skipped check is evidence, not permission to loosen the gate.
5. Report what passed, what remains unverified, and whether fixture data or real Bun output produced the result. Keep changes reversible and do not claim production coverage from this repo.

Use an issue or PR to propose changes. A security problem is the exception: report it as [SECURITY.md](SECURITY.md) describes, not in a public issue. Start with the expected outcome and how to test it; a short diff with a useful verification receipt is easier to review than a large rewrite.
