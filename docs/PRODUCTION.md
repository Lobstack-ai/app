# Getting to a desktop app you can hand to a stranger

The target: somebody downloads an installer, runs it, and it works. No
workspace folder, no `pnpm`, no SmartScreen warning, no instructions from you.

Everything below is measured against that. Items are ordered by what actually
blocks it, not by how interesting they are. Effort is my estimate of focused
work, not calendar time.

The short version: **the app does not currently work on a machine that is not
yours**, for one reason, and it is the first item. Most of the rest is the
difference between "works" and "you can operate it".

---

## Tier 0 — it does not work for a stranger

### 1. Package the daemon — **done**

**Was: 1–2 days. Everything else is downstream of this.**

`apps/desktop/src-tauri/src/lib.rs` has two branches. The first looks for a
sidecar binary in the resource directory. The second — the one that actually
runs today — shells out to `pnpm --filter @harness/server start` in the
workspace whose path was baked into `workspace.json` at build time.

On your machine that path exists. On a stranger's machine it does not, so the
window opens, sits on "Connecting…", and never recovers. The `.exe` we can
build today is a launcher for your source tree, not an application.

What has to happen:

- Compile the daemon ahead of time instead of running it under `tsx`. `tsx`
  is currently a *runtime* dependency and pulls in esbuild — about 10 MB of
  compiler shipped to run code we could have built once.
- Bundle to a single file with esbuild, marking `better-sqlite3` external.
- Decide how the runtime ships. `better-sqlite3` is the only native module in
  the whole production closure (verified against `pnpm list --prod`); the rest
  is pure JavaScript, which makes this much easier than it could have been.

Three ways to ship it, and the choice matters:

| | What ships | Size | Risk |
| --- | --- | --- | --- |
| **A. Bundled Node runtime** | `node` + `daemon.cjs` + `better_sqlite3.node` as Tauri resources | ~110 MB raw, ~40 MB in the installer | Lowest. Known-good, nothing exotic. |
| **B. Node SEA** | One binary with the JS embedded, `.node` beside it | ~90 MB | Medium. Native addon resolution inside a SEA needs patching. |
| **C. Swap to `node:sqlite`, then SEA** | One genuinely self-contained binary | ~90 MB | Highest now, lowest later. |

I would take **A first**, because it is the one that cannot surprise us, and
it unblocks signing, updates and everything in Tier 1 the same day.

C is worth doing eventually and is smaller than it sounds — the store touches
`better-sqlite3` through `prepare` (90 uses), `close`, `exec` (6), `pragma`
(4) and `transaction` (2), and `node:sqlite` covers all of it with a nearly
identical shape. It removes node-gyp, prebuild-install and ABI mismatches from
every future build. The blocker is that `node:sqlite` is still flagged
experimental on Node 22; it settles on Node 24. Since we would be bundling the
runtime, we choose that version — so this is a "when we move the floor to 24"
task, not a never.

**Done.** Took path A. `scripts/package-daemon.mjs` bundles the daemon with
esbuild, copies the Node distribution that ran the build (including npm and
npx, because every connector recipe is `npx -y <server>` and a stranger's
machine has neither), and ships `better-sqlite3` whole beside it. The Rust
shell spawns that and passes `HARNESS_RESOURCES` so the app finds its own files
wherever it was installed; the pnpm path survives only as the development
fallback.

Two things worth knowing:

- **The browser driver ships; a browser does not.** Every agent has web access
  built in, driving the Edge or Chrome already on the machine through
  `playwright-core` (about 8 MB, copied into `node_modules` beside
  `browser-server.mjs`). Only a machine with no Chromium-family browser
  downloads one, into the data directory. `manifest.json` records the driver
  as `browserDriver`.
- **Connectors still fetch their MCP servers on first use.** That is the
  design — a connector can be updated without shipping a new build — but it
  means a first connector install needs a network, and the UI does not say so
  yet.

`pnpm verify --phase=pkg` proves it: the packaged output is copied somewhere
with no workspace above it, started with a working directory that is not the
repo, and has to answer `/healthz`, open its database and seed a workspace.

### 2. Code signing and notarization — **plumbed; certificates are yours to buy**

**Was: 1 day of work, plus 1–5 business days of waiting on certificates.**

Unsigned today. Two different problems:

- **Windows.** SmartScreen warns. An OV certificate is roughly $200–400/year
  and the warning fades as reputation accrues; an EV certificate costs more
  and skips the reputation period. Both now require the key on a hardware
  token or a cloud HSM, which is why this needs CI plumbing rather than a
  local build step.
