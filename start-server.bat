@echo off
setlocal enabledelayedexpansion
title CH-Menu
cd /d "%~dp0"

:menu
cls
echo ==========================================
echo   Chromehounds / Neroimus War - Menu
echo ==========================================
echo.
echo   1) First-time setup  (npm install + build)
echo   2) Start all services
echo   3) Open admin dashboard
echo   4) Reset war state
echo   5) Stop all services
echo   6) Exit
echo.
echo ==========================================
set /p choice="Select option [1-6]: "

if "%choice%"=="1" goto setup
if "%choice%"=="2" goto start
if "%choice%"=="3" goto admin
if "%choice%"=="4" goto reset
if "%choice%"=="5" goto stop
if "%choice%"=="6" exit /b 0
echo Invalid choice.
timeout /t 1 >nul
goto menu

:setup
echo.
echo === First-time setup ===
echo.
if not exist .env (
    echo Creating .env from .env.example ...
    copy .env.example .env >nul
    echo Done.
)
echo.
echo Checking root build ...
if not exist dist\main.js (
    echo Installing root dependencies ...
    call npm install
    if errorlevel 1 (echo Root npm install FAILED & pause & goto menu)
    echo Building root ...
    call npm run build
    if errorlevel 1 (echo Root build FAILED & pause & goto menu)
) else (echo Root build OK.)
echo.
echo Checking xws build ...
if not exist xws\dist\main.js (
    pushd xws
    echo Installing xws dependencies ...
    call npm install
    if errorlevel 1 (popd & echo xws npm install FAILED & pause & goto menu)
    echo Building xws ...
    call npm run build
    if errorlevel 1 (popd & echo xws build FAILED & pause & goto menu)
    popd
) else (echo xws build OK.)
echo.
echo Checking mongod ...
if not exist mongo\bin\mongod.exe (echo WARNING: mongod.exe not found at mongo\bin\) else (echo mongod OK.)
echo.
echo Setup complete.
pause
goto menu

:start
echo.
echo === Starting services ===
echo.
if not exist dist\main.js (echo Root build missing. Run setup first. & pause & goto menu)
if not exist xws\dist\main.js (echo xws build missing. Run setup first. & pause & goto menu)
if not exist .env (echo .env missing. Running setup ... & goto setup)

echo [1/4] Starting MongoDB on 127.0.0.1:27017 ...
start "CH-Mongo" /D "%~dp0mongo\bin" mongod.exe --dbpath "%~dp0mongo\data" --port 27017 --bind_ip 127.0.0.1
call :waitport 27017 45
if errorlevel 1 (echo MongoDB FAILED to start. & pause & goto menu)
echo       MongoDB is up.

echo [2/4] Starting XWS on port 36000 ...
start "CH-XWS" /D "%~dp0xws" cmd /k "node dist\main"
call :waitport 36000 45
if errorlevel 1 (echo XWS FAILED to start. & pause & goto menu)
echo       XWS is up.

echo [3/4] Starting war backend on port 5000 ...
call :genwar
start "CH-War" /D "%~dp0" cmd /k "war-launch.cmd"
call :waitport 5000 45
if errorlevel 1 (echo War backend FAILED to start. & pause & goto menu)
echo       War backend is up.

echo [4/4] Opening admin dashboard ...
start "" http://localhost:5000/admin
echo.
echo All services running. Keep this menu window open.
echo Close the CH-Mongo / CH-XWS / CH-War windows or run stop-server.bat to stop.
pause
goto menu

:admin
echo Opening admin dashboard ...
start "" http://localhost:5000/admin
timeout /t 1 >nul
goto menu

:reset
echo Resetting war state ...
powershell -NoProfile -Command "Invoke-WebRequest -Uri http://localhost:5000/war/reset -Method Post -UseBasicParsing | Write-Output"
echo.
pause
goto menu

:stop
echo Stopping services ...
taskkill /F /FI "WINDOWTITLE eq CH-Mongo*" >nul 2>&1
taskkill /F /FI "WINDOWTITLE eq CH-XWS*"  >nul 2>&1
taskkill /F /FI "WINDOWTITLE eq CH-War*"  >nul 2>&1
timeout /t 2 >nul
taskkill /F /FI "IMAGENAME eq mongod.exe" >nul 2>&1
echo All services stopped.
pause
goto menu

rem --- Subroutines ---

:waitport
set "_port=%1"
set "_max=%2"
set _tries=0
:wp_loop
set /a _tries+=1
if !_tries! gtr %_max% exit /b 1
powershell -NoProfile -Command "try{$c=New-Object Net.Sockets.TcpClient;$c.Connect('127.0.0.1',$args[0]);$c.Close();exit 0}catch{exit 1}" %_port% >nul 2>&1
if errorlevel 1 (timeout /t 1 >nul & goto wp_loop)
exit /b 0

rem Root backend has no dotenv: generate war-launch.cmd with inline env vars.
:genwar
set "WF=%~dp0war-launch.cmd"
> "%WF%" echo @echo off
for /f "eol=# tokens=1,* delims==" %%A in (.env) do (
    if not "%%A"=="" (
        if not "%%~B"=="" (
            >> "%WF%" echo set "%%A=%%~B"
        )
    )
)
>> "%WF%" echo set "XWS_MONGO_URI=mongodb://127.0.0.1:27017/xenia"
>> "%WF%" echo set "XWS_XSTORAGE_ROOT=%~dp0xws\src\xstorage"
>> "%WF%" echo node dist\main
exit /b 0
