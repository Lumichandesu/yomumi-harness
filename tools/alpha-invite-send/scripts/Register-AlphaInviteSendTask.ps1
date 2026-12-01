# Registers an Alpha invite send task as DISABLED.
# Do not enable this task here. Does not embed, search for, or print keys.
# The registered action runs scripts/run-real-send.ps1, which always passes --smtp or --live-api explicitly
# (SMTP + DPAPI preflight unless BREVO_API_KEY / BREVO_API_KEY_FILE is set).
# Always pass a wave, a start date/time, a unique task name, and the shared idempotency ledger.
# Do not run this script unless you intend to add or replace a registration.
# Existing Disabled registrations must stay as-is until a later, explicit re-registration.
#
# Compute ConfirmCount first:
#   powershell -File scripts\run-real-send.ps1 -PrintSendableCount -Wave 'W1 2026-12-03 07:00 BKK' ...
#
# Usage (not run by this change):
#   powershell -File scripts\Register-AlphaInviteSendTask.ps1 `
#     -ToolDir '<TOOL>' -PackageDir '<PACKAGE>' `
#     -AssignmentFile 'D:\Projects\.tmp\alpha-invite-assignment.json' `
#     -IdempotencyFile 'D:\Projects\.tmp\alpha-invite-idempotency.jsonl' `
#     -QaHashes '<TOOL>\hashes\qa-v5-pdf-sha256.txt' `
#     -ConfirmCount 284 `
#     -TaskName 'Yomumi-Alpha-Invite-Send-2026-12-03' `
#     -StartAt '2026-12-03T07:00:00' `
#     -Wave 'W1 2026-12-03 07:00 BKK'

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ToolDir,
  [Parameter(Mandatory = $true)][string]$PackageDir,
  [Parameter(Mandatory = $true)][string]$AssignmentFile,
  [Parameter(Mandatory = $true)][string]$IdempotencyFile,
  [Parameter(Mandatory = $true)][string]$QaHashes,
  [Parameter(Mandatory = $true)][int]$ConfirmCount,
  [Parameter(Mandatory = $true)][string]$TaskName,
  [Parameter(Mandatory = $true)][datetime]$StartAt,
  [Parameter(Mandatory = $true)][string]$Wave,
  [string]$CodesFile = 'D:\Projects\Knowledge\Yomumi Alpha Codes.md',
  [string]$Manifest = '',
  [string]$BunExe = '',
  [int]$ThrottleMs = 4000,
  [int]$MaxPerRun = 300
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($ConfirmCount -lt 1) { throw 'ConfirmCount must be a positive integer equal to the selected wave sendable count' }
if (-not $Wave.Trim()) { throw 'Wave is required' }
if (-not $Manifest) { $Manifest = Join-Path $PackageDir 'manifest\send-manifest.csv' }
if (-not $BunExe) { $BunExe = Join-Path $env:USERPROFILE '.bun\bin\bun.exe' }

foreach ($p in @($ToolDir, $PackageDir, $Manifest, $QaHashes, $BunExe)) {
  if (-not (Test-Path -LiteralPath $p)) { throw "Required path not found: $p" }
}

$wrapper = Join-Path $ToolDir 'scripts\run-real-send.ps1'
if (-not (Test-Path -LiteralPath $wrapper)) { throw "Wrapper not found: $wrapper" }

# Quote every argument so wave cells and paths with spaces (e.g. Yomumi Alpha Codes.md) survive.
# Keep in sync with quoteTaskArg in src/task-args.ts.
function Quote-TaskArg([string]$Value) {
  if ($null -eq $Value) { $Value = '' }
  if ($Value -eq '' -or $Value -match '[\s"]') {
    return '"' + ($Value -replace '"', '\"') + '"'
  }
  return $Value
}

# SE Asia Standard Time is UTC+7 year-round (Bangkok).
$trigger = New-ScheduledTaskTrigger -Once -At $StartAt
$trigger.Enabled = $true

$argList = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass',
  '-File', $wrapper,
  '-ToolDir', $ToolDir,
  '-PackageDir', $PackageDir,
  '-Manifest', $Manifest,
  '-CodesFile', $CodesFile,
  '-AssignmentFile', $AssignmentFile,
  '-IdempotencyFile', $IdempotencyFile,
  '-QaHashes', $QaHashes,
  '-BunExe', $BunExe,
  '-ThrottleMs', "$ThrottleMs",
  '-MaxPerRun', "$MaxPerRun",
  '-ConfirmCount', "$ConfirmCount",
  '-Wave', $Wave
) | ForEach-Object { Quote-TaskArg $_ }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($argList -join ' ') -WorkingDirectory $ToolDir
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Disable-ScheduledTask -TaskName $TaskName | Out-Null

$state = (Get-ScheduledTask -TaskName $TaskName).State
Write-Output "task: $TaskName"
Write-Output "state: $state"
Write-Output "start: $StartAt Asia/Bangkok (SE Asia Standard Time)"
Write-Output "wave: $Wave"
Write-Output "wrapper: $wrapper"
if ($state -ne 'Disabled') { throw "Expected Disabled, got $state" }
