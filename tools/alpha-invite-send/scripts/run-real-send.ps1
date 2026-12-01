# Real-send wrapper for the scheduled task. Does not print the key or any invite code.
# Reads BREVO_API_KEY from the process environment, or from the file path in BREVO_API_KEY_FILE
# (set by Product Marketer). This script never searches for a key.

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ToolDir,
  [Parameter(Mandatory = $true)][string]$PackageDir,
  [Parameter(Mandatory = $true)][string]$Manifest,
  [Parameter(Mandatory = $true)][string]$CodesFile,
  [Parameter(Mandatory = $true)][string]$AssignmentFile,
  [Parameter(Mandatory = $true)][string]$IdempotencyFile,
  [Parameter(Mandatory = $true)][string]$QaHashes,
  [Parameter(Mandatory = $true)][string]$BunExe,
  [int]$ThrottleMs = 4000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$keyFile = $env:BREVO_API_KEY_FILE
$hasEnvKey = -not [string]::IsNullOrWhiteSpace($env:BREVO_API_KEY)
if (-not $hasEnvKey -and [string]::IsNullOrWhiteSpace($keyFile)) {
  throw 'missing BREVO_API_KEY (or BREVO_API_KEY_FILE)'
}

$sendArgs = @(
  '--no-env-file', 'run', (Join-Path $ToolDir 'src\cli.ts'),
  '--send', '--confirm-count', '35', '--live-api',
  '--manifest', $Manifest,
  '--package-dir', $PackageDir,
  '--codes-file', $CodesFile,
  '--assignment-file', $AssignmentFile,
  '--idempotency-file', $IdempotencyFile,
  '--qa-hashes', $QaHashes,
  '--throttle-ms', "$ThrottleMs"
)
if (-not $hasEnvKey) {
  $sendArgs += @('--brevo-key-file', $keyFile)
}

Set-Location -LiteralPath $ToolDir
& $BunExe @sendArgs
exit $LASTEXITCODE
