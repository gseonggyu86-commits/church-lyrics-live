@echo off
setlocal
chcp 65001 > nul
title Church Subtitle Projector - PC Installer
set "SRC_ROOT=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$r = ($env:SRC_ROOT).TrimEnd('\'); $s = Join-Path $r 'tools\install-church-pc.ps1'; if (-not (Test-Path -LiteralPath $s)) { Write-Host 'install-church-pc.ps1 not found.'; exit 1 }; & $s -SourceDir $r"
if errorlevel 1 (
  echo.
  echo [!] Installation encountered an error. Please check the message above.
)
echo.
pause
