# Alpha invite send (local only)

Local Bun + TypeScript tool for the 3 Dec 2026 07:00 Asia/Bangkok Alpha invite email. It is **not** part of yomumi-platform and is **not** deployed. Product Marketer runs the real send. Agents do not.

Lives on LumiPC at `D:\Projects\yomumi-harness-wt-alpha-invite-send\tools\alpha-invite-send\` (branch `tools/alpha-invite-send`, draft PR). After merge it will be `D:\Projects\yomumi-harness\tools\alpha-invite-send\`. The Task Scheduler task `Yomumi-Alpha-Invite-Send-2026-12-03` is **registered and Disabled**. Do not enable it until the CEO's go.

## Secret rules

- **Never** open, read, print, log, or write `D:\Projects\Knowledge\Yomumi Alpha Codes.md` except through this tool at runtime. The tool **never writes** that file. Agents must not `stat`, `grep`, or dump it.
- The default `--codes-file` is that path. Pass a different path in tests.
- `BREVO_API_KEY` comes from the environment, or from `--brevo-key-file` / `BREVO_API_KEY_FILE` (a path Product Marketer sets). This tool does not search for the key.
- Logs and stdout show only counts and the assignment-file path + count. The idempotency file stores `sha256(email+code)` and Brevo `messageId` only. Never log a code, the key, or a raw API error body (HTTP status and Brevo `code` only).
- The assignment file (`--assignment-file`) is the only place codes are written. It is gitignored. Agents do not read it; print only its path and count.
- Test with fake codes, a fake key, and `@example.com` recipients only. `--api-base` is allowed only for localhost.

## What it sends

- Only rows in `manifest/send-manifest.csv` with `channel=email` and `send_state=CHECK then send`. The file has no `sendable` column. The tool **fails closed** if that filter is not exactly 35.
- Subject and draft body from each row; `{{NAME}}` from the manifest; `{{INVITE_CODE}}` from one unused code.
- That row's PDFs, after every attachment matches both `pdf/SHA256SUMS.txt` and the QA v5 hash file (`hashes/qa-v5-pdf-sha256.txt`, copied from the v5 package; PDFs were unchanged in v5).
- From `official@yomumi.moe`. Reply-To is `support-drafter@yomumi.moe` (confirmed).
- Throttle: default 4000 ms between real sends (`--throttle-ms`).
- Stops on the first Brevo error. No blind retry. Re-runs skip anyone already in the idempotency log.

## Modes

`--dry-run --test-to <addr>` validates all 35 renders, then sends **one** rendered sample (the first row) to that address only. It never sends to a list address in this mode.

`--send --confirm-count 35 --live-api` is required for a real send (the live Brevo API is opt-in; without `--live-api` or a localhost `--api-base` the tool fails closed and makes no network call). The count must be 35 and must match the manifest. `--dry-run` does **not** write the send idempotency ledger, so a later `--send` on the same `--idempotency-file` still delivers to all 35.

## Product Marketer: real-send command

From the tool directory, with `BREVO_API_KEY` already in the environment (or `BREVO_API_KEY_FILE` set to a path you choose):

```powershell
& "$env:USERPROFILE\.bun\bin\bun.exe" --no-env-file run src/cli.ts --send --confirm-count 35 --live-api `
  --manifest "<PACKAGE>\manifest\send-manifest.csv" `
  --package-dir "<PACKAGE>" `
  --codes-file "D:\Projects\Knowledge\Yomumi Alpha Codes.md" `
  --assignment-file "D:\Projects\.tmp\alpha-invite-assignment.json" `
  --idempotency-file "D:\Projects\.tmp\alpha-invite-idempotency.jsonl" `
  --qa-hashes "<TOOL>\hashes\qa-v5-pdf-sha256.txt" `
  --throttle-ms 4000
```

Use `--brevo-key-file <path>` instead of the env var if you prefer. A `--dry-run --test-to <your addr>` may use the same `--idempotency-file` as the real send; dry-run will not mark anyone as already sent.

## Masked codes probe

```powershell
bun --no-env-file run src/probe-cli.ts --codes-file "D:\Projects\Knowledge\Yomumi Alpha Codes.md"
```

Read-only. Prints section headings, layouts, masked codes (letters=`X`, digits=`#`), and used/unused/total counts. It refuses to print if a code escapes the mask. Lumi approved a run on the real file (09:51, via Lumine). **This has not been run yet: LumiPC was offline.** Run it on LumiPC, then adapt the parser if needed, and re-test with fake data only. Do not dry-run with real codes until that is done.

## Task Scheduler (registered, Disabled)

`scripts/Register-AlphaInviteSendTask.ps1` creates `Yomumi-Alpha-Invite-Send-2026-12-03` for 3 Dec 2026 07:00 Asia/Bangkok (`SE Asia Standard Time`) and **disables** it. It does not embed the key. **Do not enable it** until the CEO's go.

```powershell
powershell -File scripts\Register-AlphaInviteSendTask.ps1 `
  -ToolDir '<TOOL>' -PackageDir '<PACKAGE>' `
  -AssignmentFile 'D:\Projects\.tmp\alpha-invite-assignment.json' `
  -IdempotencyFile 'D:\Projects\.tmp\alpha-invite-idempotency.jsonl' `
  -QaHashes '<TOOL>\hashes\qa-v5-pdf-sha256.txt'

# After CEO go:
Enable-ScheduledTask -TaskName 'Yomumi-Alpha-Invite-Send-2026-12-03'
```

## Tests

```bash
bun test
```

Fake data only, plus a localhost Brevo stub. Covers fail-closed cases, confirm-count, idempotent re-run, stop-on-error, and log redaction.

## Open questions

- Reply-To is confirmed as `support-drafter@yomumi.moe`. Sender remains `official@yomumi.moe`.
- The codes parser understands common markdown (lists, tables, fenced blocks, used/unused markers) and fails closed when a code's status is unclear. After the approved masked probe of the vault file: it is a table with columns label, group, code, status, expires. Status is `active` (available for that label) or `revoked` (no code). Codes are 20 characters and may include punctuation; the whole code cell is used (not tokenized). When a label column is present, codes are matched to the manifest id (the label's first token), not taken from a free pool.
