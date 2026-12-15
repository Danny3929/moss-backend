' Runs a PowerShell script with NO window at all (no flash). Usage: wscript run-hidden.vbs <script.ps1>
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File """ & WScript.Arguments(0) & """", 0, False
