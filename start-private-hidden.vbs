Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "pwsh -NoProfile -ExecutionPolicy Bypass -File """ & dir & "\start-private.ps1""", 0, False
