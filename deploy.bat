@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
python -B scripts\deploy.py %*
set "result=%errorlevel%"
if not "%result%"=="0" echo Deployment failed. See the error above.
if "%~1"=="" pause
exit /b %result%
