@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title AL-DAWA MEDICOS - Windows 7 / 10 / 11 Installer

echo ============================================================================
echo   AL-DAWA MEDICOS - PHARMACY POS ^& ERP INSTALLER
echo   Compatible with Windows 7 SP1 (64-bit), Windows 10, and Windows 11
echo   Aqsa Masjid, Main Mominabad Road, Karachi
echo ============================================================================
echo.

set "IS_WIN7=0"
ver | findstr /C:"6.1." >nul
if not errorlevel 1 set "IS_WIN7=1"

:: Locate portable runtime\node.exe first, then system PATH
set "NODE_BIN="
if exist "%~dp0runtime\node.exe" (
  set "NODE_BIN=%~dp0runtime\node.exe"
  set "PATH=%~dp0runtime;%PATH%"
  goto :check_node_ver
)

where node >nul 2>nul
if errorlevel 1 goto :no_node

for /f "delims=" %%i in ('where node') do (
  if not defined NODE_BIN set "NODE_BIN=%%i"
)

:check_node_ver
set "NODE_VER="
for /f "delims=" %%v in ('"%NODE_BIN%" -p "process.versions.node.split('.')[0]" 2^>nul') do set "NODE_VER=%%v"
if not defined NODE_VER goto :no_node

echo Detected Node.js v!NODE_VER! (%NODE_BIN%)
if !NODE_VER! LSS 12 goto :too_old_node
if !NODE_VER! LSS 22 goto :win7_portable_install

:: ----------------------------------------------------------------------------
:: Full Build Path (Node.js 22+ on Windows 10 / 11)
:: ----------------------------------------------------------------------------
echo.
echo [1/4] Preparing data and backup directories...
if not exist "%~dp0data" mkdir "%~dp0data"
if not exist "%~dp0backups" mkdir "%~dp0backups"

echo [2/4] Installing dependencies (npm install)...
call npm install
if errorlevel 1 goto :npm_fail

echo.
echo [3/4] Building production & Windows 7 bundle (npm run build)...
call npm run build
if errorlevel 1 goto :build_fail

echo.
echo [4/4] Creating Desktop shortcut "AL-DAWA MEDICOS"...
call :create_shortcut "%~dp0start_aldawa.bat" "" "AL-DAWA MEDICOS" "Start AL-DAWA MEDICOS Pharmacy POS & ERP"
goto :install_success

:: ----------------------------------------------------------------------------
:: Pre-Bundled Offline Path (Node.js 12-21, including Windows 7 Node 13.14.0)
:: ----------------------------------------------------------------------------
:win7_portable_install
echo.
echo [INFO] Configuring standalone offline mode (Node.js v!NODE_VER! + SQLite WASM)...
if not exist "%~dp0win7-dist\server.cjs" goto :missing_win7_bundle
if not exist "%~dp0win7-dist\sql-wasm.wasm" goto :missing_win7_bundle
if not exist "%~dp0win7-dist\public\index.html" goto :missing_win7_bundle

echo [1/2] Preparing data and backup directories...
if not exist "%~dp0data" mkdir "%~dp0data"
if not exist "%~dp0backups" mkdir "%~dp0backups"

echo [2/2] Creating Desktop shortcut "AL-DAWA MEDICOS"...
call :create_shortcut "%~dp0start_aldawa.bat" "" "AL-DAWA MEDICOS" "Start AL-DAWA MEDICOS Pharmacy POS & ERP"
goto :install_success

:install_success
echo.
echo ============================================================================
echo   INSTALLATION COMPLETE
echo ============================================================================
echo   Desktop shortcut created: AL-DAWA MEDICOS
echo   Default Admin Login   : admin   / admin123
echo   Default Cashier Login : cashier / cashier123
echo.
set /p "RUN_NOW=Launch AL-DAWA MEDICOS right now? (Y/N): "
if /i "%RUN_NOW%"=="Y" call "%~dp0start_aldawa.bat"
exit /b 0

:too_old_node
echo [WARNING] Node.js v!NODE_VER! is too old. Node.js 13.14.0 (Win7) or 22+ (Win10/11) is required.

:no_node
echo.
echo Node.js was not found on this PC.
if "%IS_WIN7%"=="1" goto :win7_setup_menu

echo.
echo For Windows 10 / 11, install Node.js 22 LTS from https://nodejs.org/
echo Or if you want to use the pre-built offline bundle, download Windows 7/10 runtime:
echo   [1] Download portable Node.js v13.14.0 into runtime\ (Offline Mode)
echo   [2] Create a Desktop Shortcut to a Hosted / LAN Server URL
echo   [3] Exit
set /p "W10_CHOICE=Select option (1, 2, or 3): "
if "%W10_CHOICE%"=="1" goto :download_win7_node
if "%W10_CHOICE%"=="2" goto :client_shortcut_setup
exit /b 1

:win7_setup_menu
echo.
echo ----------------------------------------------------------------------------
echo   WINDOWS 7 SP1 SETUP OPTIONS
echo ----------------------------------------------------------------------------
echo   [1] Install Offline on This Windows 7 PC (downloads portable Node 13.14.0)
echo   [2] Connect as Client Terminal to Hosted / Shop LAN Server URL
echo   [3] Exit (or place node.exe manually inside "%~dp0runtime\node.exe")
echo ----------------------------------------------------------------------------
set /p "W7_CHOICE=Select option (1, 2, or 3): "
if "%W7_CHOICE%"=="1" goto :download_win7_node
if "%W7_CHOICE%"=="2" goto :client_shortcut_setup
exit /b 1

