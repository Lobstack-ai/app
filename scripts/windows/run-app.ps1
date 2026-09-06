<#
.SYNOPSIS
  Run the real desktop app -- a native window, no installer.

.DESCRIPTION
  Starts the Tauri shell against the workspace. This is the actual application:
  a native window with the client inside it, and the daemon spawned as a child
  process that dies with the window.

  The first run compiles the Rust shell, which takes 5-15 minutes on a cold
  cargo cache. Every run after that is seconds. If you would rather not wait,
  run-web.ps1 gives you the same product in a browser immediately.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\windows\run-app.ps1
#>
[CmdletBinding()]
param([switch]$SkipInstall)

. "$PSScriptRoot\common.ps1"

$root = Get-RepoRoot
$log = Start-BuildLog -Root $root -Name 'dev-log.txt'

Write-Host "`n  Workspace  $root" -ForegroundColor White
if ($log) { Write-Host "  Log        $log" -ForegroundColor DarkGray }

if (-not (Test-Prerequisites -Level app)) {
    Write-Host "`nInstall what is missing above, reopen this terminal, and run me again." -ForegroundColor Yellow
    Write-Host "In the meantime, scripts\windows\run-web.ps1 needs none of it.`n" -ForegroundColor Yellow
    exit 1
}

if (-not $SkipInstall) { Install-Workspace -Root $root }

# Tauri copies `bundle.resources` into the target directory before it compiles,
# and refuses to build if a listed path is missing. A development build does not
# want a 140 MB packaged daemon -- it runs the server from source -- but the
# directory still has to exist for the build to get started. An empty one is
# exactly right: the shell looks for `daemon.mjs` inside it, finds nothing, and
# takes the source path.
$resources = Join-Path $root 'apps\desktop\src-tauri\resources\daemon'
if (-not (Test-Path $resources)) {
    New-Item -ItemType Directory -Force -Path $resources | Out-Null
    Write-Ok 'Prepared an empty resources directory (dev builds run from source)'
}

Write-Step 'Starting the desktop app'
Write-Note 'First run compiles the Rust shell. Later runs are fast.'
Write-Note 'Close the window to stop; the daemon goes with it.'

Push-Location $root
try {
    Invoke-Tool -Exe (Get-Tool 'pnpm') `
        -Arguments @('--filter', '@harness/desktop', 'exec', 'tauri', 'dev') `
        -What 'tauri dev'
} finally { Pop-Location }

Stop-BuildLog
