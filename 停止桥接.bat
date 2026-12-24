@echo off
chcp 65001 >nul
setlocal EnableExtensions
title StarBox · 停止桥接
set "FOUND="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":8787" ^| findstr "LISTENING"') do (
  set "FOUND=%%P"
  taskkill /F /PID %%P >nul 2>&1
)
if not defined FOUND (
  echo.
  echo   StarBox 桥接当前没有在运行。
  echo.
  pause
  exit /b 0
)
ping -n 3 127.0.0.1 >nul
set "STILL="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":8787" ^| findstr "LISTENING"') do set "STILL=%%P"
echo.
if defined STILL (
  echo   停止失败：端口 8787 仍被进程 PID %STILL% 占用。
  echo   请打开任务管理器，结束 node.exe 后重试。
) else (
  echo   桥接已停止（端口 8787 已释放）。再次使用请双击「②-一键启动桥接-双击运行.bat」。
)
echo.
pause