:download_win7_node
if not exist "%~dp0win7-dist\server.cjs" goto :missing_win7_bundle
if not exist "%~dp0runtime" mkdir "%~dp0runtime"
echo.
echo Downloading official Node.js v13.14.0 (win-x64) for Windows 7...
echo Source: https://nodejs.org/dist/v13.14.0/win-x64/node.exe
echo.
certutil -urlcache -split -f "https://nodejs.org/dist/v13.14.0/win-x64/node.exe" "%~dp0runtime\node.exe" >nul 2>nul
if exist "%~dp0runtime\node.exe" goto :verify_downloaded_node

bitsadmin /transfer AlDawaNodeDL /download /priority high "https://nodejs.org/dist/v13.14.0/win-x64/node.exe" "%~dp0runtime\node.exe"
if exist "%~dp0runtime\node.exe" goto :verify_downloaded_node

powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -Uri 'https://nodejs.org/dist/v13.14.0/win-x64/node.exe' -OutFile '%~dp0runtime\node.exe'" 2>nul
if exist "%~dp0runtime\node.exe" goto :verify_downloaded_node

echo.
echo [ERROR] Automatic download failed (check internet/TLS 1.2 on Windows 7).
echo Manual step: Download https://nodejs.org/dist/v13.14.0/win-x64/node.exe
echo and save it as: "%~dp0runtime\node.exe"
echo Then double-click install_windows.bat again.
pause
exit /b 1

:verify_downloaded_node
set "NODE_BIN=%~dp0runtime\node.exe"
set "PATH=%~dp0runtime;%PATH%"
goto :check_node_ver

:missing_win7_bundle
echo.
echo [ERROR] Pre-built offline bundle (win7-dist\) is missing.
echo On a Windows 10/11 or dev PC with Node 22+, run "npm install && npm run build"
echo first to generate win7-dist\ before copying this folder to Windows 7.
pause
exit /b 1

:npm_fail
echo [ERROR] npm install failed. Check internet connection and retry.
pause
exit /b 1

:build_fail
echo [ERROR] Production build failed.
pause
exit /b 1

:client_shortcut_setup
echo.
echo Enter the AL-DAWA MEDICOS Server URL
echo Example: https://ais-pre-dqgo4kfbxtukxu37sdwl7c-286620548788.asia-southeast1.run.app
echo      or: http://192.168.1.10:3000
echo.
set "TARGET_URL=https://ais-pre-dqgo4kfbxtukxu37sdwl7c-286620548788.asia-southeast1.run.app"
set /p "USER_URL=Server URL [Press Enter for default]: "
if not "%USER_URL%"=="" set "TARGET_URL=%USER_URL%"

set "BROWSER_EXE="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "BROWSER_EXE=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_EXE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER_EXE if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER_EXE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if defined BROWSER_EXE goto :make_app_shortcut
call :create_url_shortcut "%TARGET_URL%" "AL-DAWA MEDICOS"
echo.
echo [OK] Chrome/Edge not found. Created Desktop URL shortcut using default browser (e.g. Firefox 115 ESR).
goto :client_shortcut_done

:make_app_shortcut
call :create_shortcut "%BROWSER_EXE%" "--app=%TARGET_URL%" "AL-DAWA MEDICOS" "Open AL-DAWA MEDICOS POS"
echo.
echo [OK] Created standalone app-window Desktop shortcut for:
echo      %TARGET_URL%

:client_shortcut_done
echo.
echo   Default Admin Login  : admin   / admin123
echo   Default Cashier Login: cashier / cashier123
echo.
pause
exit /b 0

:create_shortcut
set "SC_TARGET=%~1"
set "SC_ARGS=%~2"
set "SC_NAME=%~3"
set "SC_DESC=%~4"
set "VBS_FILE=%TEMP%\aldawa_mklnk_%RANDOM%.vbs"
> "%VBS_FILE%" echo Set oWS = WScript.CreateObject("WScript.Shell")
>> "%VBS_FILE%" echo sDesktop = oWS.SpecialFolders("Desktop")
>> "%VBS_FILE%" echo Set oLink = oWS.CreateShortcut(sDesktop ^& "\%SC_NAME%.lnk")
>> "%VBS_FILE%" echo oLink.TargetPath = "%SC_TARGET%"
if not "%SC_ARGS%"=="" >> "%VBS_FILE%" echo oLink.Arguments = "%SC_ARGS%"
>> "%VBS_FILE%" echo oLink.WorkingDirectory = "%~dp0"
>> "%VBS_FILE%" echo oLink.Description = "%SC_DESC%"
>> "%VBS_FILE%" echo oLink.Save
cscript //nologo "%VBS_FILE%"
del "%VBS_FILE%" >nul 2>nul
exit /b 0

:create_url_shortcut
set "URL_TARGET=%~1"
set "URL_NAME=%~2"
set "VBS_FILE=%TEMP%\aldawa_mkurl_%RANDOM%.vbs"
> "%VBS_FILE%" echo Set oWS = WScript.CreateObject("WScript.Shell")
>> "%VBS_FILE%" echo sDesktop = oWS.SpecialFolders("Desktop")
>> "%VBS_FILE%" echo Set oLink = oWS.CreateShortcut(sDesktop ^& "\%URL_NAME%.url")
>> "%VBS_FILE%" echo oLink.TargetPath = "%URL_TARGET%"
>> "%VBS_FILE%" echo oLink.Save
cscript //nologo "%VBS_FILE%"
del "%VBS_FILE%" >nul 2>nul
exit /b 0
