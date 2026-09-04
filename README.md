# Agent harness

A Slack-shaped workspace for AI bots. You message them like colleagues, they do
the work in your real tools, and they stop to ask you before anything that
matters. Built on the GitHub Copilot SDK, shipped as one desktop app for
Windows, macOS and Linux.

**Phases 0–4 of the build plan are implemented.** The engine seam, the message
spine, approvals, connectors, bot memory, handoff and routines (P0–P2); a
containerised runner that serves the client and the socket from one URL and
notifies your phone when a bot needs a decision (P3); and a persistent browser
with saved logins that bots drive through MCP (P4).

> **Naming is deliberately unset.** Every product-facing string comes from
> [`product.config.json`](./product.config.json) — the working title is
> "Workspace" and it is a placeholder. Change that one file, run
> `node scripts/sync-product.mjs`, and the app, the window, the bundle and the
> installer all follow. A test asserts no seeded content bakes the name in.

---

## Try it in two minutes

No credentials required — the default engine is a local mock that behaves like
the real one, including suspending on approvals.

```bash
pnpm install
pnpm dev          # daemon on :8787 + UI on :5173
```

Or run the whole thing as one container:

```bash
cp .env.example .env          # set HARNESS_TOKEN
docker compose up -d
docker compose logs -f harness   # the banner prints the URL, token and all
```

Open http://localhost:5173. You get three starter bots and a `#general`
channel. Things worth trying, in this order:

| Say this to **Research** | What it demonstrates |
| --- | --- |
| `Look up when the next release ships` | Streaming, the run card, the step trace, per-run cost |
| `write the summary to notes.md` | The engine suspends. An approval card appears with a diff, the presence pip goes amber, the rail badges. Approve it and the run continues. |
| `delete the stale records` | Deny it with feedback. The run still finishes — a denial is an instruction, not a crash. |
| `read the release notes` | A read-only call runs without asking, because the bot is on `ask_on_write` |

Then save that first thread as a routine, and look at **Spend**.

### See every screen

`docs/flows/` holds a step-by-step record of every flow in the product, captured
against a running daemon — [desktop](./docs/flows/desktop-dark/README.md) and
[phone](./docs/flows/mobile-dark/README.md). Nothing there is a mockup. Regenerate
after any interaction change:

```bash
pnpm --filter @harness/ui build
pnpm flows                    # desktop, dark
pnpm flows -- --mobile --only=conversation,approvals
```

### Check that all of it works

```bash
pnpm verify
```

Walks every phase and checks what that phase actually promised — not that the
code exists, but that the behaviour holds. Thirty checks, exiting non-zero if
any fails, so a release can gate on it.

### Prove P0 for yourself

The riskiest assumption in the plan was that an approval can outlive the process
that asked for it. There is a spike that proves it, hostilely:

```bash
pnpm spike
```

Phase one starts a run, waits until the engine has suspended a tool call, and
then `SIGKILL`s itself — no decision recorded, no clean shutdown. Phase two is a
brand-new process that reattaches by session id alone, finds the ask still
pending, approves it, and drives the run to completion.

```
  ✓  session resumed by id after SIGKILL
  ✓  pending permission survived the restart
  ✓  the approved tool actually ran
  ✓  the run reached completion in the new process
```

Run it against the real engine with `pnpm spike --engine=copilot`.

---

## Always on (P3)

The daemon was headless behind a socket from the first commit, so this phase
adds a deployment rather than an architecture. Given `--host` and `--ui-dir` it
serves the client, `/healthz`, `/readyz` and the WebSocket from a single port:
one container, one URL, and no CORS surface because the client and the daemon
share an origin.

```bash
pnpm --filter @harness/server start \
  --host=0.0.0.0 --port=8787 \
  --ui-dir=packages/ui/dist \
  --public-url=https://work.example.com \
  --notify-webhook=https://ntfy.sh/your-private-topic
```

Three things change once it is off loopback:

