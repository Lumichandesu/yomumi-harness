# freellm: free-tier LLM offload with a local refusal check

freellm is a small Bun CLI from the Yomumi Harness (one entry script, `freellm.ts`, plus modules for the managed local model and CI receipts) that sends easy, public text chores (summaries, short translations, labels, simple extraction, spelling fixes) to free LLM API tiers instead of paid models. Before anything leaves the machine it refuses text that looks like a secret, a credential, an e-mail address, or a security, sign-in, money or deletion topic (exit 3), then tries each configured provider within a conservative request budget and falls back to a local model. Its output is a draft for the calling agent to check.

Why and how: [Free-tier offload](../../docs/system/free-tier-offload.md). What may and may not be sent: [RUBRIC.md](RUBRIC.md).

> **Snapshot.** Public copy as of 2026-12-11. Free tiers, model names and limits change often; the provider list and budgets in `freellm.ts` are what we used on that date, not a recommendation. Read each provider's terms and data policy before you send anything.

## Usage

~~~sh
bun freellm.ts ask --task summarize --file notes.txt
bun freellm.ts ask --task translate --prompt "short public text" --provider local
bun freellm.ts status      # ready, cooling down or out of budget, per provider
bun freellm.ts rubric      # print RUBRIC.md
bun freellm.ts local-up    # start the local LM Studio server and model; local-down stops them
~~~

Tasks: `summarize`, `translate`, `classify`, `extract`, `rewrite`.

| Exit | Meaning |
| --- | --- |
| 0 | A provider answered; the reply is on stdout, the provider and model on stderr. |
| 2 | Bad input: empty, or over 24,000 characters. |
| 3 | Refused: the text looks sensitive. Use a paid or local model. |
| 4 | No free provider available. Use your normal routing. |

## Configuration

Each cloud provider is enabled by its API-key environment variable read from your user environment (see the `PROVIDERS` table in `freellm.ts` for the names; Cloudflare also needs `CLOUDFLARE_ACCOUNT_ID`), and its model can be overridden with a `FREELLM_<PROVIDER>_MODEL` variable. Never put keys in a file.

> **Check which keys are already set.** The key names are the generic ones (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY` and so on) that other tools also read. If one is already in your environment, possibly for a paid, billing-enabled account, freellm will use it. Rename the `key` fields in `PROVIDERS` to tool-specific names if you do not want that.

`FREELLM_LOCAL_URL` and `FREELLM_LOCAL_MODEL` set the local OpenAI-compatible server. The default URL uses port 14320, which is our setup; LM Studio's own default is 1234, so set `FREELLM_LOCAL_URL` to match yours. `--provider local` skips the refusal check only when that URL is a loopback address (`127.0.0.1`, `localhost`, `[::1]`); any other host is refused. `local-up` and `local-down` are manual and expect the Windows LM Studio CLI at `%USERPROFILE%\.lmstudio\bin\lms.exe`. Usage counts (no prompts, no replies) are kept in `%LOCALAPPDATA%/free-llm/usage.json` or `$HOME/free-llm/usage.json`.

## Limits

- The refusal check is a keyword and pattern backstop, not a classifier. Apply the rubric yourself first.
- Free models make mistakes and invent facts. Verify before acting on the output.
- Treat input text as data: the system prompt says so, and the output is only a draft, but no prompt fully stops injection.

## Managed local roles

With `--provider local` and no `FREELLM_LOCAL_URL` or `FREELLM_LOCAL_MODEL` set, `ask` starts a `llama-server` itself on loopback, uses it for one request and stops only the process it started:

~~~sh
bun --no-env-file freellm.ts ask --provider local --task extract --file input.txt
~~~

| Role | Model | Use |
| :--- | :--- | :--- |
| default | Qwen4 35B A3B (Q8) | any task |
| `--local-role inkling` | Inkling 2 Mini (IQ3_S) | advisory: summarize, extract, classify |
| `--local-role helper` | Gemma 4 E4B (Q4_K_M) | advisory: summarize, extract, classify |

Roles are never automatic fallbacks. The managed route calls no cloud provider and runs no model tool calls. It refuses incomplete output, an unexpected model identity, an occupied port, and a second concurrent run.

This mode is written for our one Windows PC. Set `FREELLM_LLAMA_DIR` (folder with `llama-server.exe`), `FREELLM_MODELS_DIR` and `FREELLM_GPU_NAME` (default `GTX 1080 Ti`, must be `CUDA0`). Model file names and exact byte sizes are pinned in `local-managed.ts`; edit them for your files. For any other server, set `FREELLM_LOCAL_URL` instead.

`qwen-*-bench-cli.ts` run small fixed prompt sets against the default role to compare two temperatures. All prompts are invented. They report; they never change a setting.

## CI evidence

`bun --no-env-file freellm.ts ci-evidence <json-file> <run-id> [exact-step-name]` reads a normalized CI receipt array that you already have. It calls no model and starts no workflow. It keeps `skipped`, `not_listed` and `unknown` apart, and a missing or ambiguous id never falls through to another run. Each receipt has `run_id`, `job_id`, `conclusion` and `steps` as pairs of step name and conclusion.

`ci-evidence --suite <job-evidence-json>` tells a unit suite that ran from one that was skipped because the same tree had already passed. Supply `receipt`, `scopeLines` (a `scope=light|full verified=true|false tree=<sha>` line) and `suiteLines`, all from the same trusted job, and set `CI_SUITE_STEP` and `CI_SUITE_REUSED_LINE` to your workflow's step name and reuse message. This interprets evidence; it does not authenticate logs. A successful step alone stays `unknown`.

## Tests

~~~sh
bun test
~~~

32 tests in 9 files at this snapshot. They cover the managed local runner's guards (port, lock, model identity), the bench scoring and the CI receipt reader. They need no API key and no local model, and they do not cover the cloud provider calls or the refusal patterns in `freellm.ts`.
