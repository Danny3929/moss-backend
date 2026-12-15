# Closes the PUBLIC tester door immediately (the owner door on your phone keeps working).
$root = $PSScriptRoot
$tail = 'C:\Program Files\Tailscale\tailscale.exe'
Remove-Item "$root\data\public.json" -ErrorAction SilentlyContinue
& $tail funnel --https=10000 off
Write-Host "Public testing is CLOSED."
