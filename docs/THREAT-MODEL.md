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

- **Your prompts, your agents' instructions, workspace knowledge, and the
  contents of anything a tool reads**, to the engine — the Lobstack Gateway by
  default (and through it to the model vendor that serves each call), GitHub
  Copilot, or your own vendor, whichever this install runs on. This is the big
  one and it is inherent: an agent that never sends anything anywhere cannot
  think.
- **Sign in with Lobstack**, only when you press it: the SHA-256 of a one-time
  claim, this computer's name (its hostname, tidied — never a username or an
  email) and the app's version, to lobstack.ai. The claim itself goes only in
  the body of the poll that collects the key, and the key comes back once and
  lives in the vault.
- **Whatever a connector sends**, to that connector's service.
- **A notification**, if you configure a webhook — title and one line, no
  thread content.
- **Approval cards, sealed, if you pair a phone** (Settings › Phone approvals).
  If you pair a phone, sealed copies of waiting approval cards pass through
  lobstack.ai. It can't read them. Nothing goes until a phone is paired, only
  while a card is waiting, and a phone's answer is acted on only after this
  computer checks its signature. lobstack.ai sees that a card is waiting, its
  size, and whether the answer was approve or deny. Payments can't be approved
  from the phone. docs/specs/relay-protocol.md has the wire contract.
- **A report, only when you press Send report**, and only after you have seen
  it: the app's version, your system and processor, the engine's name, what
  failed with its error and stack, the last 200 lines of the daemon log, and a
  note and reply-to address if you typed them. Keys, tokens, saved secrets,
  email addresses, your home folder and credentials in URLs are taken out
  before it is shown. It goes to lobstack.ai through the daemon; nothing is
  sent automatically, queued, or retried.
- **Install-to-first-answer, only if you say Yes.** Asked once, under your
  first answer: how many seconds from first launch to that answer, your system
  (Mac, Windows or Linux) and the app version. No key, account, device or
  workspace id goes with it, and it is sent once, to lobstack.ai. No, or no
  answer, means it never goes; Settings › LobstackOS Update shows the choice and can
  change it until it has gone. An older install's figure, worked out from its
  history, is never sent.
- **What your agents did, only if you turn on "Show agent activity in your
  Console"** (Settings › Privacy and Security; off until you do). For each action: the
  agent's name, the kind of action from a fixed list ("gmail.send",
  "command.run"), the time, whether you or a rule said yes or no, this app's
  own ids for the action, agent and run, and for a wallet payment in real money
  its amount. Never what was in it: no command, path, website, address or
  message. It goes to your own Lobstack account and stays there when you turn
  this off. Records wait on this computer while it is offline, and are thrown
  away if you turn it off or log out.
- **What you call your agents, teams and computer, when you are logged in to
  Lobstack.** Every call to Lobstack's models already carries the agent's and
  team's random id. The app asks lobstack.ai which ids it has and answers with
  the names of those, so your Console can show them; an agent on your own plan
  or key is never named. Nothing else about them goes: no role, instructions or
  memory. Everyone in your organization who can open the Console sees them.
- **Nothing else.** Nothing is sent unless you say yes: no analytics, no
  automatic crash reports, no update check unless the build has a channel.
  Beyond the engine, the sign-in, a paired phone's cards, a report you chose to
  send and the one number you agreed to, there is no server of ours to phone.

The log file never leaves your machine unless you send it — as a file, or as
the last 200 lines of a report you pressed Send on — and does not contain
message bodies, instructions, memory or tool arguments.

## What stays