- **macOS.** Worse than a warning: an unsigned, un-notarized `.dmg` from the
  internet is refused outright on current macOS, and the message says the app
  is damaged. Needs an Apple Developer account ($99/year), a Developer ID
  certificate, and notarization in CI.

Start the certificate applications now regardless of what else is in flight —
identity validation is the long pole and it blocks nothing else.

**Done:** the release workflow imports either certificate from a secret into a
throwaway keychain and signs with it. Every signing step skips cleanly when its
secret is absent, so the pipeline is useful today and starts signing the day
the secrets land without a line changing. `scripts/verify-release.mjs` reports
each artifact's real signing status — asked of the OS, not inferred from
whether a secret was present — and distinguishes *signed* from *notarized* on
macOS, which is the difference between an app that opens and one that does not.

**Yours:** buying the certificates. `docs/RELEASING.md` says which, roughly what
they cost, and where each secret goes.

### 3. First run, on a machine that has never seen this — **mostly done**

**Was: 2–3 days.**

Today the first run assumes your machine: a workspace on disk, a Copilot
subscription, a terminal to read errors in. Needs to become a path a stranger
can walk:

- **Sign-in.** `AgentRuntime.auth()` exists and the onboarding screen reads it,
  but it has only ever been exercised where a Copilot credential was already
  present. It needs testing from a clean profile with no credential at all,
  including the failure where somebody has no Copilot subscription — which
  should say so plainly rather than looking broken.
- **Errors have nowhere to go.** The shell swallows daemon output into a
  console nobody sees. The Windows section of `CONTRIBUTING.md` tells you to run the web
  script instead and read the error there. That is a fine instruction for you
  and no instruction at all for a stranger. See item 5.
- **The empty workspace.** `FirstBot` exists. It should be walked end to end
  by somebody who has not read the README.

**Done:**

- A sign-in gate stands in front of the workspace whenever the engine reports
  no credential. Since 0.7 a new install defaults to the Lobstack Gateway, and
  the gate leads with one button, **Sign in with Lobstack** — a device sign-in
  in the person's own browser, with a code on both screens to compare, that
  stores a key made for this computer and switches engines. Copilot and your own
  key sit under "Other ways to run your agents", where the panel quotes what the
  engine actually said (the difference between "not signed in", "token expired"
  and "host unreachable" is the whole value of that line). An install from
  before 0.7 with no stored choice is kept on Copilot, written down on its first
  start. The mock engine reports itself authenticated, so the gate never
  appears in a demo.
- The boot-failure screen no longer says "start the daemon" to somebody who has
  no daemon to start. Inside the packaged app it says the workspace did not
  start and names the log directory, which the Rust shell computes the same way
  the daemon does — from `dataDirName`, not from Tauri's own app-data path, so
  the two cannot drift.

**Still open:** nobody has walked this on a genuinely clean machine yet —
Sign in with Lobstack from a brand-new account, end to end against the live
site. The screens are right; the flow is untested by a stranger.

---

## Tier 1 — it works, but you cannot operate it

### 4. The approval card can show the wrong tool call

**Effort: half a day. Do this one first — it is small and it is the worst bug
in the list.**

From the README's known gaps: the card shows the most recently opened tool
call's arguments, so with parallel tool calls it can show arguments belonging
to a different call than the one being approved.

The whole premise of this product is that a person sees exactly what is about
to happen and says yes. A card that shows the wrong diff does not degrade that
premise, it inverts it — you would be clicking Approve on something you were
not shown. Everything else in this document is about whether the app runs;
this is about whether it can be trusted when it does.

Fix: `toolCallId` on `PermissionAsk`, plumbed through the adapter, and a test
with two concurrent calls.

### 5. A log file, and crash reporting — **log done, opt-in reports done**

**Was: 1 day.**

There are 15 `console.log`/`console.error` calls in the daemon and no logger.
When the app misbehaves on someone else's machine there is nothing to send
you, and no way for you to learn it happened at all.

- Structured logging to a rotating file under the app data directory, with a
  **Reveal logs** button in Settings.
- Redaction at the logger, not the call site — connector secrets and thread
  content must not be written to disk in plain text.
- Crash reporting (Sentry or equivalent) in both the Rust shell and the
  daemon, **off by default with an explicit opt-in**, because the alternative
  is a product that quietly phones home about a user's private workspace.

**Done:** JSON lines to `<dataDir>/logs/daemon.log`, rotated at 2 MB and capped
at five files, path shown in Settings, every console call routed through it,
uncaught exceptions and unhandled rejections captured before the process goes.
Message bodies, instructions, memory and tool arguments are deliberately kept
out.

