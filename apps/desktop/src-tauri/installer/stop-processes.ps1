<#
  Stop everything running out of the install directory, so the installer can
  write to it.

  ── WHAT THIS IS FOR ──────────────────────────────────────────────────────────

  The app is not one process. The shell is `Lobstack.exe`; the daemon is
  `daemon\runtime\node.exe` running `daemon.mjs`, with the SQLite native module
  mapped into it; and the connector MCP servers are further processes launched
  from that same `node.exe`. Windows will not let anybody overwrite an
  executable image that is mapped into a live process, so while any one of them
  is running the installer stops on:

      Error opening file for writing:
      ...\daemon\node_modules\better-sqlite3\build\Release\better_sqlite3.node

      Click Abort to stop the installation, Retry to try again, or
      Ignore to skip this file.

  Abort loses the install. Ignore is worse: it produces an app whose SQLite
  binding is a file from the previous version, or missing outright.

  ── WHY THE INSTALLER HAS TO DO THIS ──────────────────────────────────────────

  The app-side causes are all fixed. `stop_daemon_for_update` stops the daemon
  between downloading an update and installing it, and `tie_to_this_process`
  puts the daemon in a job object with JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, so
  the kernel kills it whenever the shell ends -- cleanly, by crash, or by Task
  Manager.

  Both of those live in the shell, and the shell that runs an update is the OLD
  one. Neither helps a machine that has an orphaned daemon left over from a
  version that shipped before them, and that orphan is exactly what is holding
  the file. The installer is the only new part of an upgrade, so the installer
  is the only thing that can clear it.

  It stays useful afterwards. A daemon can outlive its shell through a kernel
  bug, a debugger, or someone ending the wrong task, and an installer that only
  succeeds against a tidy machine is an installer that fails in front of a user.

  ── WHY NOT THE RESTART MANAGER ───────────────────────────────────────────────

  The previous version of this asked the Restart Manager: it registered
  `daemon\runtime\node.exe` as a resource and let `RmShutdown` deal with
  whatever was using it. That shipped in 0.4.2 and did not work -- the same
  dialog came back on the same file.

  RmGetList reports processes it can discover as *applications*: ones that
  registered with the Restart Manager, or that own a top-level window, or that
  run as a service. That is why registering `Lobstack.exe` works -- a Tauri
  window is discoverable. The daemon is a console-less `node.exe` that
  registered nothing and owns no window, so RmGetList returns ERROR_SUCCESS --
  "nothing is using this file" -- and the installer proceeds into the failure.

  ── WHY NOT A KILL BY NAME ────────────────────────────────────────────────────

  `nsis_process::KillProcess` matches on the process name alone, and the
  daemon's name is `node.exe`. Killing every `node.exe` on the machine to
  install a chat app is not a trade anyone would accept, and the people most
  likely to have other Node processes running are the people this app is for.

  ── WHAT THIS DOES INSTEAD ────────────────────────────────────────────────────

  It asks the question that has a correct answer, and asks it about our own
  directory rather than about a process name: *which processes are running from
  an image inside the folder this installer is about to overwrite?*

  Win32_Process.ExecutablePath is the image a process was started from. A path
  prefix test against $INSTDIR is precise by construction -- it cannot match
  another vendor's Node, another copy of this app somewhere else, or anything
  the user cares about -- and it catches every process this app has, including
  the npx-launched MCP servers, whose scripts live in a package cache but whose
  image is this bundled runtime.

  Exit codes: 0 if nothing of ours is left running, 1 if something survived.
  The caller prints the output into the installer's log, which is where a person
  debugging a failed install will look.
#>

[CmdletBinding()]
param(
  # The install directory. Everything running from inside it is stopped.
  [Parameter(Mandatory = $true)]
  [string] $Dir,

  # A process id to leave alone. The installer passes its own, so that running
  # setup.exe from inside the install directory cannot make it kill itself.
  [int] $ExcludePid = 0
)

# Nothing here is worth failing the install over: a machine where CIM is broken
# or a process that exits between being listed and being stopped should leave
# the installer no worse off than it was before this script existed.
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'

# A prefix test is only sound against a normalised path. $INSTDIR arrives in
# whatever spelling the registry or the directory page had -- possibly with a
# trailing separator, possibly without -- and the separator matters: without it,
# "C:\...\Lobstack" would also match "C:\...\Lobstack Nightly".
$root = [System.IO.Path]::GetFullPath($Dir)
if (-not $root.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
  $root += [System.IO.Path]::DirectorySeparatorChar
}

function Get-OurProcesses {
  Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
      $_.ExecutablePath -and
      $_.ProcessId -ne $ExcludePid -and
      $_.ProcessId -ne $PID -and
      $_.ExecutablePath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)
    }
}

$doomed = @(Get-OurProcesses)

if ($doomed.Count -eq 0) {
  Write-Output "Nothing is running from $root"
  exit 0
}

# Named before they are stopped, and named individually. If this ever has to be
# explained to somebody whose install failed, the useful sentence is "it stopped
# node.exe (pid 9132)", not "it stopped 1 process".
foreach ($p in $doomed) {
  Write-Output ('Stopping {0} (pid {1})' -f $p.Name, $p.ProcessId)
}

foreach ($p in $doomed) {
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}

# Terminating a process is asynchronous, and the mapped section for
# better_sqlite3.node is not released until the kernel has finished tearing the
# address space down. Proceeding the instant Stop-Process returns reintroduces
# the very failure this script exists to prevent, as a race instead of a
# certainty -- which is worse, because it would pass a test.
#
# Ten seconds, checked four times a second. A process that has been force-killed
# and is still present after ten seconds is stuck in the kernel and will not be
# leaving; saying so is more use than waiting longer.
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 250
  if (@(Get-OurProcesses).Count -eq 0) {
    Write-Output 'All of them have exited'
    exit 0
  }
}

foreach ($p in @(Get-OurProcesses)) {
  Write-Output ('Still running: {0} (pid {1}) {2}' -f $p.Name, $p.ProcessId, $p.ExecutablePath)
}

exit 1