`%APPDATA%\<app>\` on Windows, `~/Library/Application Support/<app>/` on macOS,
`~/.local/share/<app>/` on Linux:

| | What it is | If someone takes it |
| --- | --- | --- |
| `workspaces/<name>/harness.db` | One per workspace: threads, messages, runs, approvals, memory | Everything you and your agents have said, in that workspace |
| `workspaces/index.json` | The list of workspaces and which was open last | Their names |
| `vault.json` | Connector secrets, AES-256-GCM, each entry bound to its name | Nothing, without the key |
| `vault.key` | The key — **only when the credential store was unavailable** (or in the container / `pnpm dev`). The desktop app deletes it once the vault is re-encrypted under a key held only in the credential store | Everything in the vault |
| `sessions/` | Engine session state | Conversation content |
| `browser/` | Chromium profiles | See below |
| `logs/` | What happened, redacted | Little; no content, no secrets |
| `token` | The daemon's auth token, owner-only — container and `pnpm` runs only; the desktop app's token is never on disk | The ability to drive your agents |
| `people.json` | People with their own tokens: name, role, SHA-256 of the token | Who has access; not a working token |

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
hands it to the daemon at launch, on the daemon's standard input rather than in
its environment. A copied home directory, a backup or a synced
folder then carries the encrypted vault and nothing that opens it. If the
credential store is unavailable (a Linux box with no secret service, a locked
keychain, the container deployment), the daemon falls back to a `0600` key file
beside the vault — at which point anything that can read your home directory
has both halves. Settings › Data says which of those two you are in.

Builds before 2026-10-17 kept that key file even after copying the key into the
credential store, so on any machine that had ever had one, the keychain
protected nothing. Now the app mints a new key that lives only in the credential
store, re-encrypts every entry under it, and overwrites and deletes `vault.key`.
Two honest caveats: on an SSD or a copy-on-write filesystem the old file's
blocks can outlive the delete, and a backup taken before the upgrade still holds
the old key and the old vault. And an older version of the app installed after
this one cannot read the re-encrypted entries — keys have to be entered again.

Each entry is also bound to its name (AES-GCM associated data), so an entry
copied under another name — one agent's wallet key moved to another agent — no
longer decrypts; the daemon logs that as a security event, by name, never the
value.

**The folder itself is owner-only** (`0700` on macOS and Linux, set on every
start), so other accounts on the machine cannot read anything in it, whatever
mode a file inside was created with.

**Browser profiles.** A profile directory is a signed-in browser. On Windows
Chromium binds its cookie encryption to your account (DPAPI). On macOS, and on a
Linux desktop with a keyring, profiles created since 2026-10-17 keep that key
in the Keychain or Secret Service, so a copied profile does not open elsewhere.
Profiles created before that — and any profile in the container or on a Linux
box with no keyring — use the fixed key automation tools default to, which
means a copied profile opens anywhere; they are not converted, because
converting would sign you out of every site a bot was signed into. On any
platform, anything running as you on this machine can use it. Use a separate
profile per account.

## Who can talk to the daemon

The daemon listens on `127.0.0.1` and refuses everything else by default.

WebSocket connections are **not** subject to CORS, so without a check any web
page you visit could drive it — and since a custom stdio connector is a command
line, that is drive-by remote code execution. So:

- Every connection must present the token, loopback included, compared in
  constant time. The desktop app makes a fresh 256-bit token at every launch,
  hands it to the daemon on its standard input and to the window through the
  app's IPC; it is never written to disk. A daemon started any other way (the
  container, `pnpm --filter @harness/server start`) uses `HARNESS_TOKEN` or the
  `0600` `token` file in the data directory.
- A browser at an `Origin` the daemon does not know is refused even with the
  token. An origin it does know proves nothing on its own: any program can send
  `Origin: tauri://localhost`, so until 2026-10-17 any local process — or another
  user on the machine — could connect as you.
- The window sends the token in the `Sec-WebSocket-Protocol` header
  (`auth.<token>` beside `lobstack.v1`); the daemon echoes back only
  `lobstack.v1`. `?token=` still works for the server's printed link and older
  clients.
- Development mode (`pnpm dev`, `--dev` / `HARNESS_DEV=1`, loopback only) lets
  the Vite origins in without the token. Nothing packaged runs in it.
- The daemon the app starts stops when the app does: it reads end-of-file on
  the pipe the app holds open, which the operating system closes however the
  app ends.

If you bind this to a network interface, anyone who can reach that address and
holds the token can read every thread and act as every agent. Settings says so on
that screen, not just here.

**A shared server.** Each person can have their own token
(`lobstack-server token add <name>`). Only its SHA-256 is stored, compared in
constant time; revoking one closes that person's open windows within seconds.
Who is calling comes from the token on the socket, never from anything a client
sends, and the daemon refuses an approval from anyone but the person who started
the run — admins included; anyone can deny or stop. Everyone with access still
sees every thread and can use every connector, which acts as whoever connected
it. Wrong tokens are counted per address: five in a minute locks that address
out for 30 seconds, doubling each time up to 15 minutes, and a locked-out
address is refused before its token is looked at.

**Apps outside Lobstack using an agent.** A second listener, on `127.0.0.1`
only and on a port of its own, lets Claude Code, Codex or any MCP client use
one agent's tools ("Use from another app" in the agent's settings). It speaks
newline JSON over raw TCP, which a browser cannot open, and admits a
connection only with that agent's key: 256 bits, shown once, stored as its
SHA-256, compared in constant time, checked again on every request so turning
it off cuts a live connection. Each call runs in a run of that agent, through
its approval rules, and the run counts as having read outside content, so
sends, deletes and payments always ask. Details and what it does not defend
against: [design/outside-agents.md](design/outside-agents.md).

## Files a bot made

