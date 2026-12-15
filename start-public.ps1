# Opens the PUBLIC tester door. Testers' 3-hour windows start at each person's first visit.
# Safe default: nothing is reachable publicly until this runs (the server returns 503 without data\public.json).
$root = $PSScriptRoot
$tail = 'C:\Program Files\Tailscale\tailscale.exe'
New-Item -ItemType Directory -Force "$root\data" | Out-Null
@{ startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } | ConvertTo-Json | Set-Content "$root\data\public.json"
& $tail serve --bg --https=443 8788        # owner door: tailnet-only (your phone)
& $tail funnel --bg --https=10000 8787      # tester door: public internet
& $tail funnel status
Write-Host "`nPublic testing is OPEN. Monitor + links: https://your-host.your-tailnet.ts.net/monitor  (open on your phone)"
