@echo off
setlocal
chcp 65001 > nul
title PPT High-Quality Converter (Church Lyrics Live)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\convert_ppt.ps1" %*
echo.
pause