Writing it turned up a real hole: the redactor only knew *shapes* — a GitHub
token, a JWT — so a Postgres password inside a connection string had nothing to
match and would have been written in full. The vault now registers every value
it stores or reads back and those are redacted literally as well.

**Done, without a vendor:** a **Send report** button, not a crash reporter.
It appears on a failed run, a failing connector, a failed update, the
"workspace did not start" screen, the window's error screen, a toast after the
daemon crashed last time, and Settings › About & updates ("Send a report…").
Every one opens the same review dialog, which shows the exact text that would
be sent — version, system, engine name, what failed, the error and stack, the
last 200 lines of the daemon log, an optional note and an optional reply-to
address that starts empty — and sends only when **Send** is pressed. Copy and
Cancel send nothing, and nothing is queued or retried. The daemon posts it to
`reportUrl` in `product.config.json` (`https://www.lobstack.ai/api/reports`);
it cleans every part with the vault's redactor plus `redactForReport` (emails,
the home folder, credentials in URLs, key shapes), and refuses a payload rather
than edit it if cleaning it again would change it. See
`packages/server/src/report.ts` and `packages/core/src/report.ts`.

Still not done: anything automatic, on purpose, and nothing from the Rust
shell itself (its failures reach the dialog through the daemon's output).

### 6. Auto-update — **wired; needs a key and a host**

**Was: 1–2 days, after signing.**

Not configured at all: no updater plugin in `Cargo.toml`, no `plugins` block
in `tauri.conf.json`, no `createUpdaterArtifacts`. Every fix currently means
telling every user to download a new installer.

Tauri's updater needs a signing keypair of its own (separate from the code
signing certificate), a static JSON manifest, and somewhere to host artifacts
— GitHub Releases is enough.

**Done:** the plugin is in, and `scripts/configure-updater.mjs` writes the
endpoint and public key into the config at release time rather than committing
them — so a development build genuinely has no channel and cannot offer anybody
an update from a server that is not ours. It refuses a non-https endpoint and a
key that is not a key, because a bad key produces a build that ships and then
fails verification on every user's machine, which looks like a broken app
rather than a bad secret. Settings gains a *Check for updates* only when a
channel exists; nothing installs without a press.

**Yours:** `tauri signer generate`, and somewhere to put `latest.json`. Keep the
private key: losing it means every installed copy stops accepting updates
permanently.

### 7. A release pipeline — **done, except the container**

**Was: 1–2 days.**

**Done:** `.github/workflows/release.yml` — tag `v*`, three-OS matrix,
`pnpm verify --phase=pkg` as the gate before anything is signed, artifacts
uploaded, and a **draft** release so somebody installs one before the world
can.

**The container image builds, starts and answers on every commit** —
`.github/workflows/ci.yml`, the `docker` job: it builds the image, runs it with
the mock engine, and polls `/healthz` and `/readyz` for 45 seconds before
passing. That claim used to read "has never been built", which stayed here long
after the job landed and was quoted back as fact more than once. A release also
builds and pushes the image to GHCR and starts the pushed copy, which is a
second and different assertion: there is a registry round trip between that
build and that start.

What is still not proved anywhere: a real `0.4.11 → 0.5.0` upgrade walked by a
person, and the container running for long enough to fire a routine nobody was
watching.

---

## Tier 2 — trust

### 8. Secrets belong in the OS keychain — **key moved; per-secret storage open**

**Was: 2–3 days.**

`packages/server/src/vault.ts` already says this in its own header. Today:
AES-256-GCM with the key in a `0600` file next to the encrypted data. That is
honest local-first storage and it is better than the database, but anything
that can read the user's home directory has both halves.

`SecretVault` is the seam this swaps behind — Credential Manager on Windows,
Keychain on macOS, libsecret on Linux, reached through the Rust shell so the
daemon gains no native dependency. Nothing above that file changes.

**Done:** the shell keeps the vault key in the OS credential store and hands it
to the daemon at launch. The vault file stays AES-256-GCM on disk; what changed
is that the key no longer travels with it, so a copied home directory, a backup
or a synced folder carries ciphertext and nothing that opens it.

Three things it had to get right, and the third is the one that would have
ruined somebody's afternoon: create the key only on first run; fail soft to the
key file when there is no secret service or the keychain is locked, because a
workspace that will not open is worse than one whose key is less well
protected; and **adopt** an existing key file rather than replacing it, or every
connector already configured would stop working.

**Still open:** this is one key for the whole vault, not per-secret entries in
the store. The blast radius of that key is everything.