- **The token is mandatory on every connection.** On loopback an `Origin` check
  is enough, because only pages already on your machine can reach the socket.
  On a network interface, "a browser at the right origin" is anybody, so the
  token is required and the origin only narrows which browsers may present it.
  The banner prints the URL to open, token included — treat it as a password.
- **Routines fire whether or not your laptop is open.** That was the entire
  point of the phase.
- **Notifications reach you.** A webhook, not a push service — it covers ntfy,
  Slack, Discord, Pushover and Home Assistant, costs nothing, and needs no app
  store. Only `needs_you` is high priority, and it is coalesced per bot, because
  five buzzes for one task teaches you to ignore the sixth.

The UI is built for a phone at this point: the rail collapses, and an approval
card with its diff and its three buttons is fully usable one-handed. Approving a
6am decision from bed is the actual use case.

## Giving them hands (P4)

`@harness/browser` is an MCP server wrapping a persistent Playwright Chromium.
It is what lets a bot finish a task in a tool that has no API — which is the gap
a connectors-only product otherwise cannot close.

**You sign in, not the bot.** `pnpm --filter @harness/browser signin -- <url>`
opens a real headed window against the same profile the bots use. You log in
yourself, and the session is saved. Bots never see or type your password; a bot
that hits a login wall calls `browser_signin_required` and stops.

Fourteen tools, split honestly by whether they change anything — `navigate`,
`read`, `find`, `screenshot`, `tabs`, `current` are read-only and run without
asking; `click`, `type`, `select`, `back`, `reload` and the tab operations are
not, so they go through the same approval card as everything else.

**An allowlist is required, not optional.** A browser holding your live sessions
that any page can steer is a credential-exfiltration device. Navigation is
checked in three places — before `goto`, on every top-level document request,
and again on arrival — because a server-side redirect does not re-enter
Playwright's route handler, which was verified rather than assumed.

Read the limits before you trust it:

- **Sub-resource requests are not filtered.** Only top-level navigation is
  policed, because filtering every host breaks nearly every real site. The
  allowlist says where the browser can be *steered*, not what a page can *send*.
- **A server-side redirect off the list has already made the request.** The
  arrival check guarantees you never read or act on the page; it cannot unsend
  the URL.
- **A profile is a credential store, in plaintext on disk.** Live session
  cookies under the data directory, protected by file permissions only — no
  vault, unlike API keys. This is a larger practical exposure than anything
  `SecretVault` guards. Use one profile per account, not one shared default.
- **The sign-in window deliberately ignores the allowlist**, because SSO bounces
  through identity providers nobody lists in a connector config.

---

## Using the real engine

```bash
pnpm --filter @harness/server start --engine=copilot
```

This uses your own GitHub Copilot subscription, and each prompt counts against
your allowance — you are not paying us for inference, and there is no inference
margin in this product. If you would rather not use Copilot, the SDK supports
bringing your own key for OpenAI, Anthropic or Microsoft Foundry; that path runs
through the same `AgentRuntime` interface.

**Before shipping this commercially, read GitHub's terms for building a product
on other people's Copilot subscriptions.** The SDK is MIT, which covers the
code, not the service. This is the one open question that can invalidate the
plan, and it is why the engine sits behind an interface.

---

## How it is put together

```
┌─────────────────────────────────────────────────────────┐
│  apps/desktop        Tauri 2 shell — a window and a      │
│                      child process. No product logic.    │
└──────────────────────────┬──────────────────────────────┘
                           │  ws://127.0.0.1:8787
┌──────────────────────────┴──────────────────────────────┐
│  packages/ui         React + Vite. Speaks only the       │
│                      protocol. Runs in a browser too.    │
└──────────────────────────┬──────────────────────────────┘
                           │  @harness/core — the protocol
┌──────────────────────────┴──────────────────────────────┐
│  packages/server     The daemon: orchestrator, approval  │
│                      policy, connectors, scheduler, RPC  │
│  packages/store      SQLite spine (better-sqlite3)       │
│  packages/runtime    Copilot + mock adapters             │
│  packages/core       Domain, protocol, AgentRuntime,     │
│                      pricing, prompt composition         │
└─────────────────────────────────────────────────────────┘
```

