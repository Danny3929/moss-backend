# Autostart at login: runs the Moss Remote server and opens the private (tailnet-only) owner door for the phone.
# Does NOT open the public tester funnel (use start-public.ps1 for that).
$root = $PSScriptRoot
$tail = 'C:\Program Files\Tailscale\tailscale.exe'
if (-not (Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue)) {
  Start-Process -FilePath node -ArgumentList 'server.js' -WorkingDirectory $root -WindowStyle Hidden
}
& $tail serve --bg --https=443 8788
