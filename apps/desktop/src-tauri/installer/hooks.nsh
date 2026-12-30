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
; Windows will not overwrite an image that is mapped into a live process. The
; app is three kinds of process -- the shell `Lobstack.exe`, the daemon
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
; Restart Manager, own a top-level window, or run as a service. `Lobstack.exe` is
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

;
; ── EVERY NAME THIS PRODUCT HAS EVER HAD ──────────────────────────────────────
;
; Renaming a Tauri app is not a cosmetic change, because the bundler's template
; keys BOTH registry entries on the product name:
;
;     !define UNINSTKEY      "...\CurrentVersion\Uninstall\${PRODUCTNAME}"
;     !define MANUPRODUCTKEY "${MANUKEY}\${PRODUCTNAME}"
;
; So after a rename `RestorePreviousInstallLocation` looks under the NEW name,
; finds nothing on every machine that already has the product, and falls back to
; the default directory. The result is not an upgrade. It is a SECOND, PARALLEL
; INSTALL: two directories, two entries in Add/Remove Programs, two Start Menu
; shortcuts, two daemons.
;
; Three things then go wrong, in increasing order of how long they take to
; notice:
;
;   1. Add/Remove Programs lists the product twice.
;   2. The old daemon still holds ws://127.0.0.1:8787. The new one cannot bind,
;      and the window sits on "Connecting..." forever -- the exact symptom the
;      shell's own comments describe from the last time a daemon failed to come
;      up.
;   3. The update appears to succeed and changes nothing. The taskbar pin, the
;      Start Menu entry and the desktop shortcut all still point into the old
;      directory, so the user updates, relaunches, and gets the old build. Every
;      time, indefinitely, with no error anywhere.
;
; The third is the one worth the code below. A failed install tells you it
; failed; an update that silently no-ops does not, and the user's reasonable
; conclusion is that the product does not ship fixes.
;
; ── WHY THIS IS A LIST AND NOT A CONSTANT ─────────────────────────────────────
;
; Because it has already happened once and been undone. The app was renamed to
; "LOB" and shipped no release under that name before the rename was reverted
; pending a trademark search -- so the only machines carrying it are the ones
; that built from main during that window, which is to say the people who work
; on this. Then in 0.8.0 it happened for real: "Lob Bot", which every release
; up to 0.7.0 shipped as, became "Lobstack".
;
; That is exactly the shape of thing a constant loses. A name gets added, the
; rename gets reverted, somebody deletes the now-pointless line, and the next
; rename rediscovers all three failures above from scratch. So: a list, one
; insert per name this product has ever had, and the rule is that names are
; ADDED to it and never removed. An install under a name nobody uses any more is
; precisely what this exists to clean up, whether that name lasted three years
; or three hours.
;
; Nothing here touches data. The data folder is renamed by the app itself, the
; first time it starts (src/data_folder.rs), and the credential-store entry keeps
; its name for good (`credentialName` in product.config.json), so the workspace
; database and the vault are found by all of them.
;
!define LOBBOT_LEGACY_UNINST_ROOT "Software\Microsoft\Windows\CurrentVersion\Uninstall"

/*
 * Stop everything running out of one directory. $9 is the directory.
 *
 * Factored out because it is called once for where we are about to write, and
 * once per name a previous install may be sitting under.
 */
!macro LobBotSweepDir
  ${If} ${FileExists} "$9\*.*"
    InitPluginsDir
    File "/oname=${LOBBOT_SWEEP_DST}" "${LOBBOT_SWEEP_SRC}"

    ; Passed to the script so that running setup.exe from inside the install
    ; directory cannot make the sweep kill the installer running it.
    System::Call 'kernel32::GetCurrentProcessId()i.r0'

    DetailPrint "Stopping anything still running in $9..."

    ; The absolute path first: PATH is not something an installer should have
    ; opinions about. `$SYSDIR` is SysWOW64 in this 32-bit installer on 64-bit
    ; Windows, where the 32-bit PowerShell is perfectly able to enumerate and
    ; stop 64-bit processes -- CIM is not architecture-bound and neither is
    ; TerminateProcess.
    nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${LOBBOT_SWEEP_DST}" -Dir "$9" -ExcludePid $0'
    Pop $1

    ; "error" means the executable could not be started at all, which happens on
    ; a machine where PowerShell has been moved or removed. Worth one more try
    ; through PATH before giving up on it.
    ${If} $1 == "error"
      nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${LOBBOT_SWEEP_DST}" -Dir "$9" -ExcludePid $0'
      Pop $1
    ${EndIf}

    ${If} $1 == 0
      DetailPrint "Nothing of ours is running there."
    ${Else}
      ; Said plainly, and not fatal. The install may well still succeed -- the
      ; surviving process might hold nothing this version replaces -- and
      ; aborting here would turn a maybe into a certain failure. If it does
      ; fail, this line is directly above the file error in the same log and
      ; names the thing to close.
      DetailPrint "Could not confirm everything stopped (result: $1)."
      DetailPrint "If a file cannot be written below, quit ${PRODUCTNAME} -- including from the tray -- and run this installer again."
    ${EndIf}
  ${EndIf}
!macroend

/*
 * Retire an install sitting under one previous name.
 *
 * Its processes are stopped first -- that is what frees port 8787 and unlocks
 * `better_sqlite3.node` -- and only then is its uninstaller run, silently, with
 * `_?=` so that it runs in place and RETURNS rather than copying itself to TEMP
 * and detaching. Without `_?=` the uninstaller returns immediately and we would
 * race it, which is how you get half a directory deleted underneath a fresh
 * install.
 *
 * Every step is conditional and nothing here can fail the install: no key, no
 * directory, or an uninstaller that refuses, and we carry on and install
 * anyway. A second copy is a bad outcome; a failed install because we could not
 * tidy up the first one is a worse one.
 */
