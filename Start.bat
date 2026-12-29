@echo off
setlocal
cd /d "%~dp0"
echo XGame Web
echo 1. JavaScript
echo 2. TypeScript
set "mode=js"
set /p "build=Select [1]: "
if "%build%"=="2" set "mode=ts"
python start.py --mode %mode% %*
if errorlevel 1 pause
