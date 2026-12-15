@echo off
setlocal
cd /d "%~dp0"
title AL-DAWA MEDICOS DESKTOP
where java >nul 2>nul
if errorlevel 1 (
  echo Java 8 was not found. Install a Windows 7-compatible Java 8 runtime with JavaFX.
  pause
  exit /b 1
)
if not exist "target\al-dawa-desktop-1.0.0.jar" (
  echo Desktop application has not been built yet.
  echo On a developer PC, run: mvn clean package
  pause
  exit /b 1
)
java -jar "target\al-dawa-desktop-1.0.0.jar"
if errorlevel 1 pause
