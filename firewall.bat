@echo off
echo ==========================================
echo   Chromehounds Firewall Setup
echo   (Admin privileges required)
echo ==========================================
echo.

net session >nul 2>&1
if errorlevel 1 (
    echo Requesting administrator privileges ...
    powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

echo Adding firewall rules ...
echo.

set "RULES_UDP=1204 1207 1208 1215 1216 1255 1257 1388 1395 1397"
for %%P in (%RULES_UDP%) do (
    echo   UDP %%P ...
    netsh advfirewall firewall delete rule name="CH-UDP-%%P" >nul 2>&1
    netsh advfirewall firewall add rule name="CH-UDP-%%P" dir=inaction=allow protocol=UDP localport=%%P profile=private
)

echo   TCP 36000 (XWS) ...
netsh advfirewall firewall delete rule name="CH-TCP-36000" >nul 2>&1
netsh advfirewall firewall add rule name="CH-TCP-36000" dir=in action=allow protocol=TCP localport=36000 profile=private

echo   TCP 5000 (Admin) ...
netsh advfirewall firewall delete rule name="CH-TCP-5000" >nul 2>&1
netsh advfirewall firewall add rule name="CH-TCP-5000" dir=in action=allow protocol=TCP localport=5000 profile=private

echo.
echo All rules added successfully.
pause
