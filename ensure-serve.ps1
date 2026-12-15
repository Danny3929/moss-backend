# Self-repair: keep the tailnet address pointed at Moss Remote (8788).
# Another service (e.g. OpenClaw gateway) can overwrite `tailscale serve`; this puts it back.
$tail = 'C:\Program Files\Tailscale\tailscale.exe'
$status = & $tail serve status 2>&1 | Out-String
if ($status -notmatch '127\.0\.0\.1:8788' -or $status -match '127\.0\.0\.1:18789') {
  if (-not (Get-NetTCPConnection -State Listen -LocalPort 8788 -ErrorAction SilentlyContinue)) {
    Start-Process -FilePath node -ArgumentList 'server.js' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
  }
  & $tail serve --bg --https=443 8788 | Out-Null
  Add-Content "$PSScriptRoot\ensure-serve.log" "$(Get-Date -Format s) serve was wrong, reset to 8788"
}
