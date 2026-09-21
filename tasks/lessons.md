# Lessons

Patterns worth not repeating. One entry per mistake that reached a user.

---

## A release is not verified until something installs it

**2026-09-21 — the update that could not overwrite its own files.**

v0.4.0 was verified end-to-end: every platform's manifest was fetched, every
payload downloaded, every signature checked. All of that passed, and the update
still failed for the first person who pressed the button, on a dialog that
offered to Abort the update or silently install a broken app.

The checks answered "does the updater serve the right bytes". Nobody asked "can
those bytes be written to disk on a machine where this app is already running",
which is the only question an installer exists to answer.

**The specific miss.** Lob Bot is two processes — `Lob Bot.exe` and a daemon at
`daemon\runtime\node.exe`. Three separate things all knew about the first and
none knew about the second:

- `tauri-plugin-updater` installs by calling `std::process::exit(0)`
  (plugins/updater/src/updater.rs:882), which runs no destructor and never
  reaches `RunEvent::Exit` — the one place the shell stopped its daemon.
- Tauri's NSIS template registers only `$INSTDIR\<mainbinary>.exe` with the
  Restart Manager, so the daemon was invisible to the installer's own check.
- Nothing made the daemon die with the shell, so a crash or an End Task left one
  running anyway.

**The rule.** For anything with a child process, write down what holds a file
open and check each holder against each thing that overwrites, deletes or
replaces files: the installer, the uninstaller, and the updater. A second
process is a second owner of every file it touches.

**The rule under that.** `std::process::exit` is not an exit path the app
controls. Any cleanup that only runs in a destructor, a `Drop`, or a framework
"on exit" event is cleanup that does not run when a dependency decides to exit
for you. If it must happen, make it the kernel's job — on Windows that is a job
object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`.

**What proving it looks like now.** `scripts/verify.mjs` checks all three fixes
by reading the files, because none of them can be exercised on a Linux box, and
`packages/ui/src/lib/platform.test.ts` asserts the *order* of download → stop →
install — a state-sequence test passed happily with the bug in place.

---

## Check the version of the dependency, not the documentation

Same session, caught before it shipped. Tauri grew
`plugin::Builder::on_cleanup_before_exit`, documented as the place to "release
OS resources such as child processes" — exactly this problem. It was written
against `dev`. This app pins tauri 2.11.5, where the hook does not exist and
`AppHandle::cleanup_before_exit` does not run plugin hooks at all
(tauri-2.11.5/src/app.rs:1108).

Reading `dev` on GitHub is reading the future. Read the version in `Cargo.lock`,
from `~/.cargo/registry/src`, and prefer a seam the app owns over a framework
hook whose behaviour changes between point releases.
