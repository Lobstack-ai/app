# Running this on Windows

Two ways in. Take the first one now and start the second in another window,
because it compiles Rust and that takes a while the first time.

Open PowerShell in this folder (`Shift`+right-click → *Open PowerShell window
here*, or `cd` to it).

---

## 1. In your hands in about two minutes

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\run-web.ps1
```

Installs dependencies, builds the client, starts the daemon serving it, and
opens your browser when it is actually answering.

This is the whole product — the same client, the same daemon, the same
protocol — in a browser tab instead of a native window. Nothing is faked or cut
down. `Ctrl`+`C` stops it.

**Try these, in this order.** Click **Research** in the left rail, then:

| Say this | What you should see |
| --- | --- |
| `Look up when the next release ships` | The reply streams in. Under it, one quiet line: `Done · 2 steps · … · $0.0015`. Click it for the step trace. |
| `write the summary to notes.md` | The run stops. An approval card appears with the exact diff, the bot's dot goes amber, the rail badges. Approve it and the run continues. |
| `delete the stale records` | Deny it, with a reason. The run still finishes — a denial is an instruction, not a crash. |
| `read the release notes` | Runs without asking. It is read-only, and the bot is on *ask on write*. |

Then look at **Approvals** (`j`/`k` to move, `a` to approve, `d` to deny),
**Routines** (make one, give it a weekday schedule), **Connectors** (add
*Files*, point it at this folder), **Spend**, and **Settings**.

The engine is a local mock, so no credentials and no charges. It behaves like
the real one — including suspending on approvals — but it does not call a model.
Add `-Engine lobstack` to run on the Lobstack Gateway — the app shows **Sign in
with Lobstack**, and one click in your browser connects it — or `-Engine copilot`
to use your own Copilot subscription.

---

## 2. The real desktop app

A native window, the daemon as a child process that dies with it.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\run-app.ps1
```

First run compiles the Rust shell: **5–15 minutes** cold, seconds after that.
The script checks you have Rust and the MSVC build tools first and tells you
exactly what to install if not, rather than failing halfway through a link step.

### An installer in your Start menu

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\build-app.ps1
```

Leaves an `.exe` under
`apps\desktop\src-tauri\target\release\bundle\nsis\`. It installs per-user, so
no admin prompt. Add `-Install` to run it straight away.

One thing to expect:

- **SmartScreen will warn you.** The build is unsigned. *More info* → *Run
  anyway*. Code signing is real remaining work.

The installed app no longer needs this folder. `build-app.ps1` packages the
daemon — the server bundled to one file, a Node runtime, and the one native
module — inside the app, so it starts on a machine that has never seen this
repository and does not have Node installed. That adds about 140 MB to the
build and a minute to the packaging step.

The browser connector is the exception: Playwright is not bundled by default
because it and its Chromium would treble the installer. Run
`node scripts/package-daemon.mjs --with-browser` before building if you want
it.

---

## If something goes wrong

**`running scripts is disabled on this system`** — that is why every command
above starts with `-ExecutionPolicy Bypass`. It applies to that one run only
and changes nothing about your machine.

**`pnpm` is not recognised** — `npm install -g pnpm`, then reopen the terminal.

**The build dies on `link.exe`** — the MSVC build tools are missing. Install
*Desktop development with C++* from
<https://visualstudio.microsoft.com/visual-cpp-build-tools/>, then reopen the
terminal. Roughly 2–4 GB.

**Port 8787 is already in use** — something else is on it, most likely a daemon
from an earlier run. `Get-Process node | Stop-Process`, or pass `-Port 8788` to
`run-web.ps1`.

**The window opens but says "Connecting…"** — the daemon did not start. Run
`run-web.ps1` instead and read the error it prints; the desktop shell swallows
daemon output into its own console.

---

## Where your data goes

`%APPDATA%\agent-harness\` — the workspace database, the encrypted credential
vault, engine sessions, and browser profiles. Delete that folder to start over;
nothing else on your machine is touched.

---

## What is not done

Worth knowing before you judge it:

- **The daemon is not packaged.** See above. This is the biggest gap.
- **No code signing**, so SmartScreen complains.
- **Single user.** The token is the entire authentication story.
- **Scheduled routines only fire while the app is running.** Closing the window
  no longer stops the clock — it hides to a tray icon and the workspace keeps
  running. Quitting from that tray menu does stop it, and so does a reboot:
  there is no launch-at-login yet. The container deployment is what fixes it
  properly — see the README.
- **A browser profile is a signed-in browser.** Chromium binds its cookie
  encryption to your OS account — DPAPI on Windows, the Keychain on macOS — so
  a copied profile does not open elsewhere on those platforms; on Linux there is
  no such binding and the directory is portable. Either way, anything running as
  you on this machine can use it. The directory is owner-only, and `signin`
  says which of those two situations you are in. One profile per account.
