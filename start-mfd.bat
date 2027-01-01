@echo off
chcp 65001 >nul
powershell.exe -NoProfile -File "%~dp0tools\start-bridge.ps1"
if errorlevel 1 (
  echo 请在解压后的完整包中打开 StarBridge.exe，并从星桥中央进入设备授权。
  pause
  exit /b 1
)
