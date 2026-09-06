@echo off
setlocal
title The daemon, with its output visible

rem Runs the daemon that ships inside the installed app, in a console, with
rem nothing hiding what it prints.
rem
rem This exists because the desktop app is a GUI process: it has no console, so
rem anything the daemon writes to stdout or stderr goes nowhere at all. A window
rem stuck on "did not start" is the only symptom you get. Here you get the
rem actual error.
rem
rem It is also a workaround. The app attaches to a daemon that is already
rem listening rather than starting a second one -- so if this stays up, you can
rem open the app in another window and it will connect to this.
rem
rem Close the app first, or the port will already be taken.

set "D=%LOCALAPPDATA%\Workspace\daemon"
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
echo   Everything below is also being written to:
echo     %OUT%
echo.
echo   ----------------------------------------------------------------
echo.

powershell -NoProfile -Command "& '%D%\runtime\node.exe' '%D%\daemon.mjs' 2>&1 | Tee-Object -FilePath '%OUT%'"

echo.
echo   ----------------------------------------------------------------
echo.
echo   The daemon stopped (exit code %ERRORLEVEL%).
echo.
pause
exit /b 0
