@echo off
REM Pull latest Baltic data, then open the dashboard (Windows).
cd /d "%~dp0"
python fetch_baltic.py %*
if errorlevel 1 pause & exit /b 1
start "" "%~dp0index.html"
