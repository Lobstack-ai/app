@echo off
setlocal
title Lob Bot

rem Double-click this to start the installed app.
rem
rem Written with CRLF line endings on purpose: cmd.exe seeks by byte offset
rem when it resolves a label, and a batch file saved with Unix endings can
rem jump to the wrong place. That is also why there is no GOTO below.

rem Two paths, because the product was renamed from "Workspace" to "Lob Bot".
rem An install from before the rename is still where it was, so checking both
rem keeps this working across the rebuild instead of falling through to the
rem search below and reporting it was not where it should be.
set "APP=%LOCALAPPDATA%\Lob Bot\harness-desktop.exe"
if not exist "%APP%" set "APP=%LOCALAPPDATA%\Workspace\harness-desktop.exe"

if exist "%APP%" start "" "%APP%"
if exist "%APP%" exit /b 0

rem Not where the installer should have put it. Look for it anyway, rather
rem than telling you it does not exist when it does.

set "FOUND="
for /f "delims=" %%F in ('dir /b /s "%LOCALAPPDATA%\harness-desktop.exe" 2^>nul') do set "FOUND=%%F"

if defined FOUND echo.
if defined FOUND echo   Not at the usual path, but found here:
if defined FOUND echo     %FOUND%
if defined FOUND echo.
if defined FOUND echo   Starting it. Worth a reinstall at some point.
if defined FOUND start "" "%FOUND%"
if defined FOUND timeout /t 4 >nul
if defined FOUND exit /b 0

echo.
echo   Cannot find the app.
echo.
echo   Looked for:
echo     %APP%
echo   and anywhere under %LOCALAPPDATA%.
echo.
echo   Either the install did not finish, or it went somewhere unexpected.
echo   Run "Diagnose.cmd" -- it writes down what it finds, including this --
echo   or "Rebuild and install.cmd" and let the installer reach Finish.
echo.
echo   The app is also in your Start menu as "Lob Bot" ("Workspace" before the rename).
echo.
pause
exit /b 1
