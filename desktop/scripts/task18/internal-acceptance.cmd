@echo off
setlocal
where pwsh.exe >nul 2>&1 || (echo Approved PowerShell 7.4+ runtime is required. Contact KTC IT. & pause & exit /b 1)
pwsh.exe -NoProfile -File "%~dp0internal-acceptance.ps1" -Authorization "%~dp0..\..\..\..\task18-internal-authorization.json"
if errorlevel 1 echo Build blocked or failed. Contact the authorized KTC technician.
pause
