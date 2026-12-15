# start / stop / status for a background dev server, tracking the REAL listening process (not the npx wrapper).
# Usage: pwsh server-ctl.ps1 start <name> <port> <workdir> <command...>
#        pwsh server-ctl.ps1 stop <name>      (kills the whole process tree, then checks the port is free)
#        pwsh server-ctl.ps1 status [name]
# State lives in %TEMP%\moss-servers\<name>.json. Refuses to touch port 8788 (the Moss phone server).
param([Parameter(Position=0)][string]$Action, [Parameter(Position=1)][string]$Name, [Parameter(Position=2)][int]$Port, [Parameter(Position=3)][string]$Dir, [Parameter(ValueFromRemainingArguments=$true)][string[]]$Cmd)
$ErrorActionPreference = 'Stop'
$State = Join-Path $env:TEMP 'moss-servers'; New-Item -ItemType Directory -Force $State | Out-Null
function Listener($port) { (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1).OwningProcess }
function KillTree($procId) { & taskkill /F /T /PID $procId 2>&1 | Out-Null }
switch ($Action) {
  'start' {
    if ($Port -eq 8788) { throw 'Port 8788 is the Moss phone server; refusing.' }
    if (Listener $Port) { throw "Port $Port is already in use by pid $(Listener $Port). Run stop first." }
    $line = $Cmd -join ' '
    $p = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', $line -WorkingDirectory $Dir -WindowStyle Hidden -PassThru
    $real = $null
    for ($i = 0; $i -lt 60 -and -not $real; $i++) { Start-Sleep -Milliseconds 500; $real = Listener $Port }
    if (-not $real) { KillTree $p.Id; throw "Nothing listened on port $Port within 30 s; started process tree killed." }
    @{ name = $Name; port = $Port; wrapperPid = $p.Id; listenerPid = $real; dir = $Dir; cmd = $line; at = (Get-Date).ToString('s') } | ConvertTo-Json | Set-Content (Join-Path $State "$Name.json")
    "started $Name on port $Port (wrapper pid $($p.Id), listener pid $real)"
  }
  'stop' {
    $f = Join-Path $State "$Name.json"
    if (-not (Test-Path $f)) { throw "No record for '$Name'. Use status." }
    $r = Get-Content $f -Raw | ConvertFrom-Json
    if ($r.port -eq 8788) { throw 'Port 8788 is the Moss phone server; refusing.' }
    foreach ($id in @($r.wrapperPid, $r.listenerPid)) { if ($id) { KillTree $id } }
    $left = Listener $r.port
    if ($left) { KillTree $left; Start-Sleep 1; $left = Listener $r.port }   # something else in the tree on that port
    Remove-Item $f -Force
    if ($left) { "WARNING: port $($r.port) still held by pid $left" ; exit 1 } else { "stopped $Name; port $($r.port) is free" }
  }
  'status' {
    Get-ChildItem $State -Filter *.json | ForEach-Object {
      $r = Get-Content $_.FullName -Raw | ConvertFrom-Json
      $l = Listener $r.port
      "{0}: port {1} {2} (recorded pid {3}, now {4})" -f $r.name, $r.port, $(if ($l) { 'LISTENING' } else { 'free (stale record)' }), $r.listenerPid, $l
    }
  }
  default { 'usage: server-ctl.ps1 start|stop|status ...' }
}