### The two decisions everything else follows from

**The daemon does not know a window exists.** It is a headless process behind a
WebSocket, spawned as a child by the desktop shell today. In Phase 3 the same
entry point runs in a container and the client connects over a socket instead of
a pipe — same protocol, same code, two hosts. That cost an afternoon of interface
design now instead of a rewrite later.

**No vendor type crosses `AgentRuntime`.** `packages/runtime` is the only place
that imports `@github/copilot-sdk`. Everything above it — the orchestrator, the
store, the UI — speaks six methods: `start`, `stop`, `auth`, `models`,
`startSession`, `resumeSession`. That is what makes the licensing risk survivable
and BYOK a first-class path rather than a fallback.

### Things worth knowing before you change anything

- **Two invariants hold the orchestrator together.** Every path out of a run —
  idle, error, interrupt, a thrown exception, a dead session — calls `finishRun`
  exactly once, because a run stuck in `running` is a bot that looks busy
  forever. And every suspended permission is resolved by somebody: the daemon,
  the human, or expiry. Nothing is left holding a promise.
- **Read-only is never inferred from a tool name.** It comes from the runtime's
  own flag on the permission request. Guessing here would be a security bug
  wearing a convenience hat.
- **Secrets never touch the database.** Connector rows store a `credentialRef`;
  the secret lives in an encrypted vault keyed by a 0600 file. Model and tool
  output is redacted *on write*, not on display — including error strings,
  which routinely echo the failing request's headers, and anything a bot writes
  into its own memory. `SecretVault` is the seam where the OS keychain replaces
  this in P3.
- **The socket is not open to the web.** WebSocket connections are not subject
  to CORS, so without a check any page the user visits could drive the daemon —
  and since a custom MCP connector is a command line, that is drive-by code
  execution. A connection must present either a known browser `Origin` (which
  page script cannot forge) or the token in `<data-dir>/token`. Non-browser
  callers send no Origin and need the token.
- **"Allow for this session" means it.** The rule is held by the daemon in
  memory and dies with the session; the engine is never sent an
  `approve-for-session`, because an engine session resumes across restarts and
  would then stop offering us the call at all. And the unattended check runs
  *before* the remembered-rule check: a click made at 2pm with a human watching
  is not standing authority to act unreviewed at 6am.
- **Prompt order is stable on purpose.** Base, then identity, then the bot's
  memory, then workspace knowledge. Cached input is billed at a tenth of fresh,
  so reshuffling the prefix per turn quietly multiplies the bill.
- **A routine never inherits a refused tool.** Its allowlist is built from calls
  that actually succeeded — a routine distilled from a thread where you denied
  something must not hand that call back to a bot running unattended at 6am. The
  allowlist also restricts the *MCP servers*, not just the local tools, or a
  routine scoped to one GitHub tool would still be handed every tool the token
  can reach.
- **One run at a time per thread.** A second concurrent run shares the session,
  interleaves its output into the first run's message, and misattributes every
  token. The daemon refuses it with a message the UI can show.

---

## Commands

| | |
| --- | --- |
| `pnpm dev` | Daemon and UI together |
| `pnpm daemon` | Daemon only (`--engine=copilot`, `--port=`, `--data-dir=`) |
| `pnpm ui` | UI only. Add `?fixtures=1` to run with no daemon at all |
| `pnpm spike` | The P0 proof |
| `pnpm test` | Every package |
| `pnpm typecheck` | Every package |
| `pnpm tauri dev` | The desktop app |
| `pnpm verify` | Check every phase does what it claims |
| `pnpm flows` | Re-record the UX flow screenshots |
| `pnpm signin -- <url>` | Sign a browser profile into a site, by hand |
| `pnpm sync-product` | Push branding into the bundle config |

