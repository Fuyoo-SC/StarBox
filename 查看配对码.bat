@echo off
chcp 65001 >nul
if exist "%~dp0StarBoxBridge.exe" (
  start "" "%~dp0StarBoxBridge.exe"
  exit /b 0
)
if exist "%~dp0core\start-mfd.bat" (
  call "%~dp0core\start-mfd.bat"
) else (
  call "%~dp0start-mfd.bat"
)