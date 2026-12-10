@echo off
echo Stopping Chromehounds services ...
taskkill /F /FI "WINDOWTITLE eq CH-Mongo*" >nul 2>&1
taskkill /F /FI "WINDOWTITLE eq CH-XWS*"  >nul 2>&1
taskkill /F /FI "WINDOWTITLE eq CH-War*"  >nul 2>&1
timeout /t 2 >nul
taskkill /F /FI "IMAGENAME eq mongod.exe" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop-node.ps1" >nul 2>&1
echo Done.
pause
