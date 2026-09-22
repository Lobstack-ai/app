; Stop the app's processes before the installer touches the files they hold open.
;
; ── THE FAILURE ───────────────────────────────────────────────────────────────
;
;     Error opening file for writing:
;     C:\Users\...\Lob Bot\daemon\node_modules\better-sqlite3\build\Release\
;     better_sqlite3.node
;
;     Click Abort to stop the installation, Retry to try again, or
;     Ignore to skip this file.
;
; Windows will not overwrite an image that is mapped into a live process. Lob
; Bot is three kinds of process -- the shell `Lob Bot.exe`, the daemon
; `daemon\runtime\node.exe`, and the connector MCP servers launched from that
; same runtime -- and the template checks only the first:
;
;     !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" ...
;
; So an install proceeded with the daemon still running and stopped on the first
; file it had mapped. Abort loses the install; Ignore installs an app whose
; SQLite binding is the previous version's file, or absent.
;
; ── WHAT WAS TRIED IN 0.4.2, AND WHY IT DID NOT WORK ──────────────────────────
;
; This hook previously registered `daemon\runtime\node.exe` with the Restart
; Manager and let `RmShutdown` handle whatever was using it. It shipped, and the
; same dialog came back on the same file.
;
; RmGetList discovers processes as *applications*: ones that registered with the
; Restart Manager, own a top-level window, or run as a service. `Lob Bot.exe` is
; discoverable because a Tauri window is. The daemon is a console-less node.exe
; that registers nothing and owns no window, so RmGetList answered
; ERROR_SUCCESS -- "nothing is using this file" -- and the install walked into
; the failure believing it had checked.
;
; The lesson is narrower than "the Restart Manager is no good": it answers
; reliably for things a user could point at and close, and the daemon is not one
; of those. So the graceful check below is still made for the window, where it
; works and where asking first is the right manners. The daemon is dealt with by
; something that does not depend on being discoverable.
;
; ── WHAT IS DONE INSTEAD ──────────────────────────────────────────────────────
;
; `stop-processes.ps1`, next to this file, stops every process whose image lies
; inside $INSTDIR. That is precise by construction -- it is our own directory,
; so it cannot match another vendor's Node or another copy of this app -- and it
; needs no process name, which is what makes it cover the MCP servers too. The
; long comment at the top of that script has the reasoning; this file's job is
; to get it to run at the right moment, twice, and to say so out loud.
;
; ── ORDER, AND WHY IT IS THIS ORDER ───────────────────────────────────────────
;
; The graceful check runs first. With the app open and the installer launched by
; hand, the user gets the prompt in the app's own wording and can cancel; under
; /P, which is how the updater invokes it, the same macro shuts the window down
; without asking. Only what is left after that gets stopped without ceremony,
; which by then is a daemon nobody can see and nobody would miss.
;
; The template runs its own copy of the same check immediately after this hook.
; By then there is nothing running, so it is a no-op -- but it is left to run,
; because a hook that depends on the template not doing its job is a hook that
; breaks the next time the template changes.
;
; ── EVERY FAILURE PATH IS A NO-OP ─────────────────────────────────────────────
;
; A first install has no $INSTDIR to sweep and skips it. A machine with no
; PowerShell, a blocked execution policy, or a broken CIM store gets a line in
; the installer log and an install that proceeds exactly as it did before this
; hook existed. Nothing here can turn a working install into a failed one.

!include LogicLib.nsh
!include FileFunc.nsh

; Resolved at compile time, relative to this file. The bundler copies the hooks
; file into its own build directory and includes it by absolute path, so a bare
; relative path here would resolve against makensis's working directory and find
; nothing. `${__FILEDIR__}` is the only spelling that is correct in both.
!define LOBBOT_SWEEP_SRC "${__FILEDIR__}\stop-processes.ps1"
!define LOBBOT_SWEEP_DST "$PLUGINSDIR\lobbot-stop-processes.ps1"

!macro LobBotStopOurProcesses
  ; Ask about the window first, in the product's own words.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  ; Nothing to sweep before the first install.
  ${If} ${FileExists} "$INSTDIR\*.*"
    InitPluginsDir
    File "/oname=${LOBBOT_SWEEP_DST}" "${LOBBOT_SWEEP_SRC}"

    ; Passed to the script so that running setup.exe from inside the install
    ; directory cannot make the sweep kill the installer running it.
    System::Call 'kernel32::GetCurrentProcessId()i.r0'

    DetailPrint "Stopping anything still running in $INSTDIR..."

    ; The absolute path first: PATH is not something an installer should have
    ; opinions about. `$SYSDIR` is SysWOW64 in this 32-bit installer on 64-bit
    ; Windows, where the 32-bit PowerShell is perfectly able to enumerate and
    ; stop 64-bit processes -- CIM is not architecture-bound and neither is
    ; TerminateProcess.
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${LOBBOT_SWEEP_DST}" -Dir "$INSTDIR" -ExcludePid $0'
    Pop $1

    ; "error" means the executable could not be started at all, which happens on
    ; a machine where PowerShell has been moved or removed. Worth one more try
    ; through PATH before giving up on it.
    ${If} $1 == "error"
      nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${LOBBOT_SWEEP_DST}" -Dir "$INSTDIR" -ExcludePid $0'
      Pop $1
    ${EndIf}

    ${If} $1 == 0
      DetailPrint "Nothing of ours is running."
    ${Else}
      ; Said plainly, and not fatal. The install may well still succeed -- the
      ; surviving process might hold nothing this version replaces -- and
      ; aborting here would turn a maybe into a certain failure. If it does
      ; fail, this line is directly above the file error in the same log and
      ; names the thing to close.
      DetailPrint "Could not confirm everything stopped (result: $1)."
      DetailPrint "If a file cannot be written below, quit Lob Bot -- including from the tray -- and run this installer again."
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro LobBotStopOurProcesses
!macroend

; The uninstaller has the identical gap: it removes $INSTDIR after checking only
; `Lob Bot.exe`, so a running daemon leaves its own directory behind -- and the
; next install then writes into the wreckage, which is a worse bug than this one
; because it presents as a fresh install that does not work.
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro LobBotStopOurProcesses
!macroend
