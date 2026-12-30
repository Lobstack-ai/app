@echo off
setlocal
title Rebuilding the desktop app

rem Rebuilds from source and reinstalls. Run after a code change you want in
rem the installed app. Minutes, now that Rust is cached.
rem
rem CRLF line endings, and no GOTO, for the reason spelled out in
rem "Open Workspace.cmd".

set "SCRIPT=%~dp0harness\scripts\windows\build-app.ps1"

if not exist "%SCRIPT%" echo.
if not exist "%SCRIPT%" echo   Cannot find %SCRIPT%
if not exist "%SCRIPT%" echo   This file has to sit directly above the harness folder.
if not exist "%SCRIPT%" echo.
if not exist "%SCRIPT%" pause
if not exist "%SCRIPT%" exit /b 1

echo.
echo   Building. The first build took 5-15 minutes; this one is shorter.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -Install
set "CODE=%ERRORLEVEL%"

echo.
if not "%CODE%"=="0" echo   The build did not finish (exit code %CODE%).
if not "%CODE%"=="0" echo.
if not "%CODE%"=="0" echo   The whole build, start to finish, is written here:
if not "%CODE%"=="0" echo     %~dp0Claude outputs\build-log.txt
if not "%CODE%"=="0" echo.
if not "%CODE%"=="0" echo   That file is the thing to send. It names the exact command that
if not "%CODE%"=="0" echo   failed, which the console above usually does not.
if not "%CODE%"=="0" echo.
if not "%CODE%"=="0" echo   If it mentions link.exe, the MSVC build tools are missing.
if "%CODE%"=="0" echo   Done. Open it with "Open Workspace.cmd", or from the Start menu.
if "%CODE%"=="0" echo   A transcript is in "Claude outputs\build-log.txt" either way.
echo.
pause
exit /b %CODE%
