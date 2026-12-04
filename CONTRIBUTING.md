# Contributing to Lobstack

Thanks for looking. Lobstack is a desktop home for AI agents: a Tauri shell, a
Node daemon that runs the agents, and a React client. It's licensed under
[Apache-2.0](./LICENSE), and contributions come in under the same licence.

This page covers setup, how to check your work, the rules that a well-meaning
change most often breaks, and how to send a pull request. Please also read the
[code of conduct](./CODE_OF_CONDUCT.md). Security problems don't go in issues:
see [SECURITY.md](./SECURITY.md).

## Before you start

- **Bugs and small fixes:** open a pull request. If it's more than a few lines,
  an issue first helps.
- **Features and anything that changes what people see:** open an issue first
  and say what you want to change and why. The app has a deliberate design, and
  it's better to agree on the shape before you write the code.
- **Questions and chat:** the [Lobstack Guild on Discord](https://discord.gg/sKAHCmF7r2).

## Getting set up

You need Node 22 (20.11 or later works; CI uses 22) and pnpm 10 (`npm install -g pnpm`, or `corepack enable`).
The desktop shell also needs Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/)
for your platform. You don't need them to work on the daemon or the client.

```bash
pnpm install
HARNESS_ENGINE=mock pnpm dev    # daemon on :8787, client on :5173
```

Open <http://localhost:5173>.

**`HARNESS_ENGINE=mock`** runs a local engine that needs no account and no
credentials and costs nothing. It behaves like the real one, including
suspending on approvals, but it doesn't call a model. Every test and script
uses it. Without it, a fresh data directory starts on the Lobstack Gateway and
shows **Sign in with Lobstack**. You can also bring your own provider key or
your GitHub Copilot subscription; the README's "Three ways to run your agents"
covers all three.

`pnpm dev` runs the daemon with `--dev`, which lets the Vite page on `:5173`
connect over loopback without the token. Everything else (the packaged app,
the container, a daemon you start with `pnpm --filter @harness/server start`)
needs the token on every connection.

To run the desktop app itself:

```bash
pnpm --filter @harness/desktop dev
```

The first build compiles the Rust shell, which takes 5 to 15 minutes. After
that it takes seconds.

### On Windows

Open PowerShell in the repository folder. There are two ways in. Start the
first one now and the second one in another window, because the second
compiles Rust.

**In a browser, in about two minutes:**

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\run-web.ps1
```

It installs dependencies, builds the client, starts the daemon serving it, and
opens your browser once it answers. It's the whole product (the same client,
daemon and protocol) in a browser tab instead of a native window. `Ctrl`+`C`
stops it. It uses the mock engine. Add `-Engine lobstack` to run on the Lobstack
Gateway, or `-Engine copilot` to use your own Copilot subscription.

**The desktop app:**

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\run-app.ps1
```

