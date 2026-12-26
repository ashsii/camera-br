@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0wipe-cloud-game.ps1" %*
exit /b %errorlevel%
