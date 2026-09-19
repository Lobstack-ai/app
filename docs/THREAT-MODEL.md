# What this app can reach, and what an attacker gets

You are about to give a language model access to your files, your accounts and
your money. That deserves a straight answer about what it can do, what leaves
your machine, and what somebody gets if they compromise each piece — not a
paragraph in a README saying security is important to us.

Everything below describes what is true today, including the parts that are not
finished. Where something is weaker than you would like, it says so rather than
using the word "encrypted" and hoping.

---

## What it can reach

**By itself: nothing.** A freshly installed workspace can think and write text.
It cannot read a file, run a command or open a page until you add a connector,
and each connector is scoped by you when you add it.

| You add | It can reach |
| --- | --- |
| Files | One folder you choose, and nothing above it |
| GitHub | Whatever your token allows — that scope is yours to set |
| Postgres | Whatever the connection string's role allows |
| Slack, Google, Linear, Notion, Stripe | Whatever the token you paste allows |
| Browser | Only the domains you list; the allowlist is required, not optional |
| A custom MCP server | Whatever that server does. This one is a command line |

The last row is the sharp edge. A custom stdio connector is *a program you told
us to run*. Everything else in this document assumes you have not pointed that
at something hostile.

## What leaves your machine

- **Your prompts, your bots' instructions, workspace knowledge, and the
  contents of anything a tool reads**, to GitHub Copilot, because that is the
  engine. This is the big one and it is inherent: an agent that never sends
  anything anywhere cannot think.
- **Whatever a connector sends**, to that connector's service.
- **A notification**, if you configure a webhook — title and one line, no
  thread content.
- **Nothing else.** No telemetry, no analytics, no crash reports, no update
  check unless the build has a channel. There is no server of ours to phone.

The log file never leaves your machine unless you send it, and does not contain
message bodies, instructions, memory or tool arguments.

## What stays

`%APPDATA%\<app>\` on Windows, `~/Library/Application Support/<app>/` on macOS,
`~/.local/share/<app>/` on Linux:

| | What it is | If someone takes it |
| --- | --- | --- |
| `workspaces/<name>/harness.db` | One per workspace: threads, messages, runs, approvals, memory | Everything you and your bots have said, in that workspace |
| `workspaces/index.json` | The list of workspaces and which was open last | Their names |
| `vault.json` | Connector secrets, AES-256-GCM | Nothing, without the key |
| `vault.key` | The key — **only when the credential store was unavailable** | Everything in the vault |
| `sessions/` | Engine session state | Conversation content |
| `browser/` | Chromium profiles | See below |
| `logs/` | What happened, redacted | Little; no content, no secrets |
| `token` | The daemon's auth token, owner-only | The ability to drive your bots |

**Workspaces are separate files, and the vault is not.** Each workspace is its
own database, so nothing in one can read anything in another — there is no
query that could, which is why the isolation is a file boundary rather than a
`workspace_id` column. The vault is shared across them, because it also holds
the engine credential and there is one engine per install. Secrets in it are
keyed by connector id, which is random and exists only inside the workspace
that owns it; deleting a workspace removes its secrets from the vault before
the directory goes.

**The vault key.** The desktop app keeps it in your operating system's
credential store — Credential Manager, Keychain, or the Secret Service — and
hands it to the daemon at launch. A copied home directory, a backup or a synced
folder then carries the encrypted vault and nothing that opens it. If the
credential store is unavailable (a Linux box with no secret service, a locked
keychain, the container deployment), the daemon falls back to a `0600` key file
beside the vault — at which point anything that can read your home directory
has both halves. Settings tells you which of those two you are in.

**Browser profiles.** A profile directory is a signed-in browser. Chromium binds
its cookie encryption to your OS account on Windows and macOS, so a copied
profile does not open on another machine there; on Linux it is portable. On any
platform, anything running as you on this machine can use it. Use a separate
profile per account.

## Who can talk to the daemon

The daemon listens on `127.0.0.1` and refuses everything else by default.

WebSocket connections are **not** subject to CORS, so without a check any web
page you visit could drive it — and since a custom stdio connector is a command
line, that is drive-by remote code execution. So:

- On loopback, a connection must present a known `Origin` (the app's own, or the
  address the daemon is serving the client from) **or** the token.
- Off loopback, the token is mandatory on every connection, whatever the origin.
- The token is `0600` in the data directory.

If you bind this to a network interface, anyone who can reach that address and
holds the token can read every thread and act as every bot. Settings says so on
that screen, not just here.

## The permission model

The point of the product. Every tool call is classified by the engine, not
guessed from its name, and a bot's policy decides what waits for you.

- **Ask about everything** — every call, including reads.
- **Ask before it changes anything** — reads run; writes, shell commands and
  spending wait. The default.
- **Never ask** — for a narrow bot you already trust on a schedule.

Four things that are easy to get wrong and are deliberately not:

- **"Always allow" lives for one session and dies with it.** A click today is
  not standing authority tomorrow.
- **An unattended run refuses rather than guesses.** A rule you granted at 2pm
  while watching does not authorise the same action at 6am while asleep. The
  unattended check runs *before* remembered rules, not after.
- **A shell rule is keyed on the whole command**, not the binary. Approving
  `git status` does not approve `git push --force`.
- **A routine cannot use a tool you refused** in the conversation it was
  distilled from.

## What we do not defend against

Being explicit, because a threat model that claims everything is not one.

- **Anything running as you on your machine.** It can read the database, the
  token, the browser profiles, and the daemon's environment — including the
  vault key. The credential store defends a *copied* home directory, not a
  compromised account.
- **A hostile MCP server you install.** It runs as you.
- **Prompt injection reaching the tools a bot already has.** A web page or a
  document can carry text aimed at the model. The approval gate is what stands
  between that and your files — which is why "never ask" is a narrow setting and
  why the card shows the exact call. This is a real and unsolved class of
  attack; the gate reduces it, and does not eliminate it.
- **A compromised engine.** Everything you send goes to Copilot.
- **Your model's judgment.** It will sometimes be wrong. The premise is that
  you see what it is about to do and can say no.
- **A stolen backup, before you have a credential store.** See the vault key.

## Reporting something

`SECURITY.md`. Please do not open a public issue for anything that would give
somebody else's machine away.

---

## Known weaknesses, today

Tracked in `docs/PRODUCTION.md`:

- Secrets are encrypted with one key held in the credential store, rather than
  stored per-secret in it. The blast radius of that key is the whole vault.
- Builds are not yet code-signed, so nothing verifies that the app you
  downloaded is the app we built.
- Single user. The token is the whole authentication story.
- A channel with an empty member list is addressable by any bot — fail-open,
  and the wrong direction.
