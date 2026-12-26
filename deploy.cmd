@echo off
setlocal
cd /d "%~dp0"
set "NODE_DIR=.local\node-v24.24.0-win-x64"
set "WRANGLER_DIR=.local\deploy"
set "WRANGLER=%WRANGLER_DIR%\node_modules\wrangler\bin\wrangler.js"
if not exist "%NODE_DIR%\npm.cmd" (
    echo The portable Node.js distribution with npm is missing from %NODE_DIR%.
    exit /b 1
)
if not exist "%WRANGLER%" (
    call "%NODE_DIR%\npm.cmd" install --prefix "%WRANGLER_DIR%" --no-save --no-package-lock --ignore-scripts --no-audit --no-fund wrangler@4.176.0
    if errorlevel 1 exit /b 1
)
"%NODE_DIR%\node.exe" "%WRANGLER%" deploy %*
exit /b %errorlevel%
