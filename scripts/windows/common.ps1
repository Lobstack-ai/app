# Shared prerequisite checks for the Windows scripts.
#
# Dot-source this; it defines the helpers and does nothing on its own.
#
# The point of all of it is that a missing tool should say which tool, how to
# get it, and how long it will take -- not fail three minutes into a build with
# a linker error.

$ErrorActionPreference = 'Stop'

function Write-Step   { param($m) Write-Host "`n==> $m" -ForegroundColor Cyan }
function Write-Ok     { param($m) Write-Host "    [ok] $m" -ForegroundColor Green }
function Write-Warn   { param($m) Write-Host "    [!]  $m" -ForegroundColor Yellow }
function Write-Fail   { param($m) Write-Host "    [x]  $m" -ForegroundColor Red }
function Write-Note   { param($m) Write-Host "         $m" -ForegroundColor DarkGray }

function Get-RepoRoot {
    # The scripts live in <repo>/scripts/windows, so the root is two up.
    $root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
    if (-not (Test-Path (Join-Path $root 'pnpm-workspace.yaml'))) {
        throw "This does not look like the workspace root: $root"
    }
    return $root.Path
}

function Test-Command {
    param([string]$Name)
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Get-VersionLine {
    # NOT $Args: that is a PowerShell automatic variable, and binding a
    # parameter to it means the default here is silently replaced by the
    # caller's (empty) automatic one -- so every version check ran the bare
    # executable and got no version back.
    param([string]$Exe, [string[]]$Arguments = @('--version'))
    try { return (& $Exe @Arguments 2>&1 | Select-Object -First 1) } catch { return $null }
}

<#
Check what is needed for a given job.

  -Level web      node + pnpm only. No compiler, no Rust.
  -Level app      the above plus Rust and the MSVC linker, for a Tauri build.

Returns $true when everything needed is present.
#>
function Test-Prerequisites {
    param([ValidateSet('web', 'app')] [string]$Level = 'web')

    # Report every problem in one pass. With the script-level 'Stop' preference
    # still in force, the first missing tool would abort and the user would fix
    # things one round trip at a time.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        return Invoke-PrerequisiteChecks -Level $Level
    } finally {
        $ErrorActionPreference = $previous
    }
}

