# Registers the 3 Dec 2026 07:00 Asia/Bangkok Alpha invite send task as DISABLED.
# Do not enable this task here. Does not embed, search for, or print BREVO_API_KEY.
# The action reads the key at runtime from the user environment or BREVO_API_KEY_FILE.
#
# Enable later (Product Marketer / after CEO go):
#   Enable-ScheduledTask -TaskName 'Yomumi-Alpha-Invite-Send-2026-12-03'
# Disable:
#   Disable-ScheduledTask -TaskName 'Yomumi-Alpha-Invite-Send-2026-12-03'
#
# Usage (from an elevated or task-creating PowerShell, after paths exist):
#   powershell -File scripts\Register-AlphaInviteSendTask.ps1 `
#     -ToolDir 'D:\Projects\yomumi-harness\tools\alpha-invite-send' `
#     -PackageDir 'D:\Projects\...' `
#     -AssignmentFile 'D:\Projects\.tmp\alpha-invite-assignment.json' `
#     -IdempotencyFile 'D:\Projects\.tmp\alpha-invite-idempotency.jsonl' `
#     -QaHashes 'D:\Projects\yomumi-harness\tools\alpha-invite-send\hashes\qa-v5-pdf-sha256.txt'

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$ToolDir,
  [Parameter(Mandatory = $true)][string]$PackageDir,
  [Parameter(Mandatory = $true)][string]$AssignmentFile,
  [Parameter(Mandatory = $true)][string]$IdempotencyFile,
  [Parameter(Mandatory = $true)][string]$QaHashes,
  [string]$CodesFile = 'D:\Projects\Knowledge\Yomumi Alpha Codes.md',
  [string]$TaskName = 'Yomumi-Alpha-Invite-Send-2026-12-03',
  [string]$Manifest = '',
  [string]$BunExe = '',
  [int]$ThrottleMs = 4000
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (-not $Manifest) { $Manifest = Join-Path $PackageDir 'manifest\send-manifest.csv' }
if (-not $BunExe) { $BunExe = Join-Path $env:USERPROFILE '.bun\bin\bun.exe' }

foreach ($p in @($ToolDir, $PackageDir, $Manifest, $QaHashes, $BunExe)) {
  if (-not (Test-Path -LiteralPath $p)) {
    throw "Required path not found: $p"
  }
}

$wrapper = Join-Path $ToolDir 'scripts\run-real-send.ps1'
if (-not (Test-Path -LiteralPath $wrapper)) {
  throw "Wrapper not found: $wrapper"
}

# SE Asia Standard Time is UTC+7 year-round (Bangkok).
$trigger = New-ScheduledTaskTrigger -Once -At ([datetime]'2026-12-03T07:00:00')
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
  '-ThrottleMs', "$ThrottleMs"
)

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ($argList -join ' ') -WorkingDirectory $ToolDir
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
# Run as the current user, whether or not they are logged on, without storing a key in the task.
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
Disable-ScheduledTask -TaskName $TaskName | Out-Null

$state = (Get-ScheduledTask -TaskName $TaskName).State
Write-Output "task: $TaskName"
Write-Output "state: $state"
Write-Output "start: 2026-12-03 07:00 Asia/Bangkok (SE Asia Standard Time)"
Write-Output "wrapper: $wrapper"
if ($state -ne 'Disabled') {
  throw "Expected Disabled, got $state"
}
