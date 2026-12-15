@echo off
setlocal
cd /d "%~dp0"
title AL-DAWA MEDICOS DESKTOP
if exist "runtime\bin\java.exe" (
  "runtime\bin\java.exe" -jar "al-dawa-desktop-1.0.0.jar"
  if errorlevel 1 pause
  exit /b
)
where java >nul 2>nul
if errorlevel 1 (
  echo Bundled Java runtime is missing and Java was not found on this PC.
  pause
  exit /b 1
)
if not exist "al-dawa-desktop-1.0.0.jar" (
  echo Application JAR is missing.
  pause
  exit /b 1
)
java -jar "al-dawa-desktop-1.0.0.jar"
if errorlevel 1 pause