function Invoke-PrerequisiteChecks {
    param([ValidateSet('web', 'app')] [string]$Level = 'web')

    $ok = $true
    Write-Step 'Checking what you have'

    if (Test-Command 'node') {
        $v = Get-VersionLine 'node'
        # better-sqlite3 and the daemon both assume a modern runtime.
        $major = 0
        if ($v -match 'v(\d+)\.') { $major = [int]$Matches[1] }
        if ($major -ge 20) { Write-Ok "Node $v" }
        else {
            Write-Fail "Node $v is too old; 20 or newer is needed"
            Write-Note 'https://nodejs.org  (the LTS installer is fine)'
            $ok = $false
        }
    } else {
        Write-Fail 'Node is not installed, or not on PATH'
        Write-Note 'https://nodejs.org  (the LTS installer is fine)'
        $ok = $false
    }

    if (Test-Command 'pnpm') {
        Write-Ok "pnpm $(Get-VersionLine 'pnpm')"
    } elseif (Test-Command 'corepack') {
        Write-Warn 'pnpm is missing but corepack is here; enabling it'
        try {
            & corepack enable | Out-Null
            & corepack prepare pnpm@10 --activate | Out-Null
            Write-Ok "pnpm $(Get-VersionLine 'pnpm')"
        } catch {
            Write-Fail 'corepack could not enable pnpm'
            Write-Note 'Run:  npm install -g pnpm'
            $ok = $false
        }
    } else {
        Write-Fail 'pnpm is not installed'
        Write-Note 'Run:  npm install -g pnpm'
        $ok = $false
    }

    if ($Level -eq 'app') {
        if (Test-Command 'cargo') {
            Write-Ok "Rust $(Get-VersionLine 'rustc')"
        } else {
            Write-Fail 'Rust is not installed, or not on PATH'
            Write-Note 'https://rustup.rs  -- then reopen this terminal'
            $ok = $false
        }

        # Tauri links against the MSVC toolchain on Windows. Without it the
        # build gets a long way in and then dies on `link.exe not found`, which
        # is a miserable way to discover it.
        $hasLink = Test-Command 'link'
        $programFilesX86 = ${env:ProgramFiles(x86)}
        $vsWhere = if ($programFilesX86) {
            Join-Path $programFilesX86 'Microsoft Visual Studio\Installer\vswhere.exe'
        } else { $null }
        $hasVs = $false
        if ($vsWhere -and (Test-Path $vsWhere)) {
            $found = & $vsWhere -latest -products * `
                -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
                -property installationPath 2>$null
            $hasVs = [bool]$found
        }
        if ($hasLink -or $hasVs) {
            Write-Ok 'MSVC build tools'
        } else {
            Write-Fail 'The MSVC build tools are missing (Rust needs them to link on Windows)'
            Write-Note 'Install "Desktop development with C++" from the Visual Studio Build Tools:'
            Write-Note 'https://visualstudio.microsoft.com/visual-cpp-build-tools/'
            Write-Note 'Roughly 2-4 GB and 10 minutes. Reopen this terminal afterwards.'
            $ok = $false
        }

        # WebView2 ships with Windows 11 and current Windows 10, so this is a
        # note rather than a hard failure.
        $wv = 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
        if (Test-Path $wv) { Write-Ok 'WebView2 runtime' }
        else { Write-Warn 'WebView2 was not detected; Windows 11 has it built in, so this is usually fine' }
    }

    return $ok
}

function Get-Tool {
    <#
    Resolve a tool name to one concrete executable.

    This machine can have more than one of these on PATH: npm's global bin and
    a standalone pnpm install both provide `pnpm`, and the extensionless files
    in npm's directory are *shell* scripts meant for Git Bash, not something
    Windows runs. Letting name resolution pick is how a build ends up handing
    node a mangled argument and dying on `EISDIR: lstat 'C:'` -- an error that
    names nothing you can act on.

    So: pick the file ourselves, prefer a real .exe/.cmd/.bat, and say which.
    #>
    param([string]$Name)

    $all = @(Get-Command $Name -All -ErrorAction SilentlyContinue)
    if ($all.Count -eq 0) { throw "$Name is not installed, or not on PATH" }

    $runnable = $all | Where-Object {
        $_.CommandType -eq 'Application' -and $_.Source -match '\.(exe|cmd|bat)$'
    } | Select-Object -First 1

    if (-not $runnable) { $runnable = $all | Select-Object -First 1 }

    if ($all.Count -gt 1) {
        Write-Note ("{0}: {1} on PATH, using {2}" -f $Name, $all.Count, $runnable.Source)
    }
    return $runnable.Source
}

function Invoke-Tool {
    <#
    Run a tool and fail loudly, naming the exact command line.

    Every failure this script has produced so far has been a stack trace from
    something three levels down, with no indication of what was invoked. The
    command line is the one piece of information that makes such a trace
    actionable, and it costs one line to print.
    #>
    param([string]$Exe, [string[]]$Arguments = @(), [string]$What = 'the command')

    Write-Note ("run: `"{0}`" {1}" -f $Exe, ($Arguments -join ' '))
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw ("{0} failed with exit code {1}`n         `"{2}`" {3}" -f $What, $LASTEXITCODE, $Exe, ($Arguments -join ' '))
    }
}

function Start-BuildLog {
    <#
    Write everything this build prints to a file, as well as the screen.

    Not for the user -- for whoever they are asking for help. A build that
    fails at minute nine leaves a console someone has to select, copy and
    paste, and what arrives is usually the last ten lines rather than the ones
    that matter. A transcript beside the launcher is the whole thing.
    #>
    param([string]$Root, [string]$Name = 'build-log.txt')

    $candidates = @(
        (Join-Path (Split-Path $Root -Parent) 'Claude outputs'),
        $Root
    )
    foreach ($dir in $candidates) {
        if (-not (Test-Path $dir)) { continue }
        $path = Join-Path $dir $Name
        try {
            Start-Transcript -Path $path -Force | Out-Null
            return $path
        } catch {
            continue
        }
    }
    return $null
}

function Stop-BuildLog {
    try { Stop-Transcript | Out-Null } catch { }
}

function Install-Workspace {
    param([string]$Root)
    Write-Step 'Installing dependencies'
    Push-Location $Root
    try {
        Invoke-Tool -Exe (Get-Tool 'pnpm') -Arguments @('install') -What 'pnpm install'
        Write-Ok 'Dependencies installed'
    } finally { Pop-Location }
}

function Build-Client {
    param([string]$Root)
    Write-Step 'Building the client'
    Push-Location $Root
    try {
        Invoke-Tool -Exe (Get-Tool 'pnpm') -Arguments @('--filter', '@harness/ui', 'build') -What 'the client build'
        Write-Ok 'Client built'
    } finally { Pop-Location }
}
