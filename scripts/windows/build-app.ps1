<#
.SYNOPSIS
  Build a Windows installer for the desktop app.

.DESCRIPTION
  Produces an .exe installer under
  apps\desktop\src-tauri\target\release\bundle\nsis\, installs per-user (no
  admin prompt), and puts the app in your Start menu.

  The installed app is standalone. Before building, this packages the daemon
  into the app: the server bundled to one file, a Node runtime (including npm
  and npx, which every connector needs), and the one native module. That adds
  about 140 MB to the build and a minute to the run, and it is what lets the
  app start on a machine that has never seen this folder and has no Node
  installed. You can move or delete this workspace afterwards.

  The browser connector is the exception -- Playwright is not bundled, because
  it and its Chromium would treble the installer. Run
  `node scripts/package-daemon.mjs --with-browser` first if you want it.

  It is still unsigned, so SmartScreen will warn on first run.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\windows\build-app.ps1
#>
[CmdletBinding()]
param([switch]$SkipInstall, [switch]$Install)

. "$PSScriptRoot\common.ps1"

$root = Get-RepoRoot
$log = Start-BuildLog -Root $root

Write-Host "`n  Workspace  $root" -ForegroundColor White
if ($log) { Write-Host "  Log        $log" -ForegroundColor DarkGray }

if (-not (Test-Prerequisites -Level app)) {
    Write-Host "`nInstall what is missing above, reopen this terminal, and run me again." -ForegroundColor Yellow
    Write-Host "In the meantime, scripts\windows\run-web.ps1 needs none of it.`n" -ForegroundColor Yellow
    Stop-BuildLog
    exit 1
}

if (-not $SkipInstall) { Install-Workspace -Root $root }

# Record where the workspace is, so the installed app can find the daemon.
# Without this the app launches from the Start menu with some arbitrary working
# directory, finds no workspace, and sits on "Connecting..." with nothing on
# screen explaining why.
Write-Step 'Recording the workspace path for the installed app'
$manifest = Join-Path $root 'apps\desktop\src-tauri\workspace.json'
@{
    _comment      = 'Written by scripts/windows/build-app.ps1. The installed app reads this to find the workspace it runs the daemon from.'
    workspaceRoot = $root
    recordedAt    = (Get-Date).ToString('o')
} | ConvertTo-Json | Set-Content -Path $manifest -Encoding UTF8
Write-Ok $root

Write-Step 'Packaging the daemon'
Write-Note 'Bundles the server and copies a Node runtime into the app.'
Push-Location $root
try {
    # Absolute path, and a node resolved to a real executable. A relative
    # script path plus whichever `node` happened to win name resolution is
    # what produced "EISDIR: lstat 'C:'" -- an error from inside Node's module
    # loader that names nothing you can act on.
    Invoke-Tool -Exe (Get-Tool 'node') `
        -Arguments @((Join-Path $root 'scripts\package-daemon.mjs')) `
        -What 'packaging the daemon'
    Write-Ok 'Daemon packaged'
} finally { Pop-Location }

Write-Step 'Building the installer'
Write-Note 'First build compiles the Rust shell: 5-15 minutes cold, minutes after.'

Push-Location $root
try {
    Invoke-Tool -Exe (Get-Tool 'pnpm') `
        -Arguments @('--filter', '@harness/desktop', 'exec', 'tauri', 'build') `
        -What 'the Tauri build'
} finally { Pop-Location }

$bundle = Join-Path $root 'apps\desktop\src-tauri\target\release\bundle'
$installer = Get-ChildItem -Path $bundle -Recurse -Include '*.exe', '*.msi' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1

if (-not $installer) {
    Write-Fail "The build reported success but no installer landed under $bundle"
    Stop-BuildLog
    exit 1
}

Write-Step 'Done'
Write-Ok $installer.FullName
Write-Note ("{0:N1} MB" -f ($installer.Length / 1MB))
Write-Note 'It installs per-user, so Windows will not ask for admin.'
Write-Note 'SmartScreen will warn on first run: the build is unsigned. "More info" then "Run anyway".'

if ($Install) {
    Write-Step 'Running the installer'
    Start-Process $installer.FullName
} else {
    Write-Host "`n  Run it with:  " -NoNewline
    Write-Host "`"$($installer.FullName)`"" -ForegroundColor White
    Write-Host "  or re-run this script with -Install to launch it now.`n"
}

Stop-BuildLog
