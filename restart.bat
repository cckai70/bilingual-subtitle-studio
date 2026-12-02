@echo off
setlocal
chcp 65001 >nul
set "NEED_SETUP=0"
if not exist "%~dp0runtime\python\python.exe" set "NEED_SETUP=1"
if not exist "%~dp0runtime\python\.env_ready" set "NEED_SETUP=1"
if "%NEED_SETUP%"=="1" (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup_env.ps1"
    if errorlevel 1 (
        pause
        exit /b 1
    )
)
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0scripts\start.ps1" -Background -Restart
exit /b 0