!macro LobBotRetireInstallNamed OldName
  ReadRegStr $R4 SHCTX "${LOBBOT_LEGACY_UNINST_ROOT}\${OldName}" "InstallLocation"
  ReadRegStr $R5 SHCTX "${LOBBOT_LEGACY_UNINST_ROOT}\${OldName}" "UninstallString"

  ; The template writes InstallLocation quoted -- `"$\"$INSTDIR$\""` -- so the
  ; value read back begins and ends with a quote character. Used as a path
  ; unchanged it matches nothing, and this whole macro would silently do nothing
  ; on exactly the machines it exists for.
  StrCpy $R7 $R4 1
  ${If} $R7 == '"'
    StrCpy $R4 $R4 -1 1
  ${EndIf}

  ; The directory, even when the registry has lost it: this is where that name
  ; installed by default, and where its daemon will be if anything is.
  ${If} $R4 == ""
    StrCpy $R4 "$LOCALAPPDATA\${OldName}"
  ${EndIf}

  ; Never act on ourselves. When the current name is also in the list -- which
  ; it will be the moment somebody renames back -- this is the guard that makes
  ; the insert a no-op instead of an uninstall of the thing being installed.
  ${If} $R4 != "$INSTDIR"
  ${AndIf} ${FileExists} "$R4\*.*"
    DetailPrint "Found an older install under the name ${OldName}."

    ; Stop it before removing it. This is the step that frees the port.
    StrCpy $9 "$R4"
    !insertmacro LobBotSweepDir

    ${If} $R5 != ""
      DetailPrint "Removing it, so there is one ${PRODUCTNAME} and not two..."
      ExecWait '$R5 /S _?=$R4' $R6
      DetailPrint "Uninstaller returned $R6."
    ${EndIf}

    ; The uninstaller leaves its own executable behind by design when run with
    ; `_?=`; the directory is only removable once that is gone.
    Delete "$R4\uninstall.exe"
    RMDir "$R4"

    ; The shortcut is the part that makes a silent no-op update possible, so it
    ; goes whether or not the uninstaller ran.
    Delete "$SMPROGRAMS\${OldName}.lnk"
    Delete "$DESKTOP\${OldName}.lnk"
    DeleteRegKey SHCTX "${LOBBOT_LEGACY_UNINST_ROOT}\${OldName}"
  ${EndIf}

  ; Two things the old uninstaller leaves behind even when it runs, done outside
  ; the block above so that they are also tidied on a machine whose directory
  ; was already gone. Both are keyed on the name alone, so the same guard as
  ; above applies in its other form: never the name being installed now, whose
  ; key this install is about to write and whose pin is the user's.
  ${If} "${OldName}" != "${PRODUCTNAME}"
    ; The taskbar pin. The template unpins the Start Menu and desktop shortcuts
    ; it created, but a pin the USER made lives here, as its own copy of the
    ; shortcut, and still points into the directory that was just removed.
    ; Left alone it is the silent no-op update again, one click away.
    Delete "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${OldName}.lnk"

    ; The template's MANUPRODUCTKEY, `Software\<publisher>\<name>`: where the
    ; previous install location is remembered, and the installer language under
    ; HKCU. The uninstaller removes it only when "delete app data" is ticked,
    ; which a silent run never is. Spelled out rather than taken from the
    ; template's MANUKEY, because the key belongs to the publisher that
    ; installed the OLD name, and every old name here was published as Lobstack.
    ; Only the product's own subkey: `Software\Lobstack` is about to hold the
    ; new name's key.
    DeleteRegKey SHCTX "Software\Lobstack\${OldName}"
    DeleteRegKey HKCU "Software\Lobstack\${OldName}"
  ${EndIf}
!macroend

/*
 * Every name this product has ever shipped or built under, newest first.
 * Names are added here and never removed. See the reasoning above.
 */
!macro LobBotRetireEveryPreviousName
  !insertmacro LobBotRetireInstallNamed "Lob Bot"
  !insertmacro LobBotRetireInstallNamed "LOB"
!macroend

!macro LobBotStopOurProcesses
  ; Ask about the window first, in the product's own words.
  !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"

  StrCpy $9 "$INSTDIR"
  !insertmacro LobBotSweepDir
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro LobBotStopOurProcesses
  !insertmacro LobBotRetireEveryPreviousName
!macroend

; ── THE OLD ICON THAT STAYED ──────────────────────────────────────────────────
;
; Windows remembers the picture of an .exe by its path, and the path does not
; change in an update. So an install of 0.12.1, whose .exe held the new logo,
; still showed the old one on the desktop (Brandon's PC, 2026-12-28). These two
; say "look again": the documented notice that icons changed, and the tool
; Windows ships for its icon cache. Neither can fail the install.
;
; `Sysnative` is how this 32-bit installer reaches the real System32: the tool
; has no 32-bit copy.
!macro NSIS_HOOK_POSTINSTALL
  ${If} ${FileExists} "$WINDIR\Sysnative\ie4uinit.exe"
    nsExec::Exec '"$WINDIR\Sysnative\ie4uinit.exe" -show'
    Pop $0
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
!macroend

; The uninstaller has the identical gap: it removes $INSTDIR after checking only
; `Lobstack.exe`, so a running daemon leaves its own directory behind -- and the
; next install then writes into the wreckage, which is a worse bug than this one
; because it presents as a fresh install that does not work.
!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro LobBotStopOurProcesses
!macroend