### 9. Browser profiles — **the claim was wrong; corrected and tightened**

**Was: 1–2 days.**

Called out in the Windows notes (now in `CONTRIBUTING.md`) already — and the way it was called out was
wrong. Chromium binds its cookie encryption to the OS account: DPAPI on
Windows, the Keychain on macOS. On both of the platforms this is being built
for, a copied profile does **not** open on another machine. On Linux there is
no such binding and the directory is portable.

Overstating a risk is its own failure: it trains people to discount the
warnings that are accurate. The docs now say what is actually true per
platform, `signin` says which situation you are in at the moment you are
signing in, and the profile directory is explicitly owner-only rather than
whatever the umask left it at.

**Still true everywhere:** anything running as you on this machine can use a
profile. One profile per account.

### 10. Write down the threat model — **done**

**Was: half a day.**

**Done:** `docs/THREAT-MODEL.md`. What a workspace can reach and what it cannot
until you add a connector; what leaves the machine and to whom; every file in
the data directory and what somebody gets from taking it; who can open a socket
and why WebSockets needed their own answer; the four things about the
permission model that are easy to get wrong and are deliberately not; and a
section on what we do **not** defend against, including prompt injection
reaching tools an agent already has. A threat model that claims everything is not
one.

---

## Tier 3 — it behaves like a real application

### 11. Routines only fire while the window is open — **closed**

**Effort: was 2–3 days.**

Closing the window used to stop the clock: the daemon is a child of the shell,
and the shell exited with its last window. Someone who set up a 7am sweep and
closed their laptop lid got nothing, with no indication that is how it worked.

The window now closes to a tray icon instead. The shell intercepts
`CloseRequested` and hides the window, refuses `ExitRequested` while the tray is
alive, and only `Quit` in the tray menu actually ends the process. The daemon
outlives the window, so routines and agents keep running with nothing on screen —
and the tray icon is the visible statement that they are, which is what
separates this from a background process people find in Activity Monitor a week
later. The daemon is also stopped with SIGTERM rather than SIGKILL now, so its
own shutdown path runs and engine sessions and the SQLite handle close cleanly.

What this does **not** do, and should be said plainly:

- **Quitting still stops everything.** The tray menu's `Quit` is a real quit.
- **A reboot stops everything.** There is no launch-at-login. The app has to be
  opened again by hand before anything is scheduled. `tauri-plugin-autostart`
  would close that, and it should be a setting the user turns on rather than
  something an installer does to them.
- **A sleeping machine still runs nothing.** A closed lid is a closed lid.

The container deployment remains the answer for schedules that have to fire
regardless of whether anyone is logged in.

### 12. The remaining known gaps — **two closed**

**Effort: 1–2 days for what is left.**

Closed: a handoff now stops after four hops rather than looping until the
budget cap trips, and a channel with no members admits nobody rather than
anybody — that one was fail-open in the single place whose entire purpose is
keeping an agent out.

Still open, all from the README:

- Sessions are evicted on archive and shutdown but not on idle, so a
  long-running workspace holds more MCP processes than it needs.
- `@mentioning` a second agent in an existing channel thread fails — a thread's
  engine session belongs to one agent. Key sessions on `(thread, bot)`, or
  refuse the mention up front and say why.
- No `browser_switch_tab` — an agent can open and close tabs but cannot go back
  to the first one.

### 13. Leaving cleanly

**Effort: 1 day.**

Uninstall should offer to remove `%APPDATA%\<app>\` rather than leaving a
database, a credential vault and browser profiles behind. Export should let
somebody take their threads with them. Both are trust signals out of
proportion to their cost.

### 14. `bot.avatar` is dead — **done**

**Was: an hour.**

**Done.** Gone from the domain type, the protocol, the store, the seed data and
the create path, with migration 3 dropping the column. The migration tolerates a
database that has already lost it — a reinstall over an older data directory
should not stop the daemon starting over a column nobody wants.

---

## Suggested order

1. **Item 4** — the approval card. Half a day, and it is a correctness bug in
   the one thing this product promises.
2. **Item 1** — package the daemon. Nothing ships until this is done.
3. **Item 2** — start the certificate applications in parallel with item 1,
   since the waiting is the expensive part.
4. **Items 5, 3** — logs and first run, so the next person to hit a problem
   can tell you what happened.
5. **Items 6, 7** — updates and releases, once there is something signed to
   release.
6. **Tier 2**, then **Tier 3**.

Rough total to a defensible 1.0: **three to four weeks of focused work**, with
the certificate wait overlapping the early items.