### Desktop builds

```bash
pnpm --filter @harness/desktop exec tauri dev     # run it
pnpm --filter @harness/desktop exec tauri build   # installers
```

Needs the Rust toolchain plus each platform's WebView dependencies (Tauri's
prerequisites page lists them; on Ubuntu it is `libwebkit2gtk-4.1-dev` and
friends). The shell compiles clean on Linux — `cargo check` was run against the
real Tauri 2 dependency tree, not assumed — but it has **not** been launched on
Windows or macOS yet, so treat the first `tauri dev` on each as the real test. **Code signing and notarisation are not set up** — do that before the
first external build, not after; retrofitting it is a miserable week.

**The escape hatch, stated in advance:** if Linux WebKitGTK rendering bugs cost
more than a week across Phases 1–2, switch the shell to Electron. The UI touches
no Tauri API outside a thin platform adapter, so that is a two-day job. Decide it
by the clock, not by argument.

---

## Where the numbers come from

Cost figures in the UI are estimates computed from published per-token rates in
[`packages/core/src/pricing.ts`](./packages/core/src/pricing.ts), not from
metered billing. They are labelled as estimates wherever they appear. Update
that one table when rates move.

The gap between a light and a heavy model on the same task is roughly tenfold,
which is why `routeModel` exists and why every bot has a `modelPolicy` with a
`light` model for triage and summarising. That is a Phase 1 feature, not an
optimisation.

---

## What is deliberately not here

- **A cloud runner.** Routines only fire while the app is running. That is the
  honest Phase 2 limitation and the entire point of Phase 3.
- **Computer use.** Bots reach the world through MCP and APIs. Any task whose
  last mile is a UI with no API will fail at the last step. Log those failures —
  that log is the evidence that decides whether Phase 4 happens and what it
  should be.
- **Accounts, sync, multi-user.** One workspace, one person, one machine.
- **OS keychain integration.** See `SecretVault`.

---

## Known gaps

Honest list, from an adversarial review of the daemon. None of these are
blocking for local single-user use; all of them matter before Phase 3 puts this
on a network.

- **The approval card shows the most recently opened tool call's arguments.**
  With parallel tool calls it can show the wrong ones. The fix is a
  `toolCallId` on `PermissionAsk`, plumbed through the adapter.
- **Sessions are evicted on archive and shutdown, but not on idle.** A very
  long-running workspace with many active threads holds more MCP processes than
  it needs.
- **`@mentioning` a second bot in an existing channel thread fails**, because a
  thread's engine session belongs to one bot. Either key sessions on
  `(thread, bot)` or reject the mention up front.
- **A channel with an empty member list is addressable by any bot.** Fail-open,
  and the wrong direction.
- **No handoff depth limit.** A → B → A burns budget until the cap trips.
- **No `browser_switch_tab`.** A bot can open and close tabs but cannot return
  to the first except by closing the second.
- **The container image has not been built in CI.** The Dockerfile is written
  and the failure mode that would have broken it (a production prune stripping
  `tsx`, which is the entrypoint's runtime) is fixed and verified against the
  dependency closure — but no daemon was available to run `docker build`, so
  treat the first build as the real test.
- **Single user.** The token is the whole authentication story. Accounts,
  per-user isolation and sharing are not built.

## Prior art

[Rakazo](https://github.com/elie222/rakazo) is the closest thing to this and
worth your time — same thesis, Apache-2.0, and further along in places. It puts
a live Linux desktop beside the chat and lets bots drive it; this project bets
instead on the engine seam and on approvals being the primary surface, and
reaches the world through MCP rather than a VM. Different wagers on the same
question.

## Licence

Apache-2.0. See [LICENSE](./LICENSE).

Note that this covers *this* code. `@github/copilot-sdk` is MIT, but its
**service** terms are separate and unresolved — see "Using the real engine"
above before shipping anything commercially on other people's Copilot
subscriptions.
