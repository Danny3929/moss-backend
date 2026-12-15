# Kill switch: closes the public tester door, stops the private owner door, and stops the server.
$tail = 'C:\Program Files\Tailscale\tailscale.exe'
Remove-Item "$PSScriptRoot\data\public.json" -ErrorAction SilentlyContinue
& $tail funnel --https=10000 off
& $tail serve --https=443 off
Get-CimInstance Win32_Process -Filter "name='node.exe'" | Where-Object { $_.CommandLine -match 'server\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host "Moss Remote stopped (public + private)."
