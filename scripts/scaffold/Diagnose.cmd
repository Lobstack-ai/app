@echo off
setlocal
title Diagnostics

rem Double-click this when something will not start.
rem
rem It writes everything it can find out about the install into
rem "Claude outputs\diagnostics.txt", then tries to start the app in the
rem foreground so a crash shows its exit code instead of vanishing.
rem
rem Nothing here leaves your machine. Read the file before you send it.

rem The install directory is tauri.conf.json's productName, so it changed
rem when the app was branded. Both are checked: a machine that installed
rem before the rename still has the old one, and a diagnostic that reports
rem "not installed" about the wrong directory is worse than no diagnostic.
set "DIR=%LOCALAPPDATA%\Lobstack"
if not exist "%DIR%" set "DIR=%LOCALAPPDATA%\LOB"
if not exist "%DIR%" set "DIR=%LOCALAPPDATA%\Lob Bot"
if not exist "%DIR%" set "DIR=%LOCALAPPDATA%\Workspace"
set "APP=%DIR%\harness-desktop.exe"
set "DATA=%APPDATA%\agent-harness"
set "OUT=%~dp0Claude outputs\diagnostics.txt"

if not exist "%~dp0Claude outputs" mkdir "%~dp0Claude outputs"

echo.
echo   Collecting. A few seconds.
echo.

call :report > "%OUT%" 2>&1

echo   Written to:
echo     %OUT%
echo.

if not exist "%APP%" echo   The app is not at the expected path, so there is nothing to start.
if not exist "%APP%" pause
if not exist "%APP%" exit /b 1

echo   Now starting the app in the foreground. This window waits until it
echo   closes -- that is deliberate, so an immediate exit shows a code.
echo.

set "CRASH=%~dp0Claude outputs\app-stderr.txt"
set RUST_BACKTRACE=full

rem The app is a GUI binary with no console of its own, so a panic message goes
rem nowhere -- unless the handles it inherits are pointed at a file. That is the
rem whole reason this line looks the way it does.
"%APP%" > "%CRASH%" 2>&1
set "CODE=%ERRORLEVEL%"

echo   The app exited with code %CODE%.
echo.

echo. >> "%OUT%"
echo -- foreground launch -- >> "%OUT%"
echo exit code: %CODE% >> "%OUT%"
echo (-1073740791 is 0xC0000409: a Rust abort, i.e. a panic) >> "%OUT%"
echo. >> "%OUT%"
echo -- what the app printed on its way out -- >> "%OUT%"
type "%CRASH%" >> "%OUT%" 2>&1
echo. >> "%OUT%"
echo -- startup error log, if it wrote one -- >> "%OUT%"
powershell -NoProfile -Command "if (Test-Path \"$env:APPDATA\agent-harness\logs\startup-error.log\") { Get-Content -Path \"$env:APPDATA\agent-harness\logs\startup-error.log\" } else { 'none' }" >> "%OUT%" 2>&1
echo. >> "%OUT%"
echo -- daemon-output.log: everything the spawned daemon printed -- >> "%OUT%"
powershell -NoProfile -Command "if (Test-Path \"$env:APPDATA\agent-harness\logs\daemon-output.log\") { Get-Content -Path \"$env:APPDATA\agent-harness\logs\daemon-output.log\" } else { 'no daemon-output.log' }" >> "%OUT%" 2>&1
echo. >> "%OUT%"
echo -- the spawn, as Windows saw it -- >> "%OUT%"
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId,CommandLine | Format-List | Out-String" >> "%OUT%" 2>&1
echo. >> "%OUT%"
echo -- daemon log, after that run -- >> "%OUT%"
powershell -NoProfile -Command "if (Test-Path \"$env:APPDATA\agent-harness\logs\daemon.log\") { Get-Content -Tail 120 -Path \"$env:APPDATA\agent-harness\logs\daemon.log\" } else { 'no log file' }" >> "%OUT%" 2>&1

echo   The report now includes that exit code and the tail of the log.
echo.
pause
exit /b 0


:report
echo == Workspace diagnostics ==
echo when: %DATE% %TIME%
echo user: %USERNAME%
echo host: %COMPUTERNAME%
echo.

echo -- the app --
echo expected: %APP%
if exist "%APP%" echo status:   PRESENT
if not exist "%APP%" echo status:   MISSING
echo.
echo any copy anywhere under LOCALAPPDATA:
dir /b /s "%LOCALAPPDATA%\harness-desktop.exe" 2>nul
echo (end)
echo.

echo -- install directory, top level --
dir /a "%DIR%" 2>&1
echo.

echo -- packaged daemon, top level --
dir /a "%DIR%\daemon" 2>&1
echo.

echo -- bundled node runtime --
if exist "%DIR%\daemon\runtime\node.exe" "%DIR%\daemon\runtime\node.exe" --version 2>&1
if not exist "%DIR%\daemon\runtime\node.exe" echo node.exe MISSING from the packaged runtime
echo.

echo -- data directory --
echo %DATA%
dir /a "%DATA%" 2>&1
echo.

echo -- logs --
dir /a "%DATA%\logs" 2>&1
echo.
powershell -NoProfile -Command "if (Test-Path \"$env:APPDATA\agent-harness\logs\daemon.log\") { Get-Content -Tail 120 -Path \"$env:APPDATA\agent-harness\logs\daemon.log\" } else { 'no daemon.log -- the daemon has never written one' }" 2>&1
echo.

echo -- start menu shortcut --
dir /a "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Workspace.lnk" 2>&1
echo.

echo -- uninstall entry --
reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall" /s /f "Workspace" 2>&1
echo.

echo -- how this machine handles .cmd --
assoc .cmd 2>&1
ftype cmdfile 2>&1
echo.

echo -- alternate data streams on the launchers (mark of the web) --
dir /r "%~dp0*.cmd" 2>&1
echo.

echo -- toolchain --
where node 2>&1
node --version 2>&1
where pnpm 2>&1
pnpm --version 2>&1
where cargo 2>&1
echo.

echo -- is anything already holding the daemon port --
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8787 -ErrorAction SilentlyContinue | Format-Table -AutoSize | Out-String" 2>&1
echo (end)
exit /b 0
