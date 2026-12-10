@echo off
setlocal enabledelayedexpansion
rem One-shot (non-interactive) launch of XWS + war backend, assuming Mongo is
rem already up on 127.0.0.1:27017. Mirrors the :start block in start-server.bat
rem so windows get CH-* titles and stay killable by stop-server.bat.
cd /d "%~dp0"

if not exist .env (echo .env missing. Run start-server.bat setup first. & pause & exit /b 1)
if not exist dist\main.js (echo Root build missing. Run start-server.bat setup first. & pause & exit /b 1)
if not exist xws\dist\main.js (echo xws build missing. Run start-server.bat setup first. & pause & exit /b 1)

rem Regenerate war-launch.cmd from .env (root backend has no dotenv).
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

echo [1/2] Starting XWS on 36000 ...
start "CH-XWS" /D "%~dp0xws" cmd /k "node dist\main"
echo [2/2] Starting war backend on 5000 ...
start "CH-War" /D "%~dp0" cmd /k "war-launch.cmd"
echo Done. Verify with: powershell -File .\check-ports.ps1  (or see start-server.bat menu)
