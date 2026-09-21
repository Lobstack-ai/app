; Stop the daemon before the installer touches the files it holds open.
;
; ── WHAT WENT WRONG ───────────────────────────────────────────────────────────
;
; Lob Bot is two processes. The shell is `Lob Bot.exe`; everything the product
; does happens in a daemon the shell spawns, which is `daemon\runtime\node.exe`
; running `daemon.mjs`, with the SQLite native module mapped into it.
;
; The installer only ever knew about the first one. Immediately below this hook
; the template does:
;
;     !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" ...
;
; which registers that one path with the Restart Manager. The daemon does not
; use `Lob Bot.exe` — it *is* a different image — so the Restart Manager has
; nothing to report about it and the installer proceeded with the daemon still
; running. Extraction then reached a file that process had mapped:
;
;     Error opening file for writing:
;     ...\daemon\node_modules\better-sqlite3\build\Release\better_sqlite3.node
;
;     Click Abort to stop the installation, Retry to try again, or
;     Ignore to skip this file.
;
; Abort loses the update. Ignore is worse: it installs an app whose SQLite
; binding is a file from the previous version, or missing outright.
;
; ── WHY THE INSTALLER HAS TO FIX IT, NOT JUST THE APP ─────────────────────────
;
; The app-side causes are fixed too — `stop_daemon_for_update` stops the daemon
; between downloading and installing, and `tie_to_this_process` puts it in a job
; object so the kernel kills it whenever the shell ends, however it ends. Both
; are in the shell. The shell that runs an update is the OLD one, so neither
; helps anybody already on a version that shipped without them. This hook is in
; the NEW installer, which is the only piece of an upgrade that is new.
;
; It stays after that stops mattering. A daemon can be left behind by a crash or
; by Task Manager, and an installer that can only succeed against a tidy machine
; is an installer that fails in front of the user.
;
; ── WHY THIS AND NOT A KILL BY NAME ───────────────────────────────────────────
;
; `nsis_process::KillProcess` matches on the process name alone
; (nsis-tauri-utils/crates/nsis-process/src/lib.rs, `get_processes`), and the
; daemon's name is `node.exe`. Killing every `node.exe` on the machine to
; install a chat app is not a trade anyone would accept, and the people most
; likely to have other Node processes running are exactly the people this app is
; for.
;
; The Restart Manager asks the opposite question — *which processes are using
; this file* — which is the question that has a correct answer. Registering the
; daemon's own executable finds every process running out of the bundled
; runtime: the daemon, and the connector MCP servers it spawns, which are
; launched from the same `node.exe` and would hold their own files open.
;
; Under `/P` (how the updater invokes it) this shuts them down without
; prompting. Run by hand it asks first, in the app's own wording, which is the
; right behaviour for someone who double-clicked the installer with the app
; open.
;
; Every failure path is a no-op: no Restart Manager session, a path that does
; not exist yet on a first install, or nothing using it, and the macro falls
; through without aborting.

!define LOBBOT_DAEMON_RUNTIME "$INSTDIR\daemon\runtime\node.exe"

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Checking for a running Lob Bot daemon..."
  !insertmacro CheckIfAppIsRunning "${LOBBOT_DAEMON_RUNTIME}" "${PRODUCTNAME}"
!macroend

; The uninstaller has the identical gap: it deletes $INSTDIR after checking only
; `Lob Bot.exe`, so a running daemon leaves its own directory behind and the
; next install writes into the wreckage.
!macro NSIS_HOOK_PREUNINSTALL
  DetailPrint "Checking for a running Lob Bot daemon..."
  !insertmacro CheckIfAppIsRunning "${LOBBOT_DAEMON_RUNTIME}" "${PRODUCTNAME}"
!macroend
