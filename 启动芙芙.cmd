@echo off
chcp 65001 >nul
cd /d "%~dp0"
where pwsh >nul 2>nul
if %errorlevel%==0 (
  pwsh -NoLogo -NoExit -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
) else (
  powershell -NoLogo -NoExit -ExecutionPolicy Bypass -File "%~dp0start.ps1" %*
)
