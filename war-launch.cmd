@echo off
set "WAR_STATE_FILE=./war-state.json"
set "XWS_XSTORAGE_ROOT=../Xenia-WebServices-main/src/xstorage"
set "XWS_BRIDGE_POLL_SECONDS=5"
set "XWS_BRIDGE_SETTLE_SECONDS=10"
set "WAR_TITLE_ID=534507D4"
set "WAR_BATTLE_DELTA=1000"
set "WAR_WINNER_MODE=score"
set "WAR_DEFAULT_AREA=0"
set "XWS_MONGO_URI=mongodb://127.0.0.1:27017/xenia"
set "XWS_XSTORAGE_ROOT=C:\Users\JVT\ChromehoundsServer\xws\src\xstorage"
node dist\main