The script checks for Rust and the MSVC build tools first, and tells you what
to install if they're missing. To build an installer:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\windows\build-app.ps1
```

It leaves an `.exe` under `apps\desktop\src-tauri\target\release\bundle\nsis\`
that installs per user, with no admin prompt. Add `-Install` to run it straight
away. A local build is unsigned, so SmartScreen warns about it: *More info*,
then *Run anyway*. The double-click `.cmd` files in `scripts\scaffold\` wrap
the same scripts.

**If something goes wrong on Windows:**

- *Running scripts is disabled on this system*: that's why every command above
  starts with `-ExecutionPolicy Bypass`. It applies to that one run only.
- *`pnpm` is not recognised*: `npm install -g pnpm`, then reopen the terminal.
- *The build dies on `link.exe`*: the MSVC build tools are missing. Install
  *Desktop development with C++* from
  <https://visualstudio.microsoft.com/visual-cpp-build-tools/> (2 to 4 GB), then
  reopen the terminal.
- *Port 8787 is already in use*: probably a daemon from an earlier run.
  `Get-Process node | Stop-Process`, or pass `-Port 8788` to `run-web.ps1`.
- *The window opens but says "Connecting…"*: the daemon didn't start. Run
  `run-web.ps1` instead and read the error it prints. The desktop shell keeps
  daemon output in its own console.

### Where your data goes

`%APPDATA%\agent-harness\` on Windows, `~/Library/Application Support/agent-harness/`
on macOS and `~/.local/share/agent-harness/` on Linux: the workspace database,
the encrypted credential vault, engine sessions and browser profiles. Delete
that folder to start over. (The folder keeps its old name on purpose; see the
comment in `product.config.json`.)

## Checking your work

```bash
pnpm typecheck
pnpm test
node scripts/verify.mjs --quick
```

`verify.mjs` walks every phase of the build and checks behaviour, not just that
code exists. `--quick` skips the slowest suites; CI runs the full set. If you
touched the runtime, the orchestrator or approvals, also run:

```bash
pnpm spike      # an approval must survive the death of its process
```

CI runs all of this, plus a container build that boots the image and waits for
it to answer.

## The rules that aren't negotiable

A well-meaning change that breaks one of these does real damage.

**No vendor type crosses `AgentRuntime`.** `packages/runtime` is the only place
that imports an engine SDK such as `@github/copilot-sdk`. Everything above it
speaks a handful of methods. If you find yourself importing an SDK type into the
orchestrator, the store or the client, stop. That seam is what makes the engine
replaceable.

**Read-only is never inferred from a tool name.** It comes from the runtime's
own flag on the permission request. Guessing is a security bug.

**Every run reaches a terminal state exactly once, and every suspended
permission is answered by somebody.** Both invariants are stated at the top of
`packages/server/src/orchestrator.ts`, and most of the awkward code there exists
to hold them. A run stuck in `running` is an agent that looks busy forever. An
unanswered permission wedges a session on a promise that never settles.

**Secrets never reach the database.** Connector rows store a `credentialRef`,
and the value lives in the vault. Model and tool output is redacted when it's
written, not when it's displayed.

**Branding lives in `product.config.json`.** Nothing else names the product,
and a test checks that seeded content doesn't either. A fork changes the name,
bundle id and service URLs there. Each field's comment says what it does, and
what removing it does. See [TRADEMARKS.md](./TRADEMARKS.md) for what a fork has
to change.

**The hosted services are defaults, not requirements.** The Gateway, the OAuth
relay, reports and phone approvals point at lobstack.ai, and each one can be
overridden or removed. A build with none of them still runs on your own keys,
Copilot or the mock engine.

## UI changes

The client is designed on purpose, and changes to it are reviewed as design
changes:

- **No UI change without screenshots.** Put before and after in the pull
  request, at the sizes you changed (desktop and phone if both apply), in both
  themes if colours moved.
- `packages/ui/src/styles/tokens.css` is the design brief and explains its own
  reasoning. No component stylesheet writes a colour literal, and mono type
  appears only where the content really is code. If you're reaching for an
  uppercase mono label, a sentence in the sans face is almost always the answer.
- Words in the UI are plain English, sentence case, and say what happens. No
  jargon the person didn't bring.

To capture every screen of every flow against a real daemon:

```bash
pnpm --filter @harness/ui build
node scripts/record-flows.mjs
```

The frames land in `docs/flows/`, which is ignored by git. Attach the ones your
change affects to the pull request.

## Commits

Say what changed and why it matters. If you fixed a bug, say what it would have
done to a user. The commit log is the project's design history, so write it for
someone reading it a year from now.

### Sign-off (DCO)

Every commit must be signed off under the
[Developer Certificate of Origin](https://developercertificate.org/) (DCO).
Signing off means you certify that you wrote the change, or otherwise have the
right to submit it, under this project's licence. Nothing more: there's no
CLA to sign.

Add the sign-off with `-s`:

```bash
git commit -s -m "Say what changed"
```

That appends a line with the name and email from your git config:

```
Signed-off-by: Your Name <you@example.com>
```

Use your real name, or the name you're publicly known by. A check on each pull
request looks for the line. If you forgot it:

```bash
git commit --amend -s --no-edit          # the last commit
git rebase --signoff main                # every commit on your branch
git push --force-with-lease
```

## Pull requests

- One change per pull request. Small ones get reviewed quickly.
- Fill in the template: what changed, why it matters, and what you checked.
- Keep the build green. If a test is flaky, say so in the PR rather than
  re-running until it passes.
- Don't bump versions or edit `release-notes/`. That happens at release time.

## Licence

By contributing, you agree that your contributions are licensed under the
[Apache License 2.0](./LICENSE), the same as the rest of the project, as the
DCO sign-off certifies.