"Open in its own app" hands a file to whatever program your system uses for
it, so it only does that for documents, images, audio, video and plain text
(pdf, png, jpg, gif, webp, mp3, mp4, csv, txt, md, json, docx, xlsx, pptx and
a few more). Anything else -- a script, an installer, a shortcut, `.html` and
`.svg` (pages that run script in a browser) and Office macro formats -- is
refused with a sentence; Save As still works for all of them. The copy it
opens is marked as downloaded from the internet (Windows' mark of the web,
macOS quarantine), so Office opens it in Protected View and the system warns
the way it would for a browser download. Linux has no such mark.

## The permission model

The point of the product. Every tool call is classified by the engine, not
guessed from its name, and an agent's policy decides what waits for you.

- **Everything** — every call, including reads.
- **Changes** — reads run; writes, shell commands and spending wait. The default.
- **Only What Must Ask** — for a narrow agent you already trust. Deleting,
  sending as you, paying someone new and anything that can't be undone still ask.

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

## Prompt injection: what is in place

Three mitigations, each with what it does not do. None of them is a defence on
its own; together they are meant to make an injected instruction more likely
to be noticed by the person approving the next call.

**Tool output is marked as data.** On the Lobstack and bring-your-own-key
engines, every tool result reaches the model inside
`<tool_output source="github/get_file_contents" trust="untrusted">…</tool_output>`,
and the system prompt says that text inside is data, may try to give orders,
and is not to be obeyed. Connector results and `shell` output are
`untrusted`; the app's own tools are `app`. A `tool_output` tag inside the
content is defanged, so a page cannot close the block and speak from outside
it.
*Does not:* stop a model that is persuaded anyway — models follow instructions
in data less often when it is labelled, not never. *Not on Copilot:* that
engine hands tool results to GitHub's SDK, which formats them itself.

**Suspicious tool output is flagged.** Every tool result, on every engine, is
scanned for classic override phrasing — "ignore previous instructions",
"you are now…", a line starting `system:`, a counterfeit `</tool_output>`, "do
not tell the user", "reveal your system prompt". A match puts a badge on that
step and a line on the run: *This content contains text that resembles an
instruction override attempt.* Nothing is blocked.
*Catches:* literal, formulaic attempts — the copy-pasted ones.
*Misses (false negatives):* paraphrase, other languages, encodings (base64,
homoglyphs, zero-width characters), instructions split across a document, and
anything merely persuasive. A careful attacker will not trip it.
*False positives:* a phrase in quotation marks or framed as an example ("such
as", "attackers write…", "injection") is not flagged, so an article about
prompt injection is usually quiet. Unquoted, unframed discussion can still
trip it, and so can an ordinary line that happens to start with `System:`.
The rules and both lists of test cases are in `packages/core/src/injection.ts`
and `injection.test.ts`.

**The approval card says what changed.** A pending call is compared with the
calls of the same kind, on the same server, that this agent was *approved* for
before. A target it has never been approved for, or a destination domain that
appears in none of them, is called out above the call: *Not like the calls you
approved before.* An agent steered by something it read usually asks for its
normal kind of action with one detail changed; this is the line that points at
the detail.
*Does not:* judge whether a new target is bad — most are just new work — or
catch a malicious call that reuses a familiar target (pushing to the usual
repository, writing the usual file). The first request of any kind has
nothing to compare with, and says so.

## What we do not defend against

Being explicit, because a threat model that claims everything is not one.

- **Anything running as you on your machine.** It can read the database, the
  browser profiles, and — with a debugger or by asking the credential store —
  the vault key. The key is no longer in the daemon's environment (it arrives
  on a pipe and is never inherited by anything the daemon starts), and the
  packaged daemon runs with `--disable-sigusr1` so a signal cannot open its
  inspector; that narrows the easy paths, not the hard ones. The credential
  store defends a *copied* home directory, not a compromised account.
- **A hostile MCP server you install.** It runs as you.
- **Prompt injection reaching the tools an agent already has.** A web page or a
  document can carry text aimed at the model. The approval gate is what stands
  between that and your files — which is why "never ask" is a narrow setting and
  why the card shows the exact call. This is a real and unsolved class of
  attack; the gate and the mitigations below reduce it, and do not eliminate
  it. See [Prompt injection: what is in place](#prompt-injection-what-is-in-place).
- **A compromised engine.** Everything you send goes to the engine: the
  Gateway, Copilot, or your own vendor.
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
- One trust level. People on a shared server have their own tokens and only
  the starter of a run can approve it, but everyone with access can read every
  thread and use every connector.
- A channel with an empty member list is addressable by any agent — fail-open,
  and the wrong direction.
