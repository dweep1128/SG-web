<#
Registers the BUSY -> website sync in Windows Task Scheduler.
  <Prefix>-delta  every 1 min        stock + items whose price/details changed
  <Prefix>-full   10:30 and 19:30    re-reads every item (safety net)
Both: a run still going means the next one is not started, hard stop after 5 min, runs on battery too.
The sync's own lock file also keeps delta and full from overlapping each other.

On the BUSY PC (PowerShell as Administrator, in the sync folder):
  powershell -ExecutionPolicy Bypass -File .\register-tasks.ps1
    -> runs whether anyone is logged on or not (S4U: no password stored; it only needs the internet).
Temporary use on another PC that can reach BUSY:
  powershell -ExecutionPolicy Bypass -File .\register-tasks.ps1 -Prefix SKT-sync-TEMP -WorkDir D:\SG-web -LoggedOnOnly
Remove:
  Get-ScheduledTask -TaskName "<Prefix>-*" | Unregister-ScheduledTask -Confirm:$false
#>
param(
  [string]$Prefix = "SKT-sync",
  [string]$WorkDir = $PSScriptRoot,
  [switch]$LoggedOnOnly
)
$ErrorActionPreference = "Stop"

$node = (Get-Command node).Source
if (-not (Test-Path (Join-Path $WorkDir "scripts\busy-sync\index.mjs"))) { throw "No sync in $WorkDir. Pass -WorkDir <sync folder>." }
if (-not (Test-Path (Join-Path $WorkDir ".env"))) { throw "No .env in $WorkDir. Copy .env.example to .env and fill it in first." }

$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5) `
  -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$user = "$env:USERDOMAIN\$env:USERNAME"
$logon = if ($LoggedOnOnly) { "Interactive" } else { "S4U" }
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType $logon -RunLevel Limited

function Register-Sync([string]$job, $triggers) {
  $nodeArgs = "scripts\busy-sync\index.mjs $job --live"
  # A logged-on task would flash a console window every minute; conhost --headless runs node without one.
  $action = if ($LoggedOnOnly) {
    New-ScheduledTaskAction -Execute "conhost.exe" -Argument "--headless `"$node`" $nodeArgs" -WorkingDirectory $WorkDir
  } else {
    New-ScheduledTaskAction -Execute $node -Argument $nodeArgs -WorkingDirectory $WorkDir
  }
  Register-ScheduledTask -TaskName "$Prefix-$job" -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Force | Out-Null
  "registered $Prefix-$job ($logon)"
}

# No -RepetitionDuration = repeat indefinitely.
Register-Sync "delta" @(New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1))
Register-Sync "full" @((New-ScheduledTaskTrigger -Daily -At "10:30"), (New-ScheduledTaskTrigger -Daily -At "19:30"))
