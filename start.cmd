@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\setup.ps1"
if errorlevel 1 goto failed
".local\node.exe" server.mjs
if not errorlevel 1 exit /b
:failed
pause
