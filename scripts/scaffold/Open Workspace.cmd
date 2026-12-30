@echo off
setlocal
title Lobstack

rem Double-click this to start the installed app.
rem
rem Written with CRLF line endings on purpose: cmd.exe seeks by byte offset
rem when it resolves a label, and a batch file saved with Unix endings can
rem jump to the wrong place. That is also why there is no GOTO below.

rem Four paths, because the product moved from "Workspace" to "Lob Bot", briefly
rem to "LOB", and then to "Lobstack". Older installs are still where they were.
set "APP=%LOCALAPPDATA%\Lobstack\harness-desktop.exe"
if not exist "%APP%" set "APP=%LOCALAPPDATA%\LOB\harness-desktop.exe"
if not exist "%APP%" set "APP=%LOCALAPPDATA%\Lob Bot\harness-desktop.exe"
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
echo   The app is also in your Start menu as "Lobstack" ("Lob Bot", "LOB" or "Workspace" on older installs).
echo.
pause
exit /b 1
