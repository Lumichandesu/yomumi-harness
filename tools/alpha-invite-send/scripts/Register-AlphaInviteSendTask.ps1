# Registers an Alpha invite send task as DISABLED.
# Do not enable this task here. Does not embed, search for, or print keys.
# The registered action runs scripts/run-real-send.ps1, which always passes --smtp or --live-api explicitly
# (SMTP + DPAPI preflight unless BREVO_API_KEY / BREVO_API_KEY_FILE is set).
# Always pass a wave, a start date, a unique task name, and the shared idempotency ledger.
# Scheduled slot: 07:00 JST (Asia/Tokyo, UTC+9). LumiPC is SE Asia Standard Time (UTC+7),
# so the trigger StartBoundary is written with an explicit offset: yyyy-MM-ddT07:00:00+09:00
# (= 05:00 local). -StartAt is required and is the send date (yyyy-MM-dd) or that full
# JST instant. A missing offset with a different time, or any other offset, fails closed.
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
#     -StartAt '2026-12-03' `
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
  [Parameter(Mandatory = $true)][string]$StartAt,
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
# PowerShell parses the task action, so escape backtick first, then $ and " (backtick is the
# PowerShell escape character; \" is not). Keep in sync with quoteTaskArg in src/task-args.ts.
function Quote-TaskArg([string]$Value) {
  if ($null -eq $Value) { $Value = '' }
  $escaped = $Value.Replace('`', '``').Replace('$', '`$').Replace('"', '`"')
  if ($Value -eq '' -or $Value -match '[\s"`$]') {
    return '"' + $escaped + '"'
  }
  return $Value
}

# 07:00 JST (UTC+9) as an explicit-offset StartBoundary. Keep in sync with src/jst-boundary.ts.
function Get-Jst0700Boundary([string]$Value) {
  $s = $Value.Trim()
  $m = [regex]::Match($s, '^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$')
  if (-not $m.Success) {
    throw 'StartAt must be yyyy-MM-dd, or yyyy-MM-ddT07:00:00+09:00 (07:00 JST)'
  }
  $y = [int]$m.Groups[1].Value
  $mo = [int]$m.Groups[2].Value
  $d = [int]$m.Groups[3].Value
  try {
    $null = [datetime]::new($y, $mo, $d)
  } catch {
    throw 'StartAt has an invalid calendar date'
  }
  $off = $m.Groups[7].Value
  if ($off -and $off -notin @('+09:00', '+0900', '+09')) {
    throw 'StartAt offset must be +09:00 (JST); refusing a different offset'
  }
  if ($m.Groups[4].Success) {
    $ss = $m.Groups[6].Value
    if ($m.Groups[4].Value -ne '07' -or $m.Groups[5].Value -ne '00' -or ($ss -and $ss -ne '00')) {
      throw 'scheduled slot is fixed at 07:00 JST; pass the date only or 07:00:00+09:00'
    }
  }
  return ('{0}-{1}-{2}T07:00:00+09:00' -f $m.Groups[1].Value, $m.Groups[2].Value, $m.Groups[3].Value)
}

$boundary = Get-Jst0700Boundary $StartAt
# Create the trigger, then overwrite StartBoundary so Task Scheduler stores the JST offset
# instead of interpreting an unqualified time as LumiPC local (UTC+7).
$trigger = New-ScheduledTaskTrigger -Once -At ([datetime]'2000-01-01T00:00:00')
$trigger.StartBoundary = $boundary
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
Write-Output "start: $boundary (07:00 JST; 05:00 on LumiPC local UTC+7)"
Write-Output "wave: $Wave"
Write-Output "wrapper: $wrapper"
if ($state -ne 'Disabled') { throw "Expected Disabled, got $state" }
