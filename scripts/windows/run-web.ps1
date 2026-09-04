<#
.SYNOPSIS
  The fastest way to have this in your hands. No Rust, no compiler.

.DESCRIPTION
  Installs dependencies, builds the client, starts the daemon serving it, and
  opens your browser. About two minutes on a cold start, seconds after that.

  This is the whole product -- the same client, the same daemon, the same
  protocol -- just in a browser tab instead of a native window. Use it to try
  the thing while the desktop build compiles.

  Ctrl+C stops the daemon.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\windows\run-web.ps1
#>
[CmdletBinding()]
param(
    [int]$Port = 8787,
    [ValidateSet('mock', 'copilot')] [string]$Engine = 'mock',
    [switch]$SkipInstall
)

. "$PSScriptRoot\common.ps1"

$root = Get-RepoRoot
Write-Host "`n  Workspace  $root" -ForegroundColor White

if (-not (Test-Prerequisites -Level web)) {
    Write-Host "`nInstall what is missing above, reopen this terminal, and run me again.`n" -ForegroundColor Yellow
    exit 1
}

if (-not $SkipInstall) { Install-Workspace -Root $root }
Build-Client -Root $root

$dist = Join-Path $root 'packages\ui\dist'

Write-Step "Starting the daemon on port $Port"
Write-Note "engine: $Engine   (mock needs no credentials and behaves like the real one)"
Write-Note 'Ctrl+C stops it.'

# Open the browser once the socket is actually answering, so the first thing
# you see is the workspace rather than a connection error.
$opener = Start-Job -ScriptBlock {
    param($p)
    for ($i = 0; $i -lt 60; $i++) {
        try {
            $r = Invoke-WebRequest "http://127.0.0.1:$p/healthz" -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -eq 200) { Start-Process "http://127.0.0.1:$p/"; return }
        } catch { Start-Sleep -Milliseconds 500 }
    }
} -ArgumentList $Port

Push-Location (Join-Path $root 'packages\server')
try {
    & npx tsx src/main.ts --engine=$Engine --port=$Port --ui-dir=$dist
} finally {
    Pop-Location
    Stop-Job $opener -ErrorAction SilentlyContinue
    Remove-Job $opener -ErrorAction SilentlyContinue
}
