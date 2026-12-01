# Real-send wrapper for the scheduled task. Does not print the key or any invite code.
# Always passes an explicit transport flag: --smtp (DPAPI credentials preflight, no values printed)
# or --live-api if BREVO_API_KEY or BREVO_API_KEY_FILE is set. Never relies on implicit SMTP.
# This script never searches for or prints a key.
#
# -ConfirmCount is required for a real send and is passed through to --confirm-count.
# It must exactly equal the selected wave's sendable count (channel=email and send_state='CHECK then send').
# Compute that count first with -PrintSendableCount (optionally with -Wave).
# Do not hard-code a list size. This script does not re-register or enable the scheduled task.

[CmdletBinding(DefaultParameterSetName = 'Send')]
param(
  [Parameter(Mandatory = $true)][string]$ToolDir,
  [Parameter(Mandatory = $true)][string]$PackageDir,
  [Parameter(Mandatory = $true)][string]$Manifest,
  [Parameter(Mandatory = $true)][string]$CodesFile,
  [Parameter(Mandatory = $true)][string]$AssignmentFile,
  [Parameter(Mandatory = $true)][string]$IdempotencyFile,
  [Parameter(Mandatory = $true)][string]$QaHashes,
  [Parameter(Mandatory = $true)][string]$BunExe,
  [int]$ThrottleMs = 4000,
  [int]$MaxPerRun = 300,
  [string]$Wave = '',
  [Parameter(ParameterSetName = 'Send', Mandatory = $true)][int]$ConfirmCount,
  [Parameter(ParameterSetName = 'Print')][switch]$PrintSendableCount
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Set-Location -LiteralPath $ToolDir

$printArgs = @('--no-env-file', 'run', (Join-Path $ToolDir 'src\cli.ts'), '--print-sendable-count', '--manifest', $Manifest)
if ($Wave) { $printArgs += @('--wave', $Wave) }

if ($PrintSendableCount) {
  & $BunExe @printArgs
  exit $LASTEXITCODE
}

if ($ConfirmCount -lt 1) {
  throw 'ConfirmCount must be a positive integer equal to the selected wave sendable count'
}

$keyFile = $env:BREVO_API_KEY_FILE
$hasEnvKey = -not [string]::IsNullOrWhiteSpace($env:BREVO_API_KEY)
$useSmtp = -not $hasEnvKey -and [string]::IsNullOrWhiteSpace($keyFile)

if ($useSmtp) {
  & $BunExe @('--no-env-file', 'run', (Join-Path $ToolDir 'src\cli.ts'), '--preflight-smtp')
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$sendArgs = @(
  '--no-env-file', 'run', (Join-Path $ToolDir 'src\cli.ts'),
  '--send', '--confirm-count', "$ConfirmCount",
  '--manifest', $Manifest,
  '--package-dir', $PackageDir,
  '--codes-file', $CodesFile,
  '--assignment-file', $AssignmentFile,
  '--idempotency-file', $IdempotencyFile,
  '--qa-hashes', $QaHashes,
  '--throttle-ms', "$ThrottleMs",
  '--max-per-run', "$MaxPerRun"
)
if ($useSmtp) { $sendArgs += @('--smtp') } else { $sendArgs += @('--live-api') }
if ($Wave) { $sendArgs += @('--wave', $Wave) }
if (-not $useSmtp -and -not $hasEnvKey) { $sendArgs += @('--brevo-key-file', $keyFile) }

& $BunExe @sendArgs
exit $LASTEXITCODE
