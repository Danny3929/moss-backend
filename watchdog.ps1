# Keeps the Moss Remote phone server alive: if nothing listens on port 8788, start it again.
# Run every minute by the scheduled task "MossRemoteWatchdog". Does nothing when the server is up.
$root = $PSScriptRoot
$log  = Join-Path $root 'logs\watchdog.log'
if (Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue) { exit 0 }
Start-Sleep -Seconds 5   # give a deliberate restart (restart-server.ps1) time to bring it back itself
if (Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue) { exit 0 }
"$(Get-Date -Format s) port 8788 was down, starting server" | Add-Content $log
& (Join-Path $root 'start-private.ps1') *>> $log
