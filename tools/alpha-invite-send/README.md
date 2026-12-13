# Alpha invite send (local only)

Local Bun + TypeScript tool for the Alpha invite email. The scheduled slot is 07:00 JST (Asia/Tokyo); the send date is set at registration. It is **not** part of yomumi-platform and is **not** deployed. Product Marketer runs the real send. Agents do not.

Lives on LumiPC under a harness worktree at `tools/alpha-invite-send/`. After merge it will be `D:\Projects\yomumi-harness\tools\alpha-invite-send\`. The Task Scheduler task `Yomumi-Alpha-Invite-Send-2026-12-03` is **registered and Disabled**. Do not enable it, re-register it, or change its current registration in this change. The existing registration still points at the older worktree wrapper (hard-coded confirm-count 35) and would stay wrong until a later, explicit re-registration with `-ConfirmCount` from the new manifest.

## Secret rules

- **Never** open, read, print, log, or write `D:\Projects\Knowledge\Yomumi Alpha Codes.md` except through this tool at runtime. The tool **never writes** that file. Agents must not `stat`, `grep`, or dump it.
- The default `--codes-file` is that path. Pass a different path in tests.
- A real send requires an explicit `--smtp` or `--live-api` (or a localhost `--api-base`). With neither, the tool fails closed and does not fall back to the live SMTP relay. `--smtp` uses Brevo SMTP (`smtp-relay.brevo.com:587` STARTTLS) and the LumiPC DPAPI credentials file. The key is decrypted in-process as the current Windows user, only on an SMTP real send or `--preflight-smtp`, and is never printed, logged, or persisted. `--preflight-smtp` checks that the file exists and decrypts (no values, no network). HTTP `--live-api` accepts `BREVO_API_KEY` or `--brevo-key-file` / `BREVO_API_KEY_FILE`. This tool does not search for a key.
- Logs and stdout show only counts and the assignment-file path + count. The idempotency file stores `sha256(email+code)` and Brevo `messageId` only. Never log a code, the key, or a raw API error body (HTTP status and Brevo `code` only).
- The assignment file (`--assignment-file`) is the only place codes are written. It is gitignored. Agents do not read it; print only its path and count.
- Test with fake codes, a fake key, and `@example.com` recipients only. `--api-base` and `--smtp-host` are allowed only for localhost. Tests use a local SMTP stub, never the real relay.

## What it sends

- Only rows in `manifest/send-manifest.csv` with `channel=email` and `send_state=CHECK then send`. The file has no `sendable` column. There is **no hard-coded list size**. `--send` and `--dry-run` require `--confirm-count`, which must exactly equal that computed sendable count or the tool **fails closed**.
- Subject and draft body from each row; `{{NAME}}` from the manifest; `{{INVITE_CODE}}` from one unused code.
- That row's PDFs, after every attachment matches both `pdf/SHA256SUMS.txt` and the QA hash file passed as `--qa-hashes`. The check is generic (filename + SHA-256). The current v5 package uses `hashes/qa-v5-pdf-sha256.txt` (copied from the v5 package; PDFs were unchanged in v5). For a later package, pass that package's QA hash file; do not assume a `qa-v5-*` filename.
- From `official@yomumi.moe`. Reply-To is `support-drafter@yomumi.moe` (confirmed).
- Throttle: default 4000 ms between real sends (`--throttle-ms`).
- Stops on the first Brevo error. No blind retry. Re-runs skip anyone already in the idempotency log.

## Manifest columns (current package, also used for a v6 file)

The tool reads these existing columns and does not guess a new v6 schema:

- Required: `id`, `name`, `channel`, `address`, `attachments`, `subject`, `draft`, `send_state`
- Optional (carried through, not used for the sendable filter): `group`, `language`
- Sendable filter: `channel=email` **and** `send_state=CHECK then send` (exact strings after trim)
- Attachments: `file + file` lists, resolved under the package `pdf/` directory
- Draft pointer: a path under the package, as in the current manifest

If a later manifest differs, these would need code changes (do not guess ahead of the file):

- A `sendable` column, or different `send_state` / `channel` values
- Renamed, missing, or extra required columns
- A new attachment syntax, draft-pointer format, or PDFs not listed in `pdf/SHA256SUMS.txt` / the QA hash file
- New body placeholders besides `{{NAME}}` and `{{INVITE_CODE}}`
- A different codes-label mapping (today: the label's first token equals the manifest `id`)

## Modes

`--print-sendable-count --manifest <csv>` prints only the sendable row count and exits. Use this when registering the task or setting `-ConfirmCount`.

`--dry-run --test-to <addr> --confirm-count <n>` validates every sendable render, then sends **one** rendered sample (the first row) to that address only. It never sends to a list address in this mode.

`--send --confirm-count <n>` requires explicit `--smtp` (Brevo SMTP relay) or `--live-api` (HTTP API, needs a key), or a localhost `--api-base`. With none of those flags, the tool fails closed (no live SMTP and no live HTTP). `--smtp-host` alone is not enough. `<n>` must exactly equal the manifest sendable count. `--dry-run` does **not** write the send idempotency ledger, so a later `--send` on the same `--idempotency-file` still delivers to every sendable row.

## Product Marketer: real-send command

From the tool directory. Pass `--smtp` explicitly for the Brevo SMTP relay (preflight the DPAPI creds file first). To use the HTTP API instead, pass `--live-api` and set `BREVO_API_KEY` or `BREVO_API_KEY_FILE`. First print the sendable count from the manifest you will send, then pass that number as `--confirm-count`:

```powershell
& "$env:USERPROFILE\.bun\bin\bun.exe" --no-env-file run src/cli.ts --print-sendable-count --manifest "<PACKAGE>\manifest\send-manifest.csv"

