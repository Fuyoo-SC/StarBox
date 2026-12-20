@echo off
rem StarBox one-click bridge launcher - bridge 1.6.1
rem Works both in the unpacked StarBox.zip (program lives in core\) and in the source repo.
if exist "%~dp0core\start-mfd.bat" (
  call "%~dp0core\start-mfd.bat"
) else (
  call "%~dp0start-mfd.bat"
)