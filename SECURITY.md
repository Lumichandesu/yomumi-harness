# Security policy

How to report a security problem in this repository, and what we treat as one.

## Report a vulnerability

Do not put the details of a vulnerability in a public issue, pull request or commit message.

1. On GitHub, open this repository's **Security** tab and choose **Report a vulnerability**. The report is private to the maintainers.
2. If that button is not shown, [open an issue](https://github.com/Lumichandesu/yomumi-harness/issues/new) that says only that you have a security report and which part it concerns. Leave the details out; a maintainer will arrange a private channel with you.

This repository does not publish a security e-mail address.

A useful report has:

- the commit you tested, or the snapshot date for code under `harness/`,
- the exact command or tool call, your operating system, and the Bun, Node or Rust version,
- what you expected and what happened,
- the smallest input that shows it.

Use made-up data. Do not send real secrets, tokens, customer data or private test reports; the rule in [CONTRIBUTING.md](CONTRIBUTING.md) applies to security reports too. If you find a real secret committed in this repository, report that privately in the same way.

There is no guaranteed response time and no bug bounty.

## Supported versions

There are no tagged releases. Security fixes go to `main` only; older commits are not patched. The code under `harness/` is a set of snapshots of tools we maintain elsewhere ([what these copies are](harness/README.md#what-these-copies-are)), so a fix there appears in this repository when we publish it.

## What counts

A security problem here is a way to make one of these tools break a safety rule it documents.

| Part | Examples |
| --- | --- |
| `yomumi-evidence` (the Rust CLI) | A report that makes the CLI print a verified pass (exit `0`) for a run it could not verify. A report under the 8 MiB cap that makes it hang or run out of memory. Reading or writing a file it was not given. |
| [`harness/agent-dispatch`](harness/agent-dispatch/README.md#safety-model) | A read-only task that changes files. A write task that changes files outside its worktree, commits or pushes. An adapter that passes a permission-bypass flag, or a retry with wider permissions. A hand-off that raises its mode or passes the caps. Secret-shaped text that reaches a prompt, task file, log or MCP reply unscrubbed. A task field (`base_ref`, a task id, a path) that injects an option or a command. |
| [`harness/free-llm`](harness/free-llm/README.md) | Text the refusal check reports as refused (exit `3`) that is still sent to a provider. `--provider local` accepting a host that is not loopback. The managed local server listening on anything but loopback. An API key printed, logged or written to a file. |
| [`tools/alpha-invite-send`](tools/alpha-invite-send/README.md#secret-rules) | An invite code, a key or a raw API error written to a log or to stdout. A real send without the explicit send flag, or with a count that does not match. A host that is not local accepted where only localhost is allowed. |

## Known limits are not new reports

Each part lists what it does not protect against. Those limits are documented, so please do not report them as vulnerabilities. An idea that narrows one is welcome as a normal issue or pull request.

- Dispatcher: [what the safety model does not cover](harness/agent-dispatch/README.md#safety-model) and its [known limits](harness/agent-dispatch/README.md#known-limits). For example, hand-offs run without a preview, Cursor's read-only mode is prompt-only, Hermes sends prompts to third-party models, and the dispatcher cannot prove that a quote came from the owner.
- Free-tier offload: its [limits](harness/free-llm/README.md#limits). The refusal check is a keyword and pattern backstop, not a classifier, and no prompt fully stops injection.
- Evidence CLI: [scope and privacy](README.md#scope-and-privacy). Paths and hashes in a summary can be sensitive, and the CLI cannot establish that two reports came from the same code or environment.

## Out of scope

- The Yomumi product and its website. This repository is a shareable part of Yomumi, not the product, and this page covers this repository only.
- The code-mode gateway, which is not published.
- The agent CLIs, model providers and local model servers these tools call. Report those to their vendors.
- A vulnerability in a dependency, unless the way this repository uses it is what makes it exploitable.

## If you run these tools

- Read the dispatcher's [safety model](harness/agent-dispatch/README.md#safety-model) before you allow write tasks, and start with read-only tasks.
- Do not point `run-queue --watch` at a shared or synced folder: anyone who can write a task file there can start a task.
- Keep API keys in your user environment, never in a file, and read [RUBRIC.md](harness/free-llm/RUBRIC.md) before you send text to a free provider.
- Keep raw test reports local and share the compact summary instead.
