@echo off
setlocal
chcp 65001 >nul
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\start.ps1" -Background -Stop
exit /b 0
