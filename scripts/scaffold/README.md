# sagebot

Two ways in, and one folder of source.

## Run it

**Start menu → "Lobstack".** The installer puts it there. Older installs
are under "Lob Bot", "LOB" or "Workspace", the names the app had before 0.8.0.

`Open Workspace.cmd` does the same thing. If the app is not where the installer
should have put it, it goes looking for it, and says what it found either way.

The installed app is at `%LOCALAPPDATA%\Lobstack\` (or the older name's folder). It is standalone: the
daemon, a Node runtime and the one native module are inside it, so it keeps
working if you move or delete `harness\`.

## The other five

| | What it does |
| --- | --- |
| **Diagnose.cmd** | Run this when something will not start. Writes what it finds to `Claude outputs\diagnostics.txt`, then starts the app in the foreground so a crash shows an exit code instead of vanishing. Read the file before you send it anywhere; it does not leave your machine on its own. |
| **Run the daemon.cmd** | Runs the daemon that ships inside the installed app, in a console, with nothing hiding its output. Close the app first. If it stays up, the app will attach to it rather than starting a second one — so this doubles as a way in. |
| **Try it in a browser.cmd** | The same product in a browser tab, running from the source in `harness\` rather than the installed app. Picks up code changes with no rebuild. About two minutes. |
| **Rebuild and install.cmd** | Rebuilds the desktop app from source and reinstalls it. Run it after a change you want in the installed app. Minutes now that Rust is cached. |
| **Clean rebuild.cmd** | The nuclear option. Deletes node_modules, the Rust target, the client bundle and the packaged daemon, then rebuilds all of it and reinstalls. 15-25 minutes. It also writes down every node/npm/npx/pnpm on your PATH, with the text of each launcher script, before touching anything. |

Every one of them writes a transcript into `Claude outputs\` — `build-log.txt`,
`clean-rebuild-log.txt`, `web-log.txt`, `dev-log.txt`, `daemon-output.txt`,
`diagnostics.txt`. That is
deliberate: a console someone is looking at should be identifiable from the
folder, rather than from what it happens to say. An error pasted out of a stale
window cost most of an evening once.

## Where things are

```
sagebot\
  harness\                  the source
    docs\PRODUCTION.md      what is left before this is shippable
    docs\THREAT-MODEL.md    what the app can reach, and what it cannot
    docs\RELEASING.md       certificates, signing, updates
    docs\flows\             screenshots of every UX flow
    START-HERE.md           the long version of this page
```

Your data — the workspace database, the encrypted connector vault, engine
sessions, browser profiles and the log — is in `%APPDATA%\agent-harness\`, not
here. Delete that folder to start over; nothing else on the machine is touched.

## If the app will not start

In order:

1. **Start menu → Lobstack.** If that works, the launcher script was the
   problem, not the app.
2. **`Diagnose.cmd`.** It answers most of this page's questions in one pass and
   leaves the answer in a file.
3. **`Run the daemon.cmd`.** If the window opens but never connects, this is the
   daemon on its own, printing everything.
4. **`Try it in a browser.cmd`.** Same daemon, same client, from source.

## When something goes wrong

`%APPDATA%\agent-harness\logs\daemon.log`. Settings names the exact path, and
there is a shortcut to it in Settings → Data.

It records what happened — runs, failures, refused connections — and not what
was said: no message bodies, no instructions, no tool arguments, and connector
secrets are stripped on the way out.

If the folder has no `logs` in it at all, the daemon has never started, and
`Try it in a browser.cmd` will show you why in about a minute.

## A note on these .cmd files

They are saved with Windows line endings and they contain no `GOTO`. Both are
deliberate. `cmd.exe` resolves a label by seeking to a byte offset, so a batch
file saved with Unix endings can jump into the middle of a line and do
something arbitrary — which looks exactly like "it just fails". Keep them that
way if you edit them.

## Two things to expect

- **SmartScreen warns on install.** The build is unsigned. Certificates are
  bought, not built — `docs\RELEASING.md` says which and roughly what they cost.
- **Scheduled routines only fire while the app is running.** Closing the window
  is fine — it hides to a tray icon and the workspace keeps running. Quitting
  from the tray menu stops it, and so does a reboot: there is no launch-at-login
  yet.
