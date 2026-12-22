' Church Lyrics Live - Silent Launcher (no console flash)
Option Explicit
Dim fso, shell, toolsDir, appDir, psScript, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
toolsDir = fso.GetParentFolderName(WScript.ScriptFullName)
appDir = fso.GetParentFolderName(toolsDir)
psScript = fso.BuildPath(toolsDir, "launch-app.ps1")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """ -AppDir """ & appDir & """"
shell.Run cmd, 0, False
