# One-time setup, run elevated. Creates a scheduled task that starts Moss with highest
# privileges (no UAC prompt afterwards), a desktop shortcut that runs it, and restarts Tailscale.
$ErrorActionPreference = 'Stop'
$exe = Join-Path $env:USERPROFILE '.openclaw\workspace\moss-chat\dist\Moss-win32-x64\Moss.exe'
if (-not (Test-Path $exe)) { throw "Moss.exe not found: $exe" }

$action    = New-ScheduledTaskAction -Execute $exe -WorkingDirectory (Split-Path $exe)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
$settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'MossAdmin' -Action $action -Principal $principal -Settings $settings -Force | Out-Null

$ws = New-Object -ComObject WScript.Shell
$desk = [Environment]::GetFolderPath('Desktop')
$lnk = $ws.CreateShortcut("$desk\Moss (Admin).lnk")
$lnk.TargetPath = "$env:WINDIR\System32\schtasks.exe"
$lnk.Arguments = '/run /tn MossAdmin'
$lnk.IconLocation = "$exe,0"
$lnk.WindowStyle = 7
$lnk.Save()

Restart-Service Tailscale -ErrorAction Continue
Start-Sleep 12
tailscale status | Select-Object -First 4
Write-Host 'Done. Close Moss, then start it from the "Moss (Admin)" desktop shortcut.'
Start-Sleep 8
