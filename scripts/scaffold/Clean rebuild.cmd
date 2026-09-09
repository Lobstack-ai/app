@echo off
setlocal
title Clean rebuild

rem Deletes every build artefact and rebuilds the app from nothing.
rem
rem node_modules, the Rust target directory, the client bundle and the packaged
rem daemon all go, then everything is rebuilt and the installer runs. Expect
rem 15-25 minutes, most of it Rust compiling from scratch.
rem
rem Before it deletes anything it writes down every node, npm, npx and pnpm on
rem this machine's PATH, with the contents of each launcher script. That is
rem there to catch one specific thing: an error that has survived several
rem rounds of fixes is Node being handed a mangled argument by one of those
rem launchers, and their text has never been visible until now.
rem
rem Everything goes to "Claude outputs\clean-rebuild-log.txt".

set "SCRIPT=%~dp0harness\scripts\windows\clean-rebuild.ps1"

if not exist "%SCRIPT%" echo.
if not exist "%SCRIPT%" echo   Cannot find %SCRIPT%
if not exist "%SCRIPT%" echo   This file has to sit directly above the harness folder.
if not exist "%SCRIPT%" echo.
if not exist "%SCRIPT%" pause
if not exist "%SCRIPT%" exit /b 1

echo.
echo   Clean rebuild. 15-25 minutes; Rust compiles from scratch.
echo   Close the app first if it is running, or the build cannot delete its files.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%"
set "CODE=%ERRORLEVEL%"

echo.
if not "%CODE%"=="0" echo   It did not finish (exit code %CODE%).
if "%CODE%"=="0" echo   Done. The installer was launched.
echo.
echo   The whole run, including what was on PATH before anything was touched:
echo     %~dp0Claude outputs\clean-rebuild-log.txt
echo.
echo   That file is the one to send.
echo.
pause
exit /b %CODE%
