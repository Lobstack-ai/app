@echo off
setlocal
title The daemon, with its output visible

rem Runs the daemon that ships inside the installed app, in this console, with
rem nothing hiding what it prints.
rem
rem No PowerShell. The first version of this piped through Tee-Object to get the
rem output on screen and in a file at once, and PowerShell mangled the argument
rem list -- node ended up being handed "C:" as its script path and died with
rem EISDIR before the daemon ran at all. cmd redirects the whole console at the
rem end instead: less clever, and it works.
rem
rem It is also a workaround. The app attaches to a daemon that is already
rem listening rather than starting a second one -- so if this stays up, open the
rem app in another window and it will connect to this one.
rem
rem Close the app first, or the port is already taken.

rem Named after tauri.conf.json's productName; old names are still checked so
rem pre-rename installs keep working.
set "D=%LOCALAPPDATA%\Lobstack\daemon"
if not exist "%D%" set "D=%LOCALAPPDATA%\LOB\daemon"
if not exist "%D%" set "D=%LOCALAPPDATA%\Lob Bot\daemon"
if not exist "%D%" set "D=%LOCALAPPDATA%\Workspace\daemon"
set "OUT=%~dp0Claude outputs\daemon-output.txt"

if not exist "%~dp0Claude outputs" mkdir "%~dp0Claude outputs"

if not exist "%D%\daemon.mjs" echo   No packaged daemon at %D%.
if not exist "%D%\daemon.mjs" echo   Run "Rebuild and install.cmd" first.
if not exist "%D%\daemon.mjs" pause
if not exist "%D%\daemon.mjs" exit /b 1

set "HARNESS_RESOURCES=%D%"
set "HARNESS_AUTOSTART=1"

echo.
echo   Starting the packaged daemon. Ctrl-C stops it.
echo   Everything it prints is going to:
echo     %OUT%
echo.
echo   The console stays quiet while it runs -- that is the redirect, not a
echo   hang. Look at the file, or stop it and it will all be there.
echo.

"%D%\runtime\node.exe" "%D%\daemon.mjs" > "%OUT%" 2>&1
set "CODE=%ERRORLEVEL%"

echo.
echo   The daemon stopped with exit code %CODE%. What it said:
echo   ----------------------------------------------------------------
type "%OUT%"
echo   ----------------------------------------------------------------
echo.
pause
exit /b %CODE%
