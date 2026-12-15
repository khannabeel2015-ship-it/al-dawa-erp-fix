@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title AL-DAWA MEDICOS - Launcher

set "NODE_BIN="
if exist "%~dp0runtime\node.exe" (
  set "NODE_BIN=%~dp0runtime\node.exe"
  set "PATH=%~dp0runtime;%PATH%"
  goto :found_node
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please run install_windows.bat first.
  pause
  exit /b 1
)
for /f "delims=" %%i in ('where node') do (
  if not defined NODE_BIN set "NODE_BIN=%%i"
)

:found_node
set "PORT=3000"
set "APP_URL=http://127.0.0.1:3000"

:: Check if server is already listening on port 3000
netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul
if not errorlevel 1 goto :open_browser

:: Prefer standalone pre-built win7-dist\server.cjs if present (works on BOTH Win7 Node 13 & Win10/11 Node 22)
if exist "%~dp0win7-dist\server.cjs" goto :start_win7_bundle
if exist "%~dp0node_modules\.bin\tsx.cmd" goto :start_tsx_server

echo [ERROR] Server bundle not found. Please run install_windows.bat first.
pause
exit /b 1

:start_win7_bundle
echo Starting AL-DAWA MEDICOS offline server (standalone bundle) on port %PORT%...
start "AL-DAWA MEDICOS Server" /min cmd /c "cd /d "%~dp0" && set NODE_ENV=production&& set PORT=%PORT%&& "%NODE_BIN%" "%~dp0win7-dist\server.cjs""
goto :wait_for_server

:start_tsx_server
echo Starting AL-DAWA MEDICOS offline server on port %PORT%...
start "AL-DAWA MEDICOS Server" /min cmd /c "cd /d "%~dp0" && set NODE_ENV=production&& set PORT=%PORT%&& call "%~dp0node_modules\.bin\tsx.cmd" server.ts"

:wait_for_server
:: Wait up to 20 seconds for port 3000 to respond (compatible with Node 13 and Node 22)
"%NODE_BIN%" -e "const net=require('net');const deadline=Date.now()+20000;(function poll(){const s=net.connect(3000,'127.0.0.1',()=>{s.end();process.exit(0);});s.on('error',()=>{if(Date.now()>deadline)process.exit(1);setTimeout(poll,300);});})();"
if errorlevel 1 (
  echo [WARNING] Server took longer than expected to start. Opening browser anyway...
)

:open_browser
set "BROWSER_EXE="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_EXE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if defined BROWSER_EXE goto :launch_app_window
start "" "%APP_URL%"
exit /b 0

:launch_app_window
start "" "%BROWSER_EXE%" "--app=%APP_URL%"
exit /b 0
