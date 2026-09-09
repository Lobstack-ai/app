<#
.SYNOPSIS
  Delete every build artefact and rebuild the desktop app from nothing.

.DESCRIPTION
  A from-zero rebuild: node_modules, the Rust target directory, the client
  bundle and the packaged daemon all go, then everything is rebuilt and the
  installer is run.

  It also writes down what it found before touching anything -- every node,
  npm, npx and pnpm on PATH, with the contents of each shim. That is not
  padding. This machine has several of each, some of them extensionless shell
  scripts meant for Git Bash, and an error that has survived four rounds of
  fixes ("EISDIR: lstat 'C:'") is Node being handed a mangled argument by one
  of them. The report is how we find out which.

  Expect 15-25 minutes: the Rust shell compiles from scratch.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\windows\clean-rebuild.ps1
#>
[CmdletBinding()]
param([switch]$SkipInstall)

. "$PSScriptRoot\common.ps1"

$root = Get-RepoRoot
$log = Start-BuildLog -Root $root -Name 'clean-rebuild-log.txt'

Write-Host "`n  Clean rebuild" -ForegroundColor White
Write-Host "  Workspace  $root" -ForegroundColor DarkGray
if ($log) { Write-Host "  Log        $log" -ForegroundColor DarkGray }

# ------------------------------------------------------------------
# 1. What is actually on this machine
# ------------------------------------------------------------------

Write-Step 'What is on PATH'

foreach ($tool in @('node', 'npm', 'npx', 'pnpm', 'corepack')) {
    $found = @(Get-Command $tool -All -ErrorAction SilentlyContinue)
    if ($found.Count -eq 0) {
        Write-Warn "$tool : not found"
        continue
    }
    Write-Host "    $tool" -ForegroundColor White
    foreach ($c in $found) {
        $src = $c.Source
        if (-not $src) { $src = "($($c.CommandType))" }
        Write-Note $src

        # Dump the shim. A launcher that mangles its arguments does it in
        # plain text, and this is the only place that text has ever been
        # visible. Binaries are skipped by looking for a NUL byte rather than
        # by extension, because the interesting files are the ones with no
        # extension at all.
        if ($src -and (Test-Path $src -PathType Leaf)) {
            $size = (Get-Item $src).Length
            if ($size -gt 8192) {
                Write-Host "             | ($size bytes -- too big to be a shim, skipped)" -ForegroundColor DarkGray
            } else {
                $head = [System.IO.File]::ReadAllBytes($src) | Select-Object -First 512
                if ($head -contains 0) {
                    Write-Host "             | (binary, $size bytes)" -ForegroundColor DarkGray
                } else {
                    Get-Content $src -ErrorAction SilentlyContinue | ForEach-Object {
                        Write-Host "             | $_" -ForegroundColor DarkGray
                    }
                }
            }
        }
    }
}

Write-Step 'Versions, from the executables we will actually use'
foreach ($tool in @('node', 'pnpm')) {
    try {
        $exe = Get-Tool $tool
        $v = & $exe --version 2>&1 | Select-Object -First 1
        Write-Ok "$tool $v   ($exe)"
    } catch {
        Write-Fail "$tool : $($_.Exception.Message)"
    }
}

# ------------------------------------------------------------------
# 2. Delete everything that is generated
# ------------------------------------------------------------------

Write-Step 'Removing every build artefact'

$targets = @(
    'node_modules',
    'apps\desktop\node_modules',
    'apps\desktop\src-tauri\target',
    'apps\desktop\src-tauri\resources\daemon',
    'packages\ui\dist',
    'packages\ui\node_modules',
    'packages\core\node_modules',
    'packages\store\node_modules',
    'packages\runtime\node_modules',
    'packages\server\node_modules',
    'packages\browser\node_modules',
    'packages\cli\node_modules'
)

foreach ($rel in $targets) {
    $path = Join-Path $root $rel
    if (-not (Test-Path $path)) { continue }
    try {
        Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop
        Write-Ok "removed $rel"
    } catch {
        # Not fatal on its own -- a locked target directory usually means the
        # app is still running, and saying which is more use than stopping.
        Write-Warn "could not remove $rel : $($_.Exception.Message)"
        Write-Note 'Close the app and any terminal sitting in this folder, then run me again.'
    }
}

# The lockfile stays. Deleting it turns a rebuild into an upgrade, and
# resolving to newer versions is not what anyone asking for a clean build
# wants to debug at the same time.
Write-Note 'pnpm-lock.yaml kept: a clean build, not an upgrade.'

# ------------------------------------------------------------------
# 3. Build it back
# ------------------------------------------------------------------

if (-not (Test-Prerequisites -Level app)) {
    Write-Host "`nInstall what is missing above and run me again.`n" -ForegroundColor Yellow
    Stop-BuildLog
    exit 1
}

$pnpm = Get-Tool 'pnpm'
$node = Get-Tool 'node'

Push-Location $root
try {
    Write-Step 'Installing dependencies from nothing'
    Invoke-Tool -Exe $pnpm -Arguments @('install') -What 'pnpm install'

    Write-Step 'Recording the workspace path for the installed app'
    $manifest = Join-Path $root 'apps\desktop\src-tauri\workspace.json'
    @{
        _comment      = 'Written by scripts/windows/clean-rebuild.ps1.'
        workspaceRoot = $root
        recordedAt    = (Get-Date).ToString('o')
    } | ConvertTo-Json | Set-Content -Path $manifest -Encoding UTF8
    Write-Ok $root

    Write-Step 'Packaging the daemon'
    Invoke-Tool -Exe $node `
        -Arguments @((Join-Path $root 'scripts\package-daemon.mjs')) `
        -What 'packaging the daemon'

    Write-Step 'Building the client'
    Invoke-Tool -Exe $pnpm -Arguments @('--filter', '@harness/ui', 'build') -What 'the client build'

    Write-Step 'Building the installer'
    Write-Note 'Rust compiles from scratch here: 15 minutes is normal.'
    Invoke-Tool -Exe $pnpm `
        -Arguments @('--filter', '@harness/desktop', 'exec', 'tauri', 'build') `
        -What 'the Tauri build'
} catch {
    Write-Fail $_.Exception.Message
    Write-Host ''
    Write-Note 'The step above is the one that failed, and the line beginning'
    Write-Note '"run:" just before it is the exact command. Send the log:'
    if ($log) { Write-Note $log }
    Pop-Location
    Stop-BuildLog
    exit 1
} finally {
    if ((Get-Location).Path -eq $root) { Pop-Location }
}

# ------------------------------------------------------------------
# 4. Hand back the installer
# ------------------------------------------------------------------

$bundle = Join-Path $root 'apps\desktop\src-tauri\target\release\bundle'
$installer = Get-ChildItem -Path $bundle -Recurse -Include '*.exe', '*.msi' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1

if (-not $installer) {
    Write-Fail "The build reported success but no installer landed under $bundle"
    Stop-BuildLog
    exit 1
}

Write-Step 'Built'
Write-Ok $installer.FullName
Write-Note ("{0:N1} MB" -f ($installer.Length / 1MB))

if (-not $SkipInstall) {
    Write-Step 'Running the installer'
    Write-Note 'SmartScreen will warn: "More info", then "Run anyway". The build is unsigned.'
    Start-Process $installer.FullName
}

Write-Host ''
Stop-BuildLog
