' 주찬양 자막 송출기 - 검은 창 깜빡임 없는 무설치 사일런트 런처
Option Explicit
Dim fso, shell, toolsDir, appDir, psScript, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
toolsDir = fso.GetParentFolderName(WScript.ScriptFullName)
appDir = fso.GetParentFolderName(toolsDir)
psScript = fso.BuildPath(toolsDir, "launch-app.ps1")
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """ -AppDir """ & appDir & """"
shell.Run cmd, 0, False
