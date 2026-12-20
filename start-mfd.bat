@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "BRIDGE_VER=1.6.1"
title StarBox 桥接 %BRIDGE_VER% · 星际公民手机仪表盘
cd /d "%~dp0app"

rem ---------- locate Node.js ----------
set "NODE="
if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"
if not defined NODE goto no_node
for %%D in ("%NODE%") do set "PATH=%%~dpD;%PATH%"

rem ---------- bridge already listening? restart it when it is an older version ----------
set "RUN_VER="
for /f "delims=" %%V in ('node check-bridge.js') do set "RUN_VER=%%V"
if not defined RUN_VER goto check_deps
if "%RUN_VER%"=="%BRIDGE_VER%" goto already_running
echo.
echo   检测到旧版桥接 v%RUN_VER%，正在停止并切换到 v%BRIDGE_VER% ...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":8787" ^| findstr "LISTENING"') do taskkill /F /PID %%P >nul 2>&1
ping -n 2 127.0.0.1 >nul
set "STILL="
for /f "delims=" %%V in ('node check-bridge.js') do set "STILL=%%V"
if defined STILL (
  echo   [提示] 旧版桥接 v%STILL% 仍未退出：请关闭旧的桥接黑窗口，再重新双击本文件。
  goto show_code
)
echo   已切换到新版桥接 v%BRIDGE_VER%。

:check_deps
rem ---------- dependencies (first run only) ----------
if exist "node_modules\@grpc\grpc-js" goto run_server
echo.
echo   首次运行：正在安装依赖，请稍候...
set "NPM=npm"
for %%D in ("%NODE%") do if exist "%%~dpDnpm.cmd" set "NPM=%%~dpDnpm.cmd"
call "%NPM%" install --no-audit --no-fund
if errorlevel 1 goto npm_failed

:run_server
set "CODE="
if exist ".pairing" set /p CODE=<".pairing"
echo.
echo   ==================================================
if defined CODE echo        配对码 PAIRING CODE :   %CODE%
if not defined CODE echo        首次启动：配对码稍后显示在下方
echo   ==================================================
echo   手机与电脑要在同一 Wi-Fi 或热点；地址看下面 LAN 行。
echo   保持本窗口开着；按 Ctrl+C 或关闭窗口即停止桥接。
echo.
"%NODE%" server.js
echo.
echo   桥接已停止。
goto show_code

:already_running
set "CODE="
if exist ".pairing" set /p CODE=<".pairing"
echo.
echo   ==================================================
echo         StarBox 桥接 v%BRIDGE_VER% 已经在本机运行，无需重复启动
if defined CODE echo        配对码 PAIRING CODE :   %CODE%
echo   ==================================================
echo   可连接的地址：
"%NODE%" -e "require('http').get('http://127.0.0.1:8787/api/status',r=>{let b='';r.on('data',c=>b+=c);r.on('end',()=>{try{JSON.parse(b).urls.forEach(u=>console.log('     '+u.name+' : '+u.url))}catch(e){}})}).on('error',()=>{});"
echo   手机 App「游戏连接」填上面的配对码即可，一般会自动发现地址。
echo   想重启桥接：先结束所有 node.exe，或重启电脑后再双击本文件。
goto show_code

:no_node
echo.
echo   [错误] 没找到 Node.js，桥接无法启动。
echo   请先安装 Node.js LTS（只需装一次）： https://nodejs.org/zh-cn
echo   安装时一路下一步，装完再双击本文件。
echo.
pause
exit /b 1

:npm_failed
echo.
echo   [错误] 依赖安装失败。请检查网络后重新双击本文件。
echo.
pause
exit /b 1

:show_code
echo.
set "CODE="
if exist ".pairing" set /p CODE=<".pairing"
if defined CODE echo   配对码 PAIRING CODE :   %CODE%
echo.
pause
