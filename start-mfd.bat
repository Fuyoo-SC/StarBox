@echo off
chcp 65001 >nul
setlocal EnableExtensions
if exist "%~dp0StarBoxBridge.exe" ( start "" "%~dp0StarBoxBridge.exe" & exit /b 0 )
set "BRIDGE_VER=2.0.0V"
set "ROOT=%~dp0"
set "APPDIR=%~dp0app"
set "INFO=%~dp0桥接连接信息.txt"
set "LOGF=%~dp0app\bridge.log"
title StarBox 桥接 %BRIDGE_VER% · 星际公民第二屏
cd /d "%APPDIR%"

rem ============================================================
rem  StarBox 一键桥接
rem   1) 在后台（无窗口、不在任务栏）启动桥接
rem   2) 本窗口亮出配对码与可连接地址
rem   3) 按任意键隐藏本窗口，桥接继续在后台运行
rem ============================================================

rem ---------- locate Node.js ----------
set "NODE="
if exist "C:\Program Files\nodejs\node.exe" set "NODE=C:\Program Files\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE set "NODE=%%N"
if not defined NODE goto no_node
for %%D in ("%NODE%") do set "PATH=%%~dpD;%PATH%"

rem ---------- bridge already listening? ----------
set "RUN_VER="
for /f "delims=" %%V in ('node check-bridge.js') do set "RUN_VER=%%V"
if not defined RUN_VER goto check_deps
if "%RUN_VER%"=="%BRIDGE_VER%" goto already_running

echo.
echo   检测到旧版桥接 v%RUN_VER%，正在停止并切换到 v%BRIDGE_VER% ...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":8787" ^| findstr "LISTENING"') do taskkill /F /PID %%P >nul 2>&1
ping -n 3 127.0.0.1 >nul
set "STILL="
for /f "delims=" %%V in ('node check-bridge.js') do set "STILL=%%V"
if defined STILL goto still_old

:check_deps
rem ---------- dependencies (first run only) ----------
if exist "node_modules\@grpc\grpc-js" goto launch
echo.
echo   首次运行：正在安装依赖，请稍候...
set "NPM=npm"
for %%D in ("%NODE%") do if exist "%%~dpDnpm.cmd" set "NPM=%%~dpDnpm.cmd"
call "%NPM%" install --no-audit --no-fund
if errorlevel 1 goto npm_failed

:launch
rem ---------- start the bridge COMPLETELY HIDDEN (no console window, no taskbar button) ----------
wscript //nologo "%ROOT%bridge-hidden.vbs" "%NODE%" "%APPDIR%" "%LOGF%"

rem ---------- wait until the bridge answers on 127.0.0.1:8787 ----------
set /a TRIES=0
:wait_loop
set /a TRIES+=1
"%NODE%" -e "require('http').get('http://127.0.0.1:8787/api/status',r=>{r.resume();process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),1500)" >nul 2>&1
if not errorlevel 1 goto show_info
if %TRIES% geq 20 goto launch_failed
ping -n 2 127.0.0.1 >nul
goto wait_loop

:show_info
"%NODE%" "%ROOT%tools\bridge-banner.js" "%APPDIR%" "%INFO%" "%BRIDGE_VER%"
echo    按任意键隐藏本窗口（桥接继续在后台运行）...
echo    隐藏后右下角「显示隐藏的图标」里会保留星盒托盘图标：右键可查看配对码 / 停止桥接。
pause >nul
call :start_tray
exit /b 0

:already_running
"%NODE%" "%ROOT%tools\bridge-banner.js" "%APPDIR%" "%INFO%" "%BRIDGE_VER%"
echo    桥接已经在后台运行，无需重复启动。
echo    按任意键隐藏本窗口（桥接继续在后台运行）...
echo    隐藏后右下角「显示隐藏的图标」里会保留星盒托盘图标：右键可查看配对码 / 停止桥接。
pause >nul
call :start_tray
exit /b 0

:still_old
echo.
echo   [提示] 旧版桥接 v%STILL% 仍未退出。
echo   请到任务管理器结束旧的 node.exe，或双击「停止桥接.bat」后再重新双击本文件。
echo.
pause
exit /b 1

:launch_failed
echo.
echo   [错误] 桥接启动超时。日志： app\bridge.log
echo   请把 app\bridge.log 里的内容发给开发者，或检查 8787 端口是否被其他程序占用。
echo.
if exist "%LOGF%" type "%LOGF%"
echo.
pause
exit /b 1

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
:start_tray
rem keep a tray icon in the "show hidden icons" overflow so the bridge can be inspected / stopped
if exist "%ROOT%tools\tray-hidden.vbs" wscript //nologo "%ROOT%tools\tray-hidden.vbs" "%ROOT%" "%NODE%"
exit /b 0