& "$env:USERPROFILE\.bun\bin\bun.exe" --no-env-file run src/cli.ts --send --confirm-count <n> --smtp `
  --manifest "<PACKAGE>\manifest\send-manifest.csv" `
  --package-dir "<PACKAGE>" `
  --codes-file "D:\Projects\Knowledge\Yomumi Alpha Codes.md" `
  --assignment-file "D:\Projects\.tmp\alpha-invite-assignment.json" `
  --idempotency-file "D:\Projects\.tmp\alpha-invite-idempotency.jsonl" `
  --qa-hashes "<TOOL>\hashes\qa-v5-pdf-sha256.txt" `
  --throttle-ms 4000
```

Point `--qa-hashes` at the current package's QA hash file (the v5 filename above is only an example of the present package). Use `--brevo-key-file <path>` instead of the env var if you prefer. A `--dry-run --test-to <your addr> --confirm-count <n>` may use the same `--idempotency-file` as the real send; dry-run will not mark anyone as already sent.

The wrapper `scripts/run-real-send.ps1` requires `-ConfirmCount` and passes it through. `-PrintSendableCount` prints the count and exits without sending.

## Masked codes probe

```powershell
bun --no-env-file run src/probe-cli.ts --codes-file "D:\Projects\Knowledge\Yomumi Alpha Codes.md"
```

Read-only. Prints section headings, layouts, masked codes (letters=`X`, digits=`#`), and used/unused/total counts. It refuses to print if a code escapes the mask. Lumi approved a run on the real file (09:51, via Lumine). The parser was adapted after that probe. Do not dry-run with real codes from this change.

## Task Scheduler (registered, Disabled)

The task `Yomumi-Alpha-Invite-Send-2026-12-03` is already registered and **Disabled**. **Do not enable it, re-register it, or change that registration here.**

`scripts/Register-AlphaInviteSendTask.ps1` can create that task for 07:00 JST (Asia/Tokyo). LumiPC is `SE Asia Standard Time` (UTC+7), so the trigger `StartBoundary` is written as `yyyy-MM-ddT07:00:00+09:00` (05:00 local). `-StartAt` is required and is the send date. The script **disables** the task. It does not embed the key. It now requires `-ConfirmCount` (compute it with `--print-sendable-count` / `-PrintSendableCount`). Only run the register script later, when someone explicitly intends to replace the current registration.

```powershell
powershell -File scripts\Register-AlphaInviteSendTask.ps1 `
  -ToolDir '<TOOL>' -PackageDir '<PACKAGE>' `
  -AssignmentFile 'D:\Projects\.tmp\alpha-invite-assignment.json' `
  -IdempotencyFile 'D:\Projects\.tmp\alpha-invite-idempotency.jsonl' `
  -QaHashes '<TOOL>\hashes\qa-v5-pdf-sha256.txt' `
  -ConfirmCount <n>

# After CEO go (and only after the registration points at this wrapper with the right count):
Enable-ScheduledTask -TaskName 'Yomumi-Alpha-Invite-Send-2026-12-03'
```

## Tests

```bash
bun test
```

Fake data only, plus a localhost Brevo stub. Covers fail-closed cases, confirm-count matching a 35-row and a 10-row fixture, `--print-sendable-count`, idempotent re-run, stop-on-error, and log redaction. Tests never reach `api.brevo.com`.

## Open questions

- Reply-To is confirmed as `support-drafter@yomumi.moe`. Sender remains `official@yomumi.moe`.
- The codes parser understands common markdown (lists, tables, fenced blocks, used/unused markers) and fails closed when a code's status is unclear. After the approved masked probe of the vault file: it is a table with columns label, group, code, status, expires. Status is `active` (available for that label) or `revoked` (no code). Codes are 20 characters and may include punctuation; the whole code cell is used (not tokenized). When a label column is present, codes are matched to the manifest id (the label's first token), not taken from a free pool.

## Waves (v6)

Sendable still means `channel=email` and `send_state=CHECK then send`. A `wave` column, when present, uses exact values such as `W1 2026-12-03 07:00 BKK` and `W2 2026-12-04 07:00 BKK`. `--wave` accepts that exact cell, or the short form `W1` / `W2` / `1` / `2`. `--print-sendable-count --wave W1` prints that wave's count. An unknown or empty wave fails closed. `--confirm-count` must equal the selected wave's sendable count.

`--max-per-run` defaults to 300 (the Brevo free daily cap) and fails closed before sending if the selected set is larger.

Draft pointers may resolve under `packageDir/manifest/` as well as `src/`. A suffix `+ scope line (KO)` (or ES, FR, PT-BR, or any language listed in `email-templates.md`) appends that line after the EN scope paragraph.

Gmail addresses are deduped after lowercase; `gmail.com` / `googlemail.com` dots and +tags are stripped. Duplicates are reported as counts only.

The register script takes a wave, a start date/time, a task name, `--confirm-count`, and the shared idempotency ledger, and always leaves the task Disabled. Do not run it as part of this change.

A prepared, not-run issuance runbook is `scripts/issue-shortfall-runbook.ps1`.
