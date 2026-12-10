@echo off
setlocal enabledelayedexpansion
title CH-Client-Setup
cd /d "%~dp0"

echo ==========================================
echo   Xenia Client Setup
echo ==========================================
echo.
set /p SERVER_IP="Server IP address (e.g. 192.168.1.10): "
if not defined SERVER_IP set SERVER_IP=127.0.0.1
set /p XENIA_DIR="Path to Xenia install folder (e.g. C:\xenia): "
if not defined XENIA_DIR (echo Path required. & pause & exit /b 1)
if not exist "%XENIA_DIR%" (echo Directory not found: %XENIA_DIR% & pause & exit /b 1)

echo.
echo Writing settings.toml ...
(
echo [Live]
echo api_address = "http://%SERVER_IP%:36000/"
echo api_list = "http://%SERVER_IP%:36000"
echo network_mode = 2
echo upnp = true
echo xstorage_user_data_backend = true
echo.
echo [HID]
echo keyboard_mode = 1
) > "%XENIA_DIR%\settings.toml"

if not exist "%XENIA_DIR%\portable.txt" (
    type nul > "%XENIA_DIR%\portable.txt"
)

rem Find the Xenia executable (name varies by build/install).
set "XENIA_EXE="
for %%E in (xenia.exe xenia_canary.exe xenia_canary_netplay.exe) do (
    if not defined XENIA_EXE if exist "%XENIA_DIR%\%%E" set "XENIA_EXE=%XENIA_DIR%\%%E"
)

echo.
echo Wrote %XENIA_DIR%\settings.toml
echo Wrote %XENIA_DIR%\portable.txt ^(if missing^)
echo.
echo Config summary:
echo   Server:        http://%SERVER_IP%:36000/
echo   network_mode:  2  (external / XWS)
echo   keyboard_mode: 1 (keyboard-as-controller ENABLED)
echo.
if defined XENIA_EXE (set /p LAUNCH_ISO="Do you have a game ISO to launch now? [y/N]: ") else (
    echo No Xenia executable found in %XENIA_DIR% ^(looked for xenia.exe, xenia_canary.exe, xenia_canary_netplay.exe^)
    echo Launch it manually with your game ISO when ready.
)
if /i "%LAUNCH_ISO%"=="y" (
    set /p ISO_PATH="Full path to ISO: "
    echo.
    echo Launching Xenia with %ISO_PATH% ...
    powershell -NoProfile -Command "Start-Process -FilePath '%XENIA_EXE%' -ArgumentList '\"%ISO_PATH%\""
    if errorlevel 1 (
        echo Failed to launch automatically. Open Xenia and load the ISO manually.
    )
)
echo.
echo Done.
pause
