# Prepared only. Do not run until the labels CSV row count N is agreed.
# This script does not print codes or environment values.
#
# Expected (v6-final3, if every active vault code matched a sendable id): N = 325.
# A labeled-id comparison on the current vault vs send-manifest-v6.csv found:
#   243 active codes, 13 of them matching sendable ids, 230 matching HOLD/other manifest ids.
#   True shortfall for sendable rows is 555, not 325.
# Stop before a real run unless N is taken from the labels CSV row count.
#
# Labels CSV (gitignored): D:\Projects\.tmp\alpha-shortfall-labels.csv
# Vault note: D:\Projects\Knowledge\Yomumi Alpha Codes.md
# Issuer (from yomumi-platform root): apps/api/scripts/issue-alpha-code.ts
#
# Steps, in order (load DATABASE_URL, ALPHA_ISSUER_ENABLED, ALPHA_CODE_KEY_* in-process; never echo them):
# 1) Create a Neon backup branch of the production DB. Record its name.
# 2) Dry run (does not open the DB or write the note):
#    bun --no-env-file apps/api/scripts/issue-alpha-code.ts --batch "D:\Projects\.tmp\alpha-shortfall-labels.csv" --dry-run --out "D:\Projects\Knowledge\Yomumi Alpha Codes.md" --confirm-count <N> --non-interactive
#    (also requires ALPHA_BATCH_NONINTERACTIVE=1 and the usual issuer env checks)
# 3) Real run, only if the dry run and N match the CSV row count:
#    bun --no-env-file apps/api/scripts/issue-alpha-code.ts --batch "D:\Projects\.tmp\alpha-shortfall-labels.csv" --out "D:\Projects\Knowledge\Yomumi Alpha Codes.md" --confirm-count <N> --non-interactive
# 4) Masked probe of the vault note (counts only). The issuer appends to the note and inserts one alpha_shared_codes row per code. No migration, no deploy, no other tables.
#
param()
Write-Output 'This is a runbook. It does not issue codes. Review the comments and run the steps only after N is confirmed.'
exit 2
