@echo off
setlocal
title Workspace in a browser

rem The same product in a browser tab. Same client, same daemon, same protocol.
rem It runs from the source in harness\, so it picks up code changes with no
rem rebuild, and it prints daemon errors that the desktop app swallows.
rem
rem This is the fastest route from "it is broken" to "here is why".

set "SCRIPT=%~dp0harness\scripts\windows\run-web.ps1"

if not exist "%SCRIPT%" echo.
if not exist "%SCRIPT%" echo   Cannot find %SCRIPT%
if not exist "%SCRIPT%" echo   This file has to sit directly above the harness folder.
if not exist "%SCRIPT%" echo.
if not exist "%SCRIPT%" pause
if not exist "%SCRIPT%" exit /b 1

powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%"

echo.
echo   The browser session has stopped.
echo.
pause
exit /b 0
