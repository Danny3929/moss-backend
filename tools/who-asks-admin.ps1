# Read-only: why does an app ask for administrator? Changes nothing.
# Usage: pwsh who-asks-admin.ps1 <path-to-exe-or-folder-or-.lnk> [more paths...]
# Checks, in order: AppCompatFlags Layers (HKCU+HKLM, where RUNASADMIN lives), the .lnk "Run as administrator" flag,
# the exe's embedded manifest requestedExecutionLevel (main exe and helper exes in the same folder), and running elevated processes.
param([Parameter(Mandatory, ValueFromRemainingArguments)][string[]]$Paths)
function Layers($exe) {
  foreach ($h in 'HKCU','HKLM') {
    $k = "${h}:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers"
    $v = (Get-ItemProperty $k -ErrorAction SilentlyContinue).$exe
    if ($v) { "  AppCompat Layers [$h]: $v" + $(if ($v -match 'RUNASADMIN') { '   <== forces admin' }) }
  }
}
function Manifest($exe) {
  try {
    $b = [IO.File]::ReadAllBytes($exe); $t = [Text.Encoding]::ASCII.GetString($b)
    if ($t -match 'requestedExecutionLevel[^>]*level="(\w+)"') { "  manifest: $($Matches[1])" + $(if ($Matches[1] -eq 'requireAdministrator') { '   <== asks for admin' }) } else { '  manifest: none found (asInvoker by default)' }
  } catch { "  manifest: unreadable ($($_.Exception.Message))" }
}
foreach ($p in $Paths) {
  if ($p -like '*.lnk') {
    $s = (New-Object -ComObject WScript.Shell).CreateShortcut($p); $bytes = [IO.File]::ReadAllBytes($p)
    $runas = ($bytes.Length -gt 0x15) -and (($bytes[0x15] -band 0x20) -ne 0)
    "SHORTCUT $p -> $($s.TargetPath)"; "  shortcut 'Run as administrator' flag: $runas" + $(if ($runas) { '   <== asks for admin' })
    $p = $s.TargetPath
  }
  if (Test-Path $p -PathType Container) { $exes = Get-ChildItem $p -Filter *.exe -ErrorAction SilentlyContinue | Select-Object -First 40 } else { $exes = ,(Get-Item $p) }
  foreach ($e in $exes) { "EXE $($e.FullName)"; Layers $e.FullName; Manifest $e.FullName }
  $name = [IO.Path]::GetFileNameWithoutExtension($exes[0].Name)
  $mine = (Get-Process -Id $PID).SessionId
  Get-Process -Name $name -ErrorAction SilentlyContinue | ForEach-Object {
    $path = try { $_.Path } catch { $null }
    "  running pid $($_.Id): " + $(if ($path) { 'path readable (same or lower rights)' } else { 'PATH UNREADABLE => probably elevated' })
  }
}
