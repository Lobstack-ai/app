@echo off
setlocal

rem Double-click this.
rem
rem It exists because there is no way for anyone but you to run a Windows build:
rem Tauri compiles Rust against the MSVC toolchain on the machine it targets, and
rem nothing else can stand in for that. So the next best thing is one file that
rem does the whole sequence without you having to remember a PowerShell
rem incantation or get the execution policy right.
rem
rem What happens:
rem   1. Checks Node, pnpm, Rust and the MSVC build tools, and says exactly what
rem      to install if any are missing -- rather than dying in a linker error
rem      three minutes in.
rem   2. Installs dependencies.
rem   3. Packages the daemon: the server bundled to one file, a Node runtime,
rem      and the one native module. About 140 MB, roughly a minute.
rem   4. Builds the installer.
rem   5. Runs it.
rem
rem First run compiles the Rust shell and takes 5-15 minutes. Later runs are
rem minutes. The window stays open at the end either way, so a failure is
rem readable rather than a flash of red.

title Building the desktop app

echo.
echo   Building and installing the desktop app.
echo   First run compiles Rust and takes 5-15 minutes. Leave it be.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-app.ps1" -Install

echo.
if errorlevel 1 (
  echo   The build did not finish. The error above is the real one.
  echo.
  echo   If it mentions link.exe, the MSVC build tools are missing:
  echo   https://visualstudio.microsoft.com/visual-cpp-build-tools/
  echo   Pick "Desktop development with C++", then run this again.
) else (
  echo   Done. The installer ran; the app is in your Start menu.
  echo.
  echo   SmartScreen will warn you the first time -- the build is unsigned.
  echo   More info, then Run anyway.
)

echo.
pause
