# Restarts the Moss Remote server (used after server.js edits). Waits first so the chat that asked for it can finish replying.
Start-Sleep -Seconds 60
$pids = Get-NetTCPConnection -State Listen -LocalPort 8788, 8787 -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 3
& "$PSScriptRoot\start-private.ps1"
