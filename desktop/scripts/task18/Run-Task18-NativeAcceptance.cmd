@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Run-Task18-NativeAcceptance.ps1" -ConfirmLicensedExcel2016 %*
exit /b %ERRORLEVEL%
