# Lob Bot: providers, background running, and channels bots can actually use

Audit date 2026-09-19, against `claude/release-direct-upload`. Every claim below
was read out of the code, not inferred from docs.

## What is already true

**The Gateway adapter exists and is good.** `packages/runtime/src/lobstack.ts`
is 1153 lines with its own test file. It speaks OpenAI-compatible HTTP to
`POST {base}/api/gateway/v1/chat/completions`, validates the key against
`/api/v1/usage` rather than `/models` (the model list is public and answers 200
to any string), and re-attaches `Authorization` across the apex → `www` redirect
itself, because RFC 9110 requires a client to drop it on a host change.

It is also **unreachable**. `config.ts:216`:

    const engineRaw = pick('engine', 'HARNESS_ENGINE', 'copilot');

CLI flag, then env var, then hardcoded `copilot`. The Tauri shell spawns the
daemon with no engine argument (`lib.rs:272`), so a packaged user always gets
Copilot. `Settings.tsx:249` renders the engine as read-only text. `NotSignedIn`
says so outright: *"There is no field in this window for it yet."* The key is
never persisted — `config.ts:230` reads it once into a closure and that is all.

**BYOK is a label, not a feature.** `AuthStatus.method` has a `'byok'` variant
and the Gateway adapter reports it, but it means *your Gateway key*. There is no
adapter that talks to `api.openai.com` or `api.anthropic.com` — grepped for both
hosts and for `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`; zero hits. `core/runtime.ts:7`
names it as future work.

**Bot creation is already fully custom.** `FirstBot.tsx` lets a user set name,
role and instructions freely; the three suggestions are starting points, not
templates. `Drawer.tsx` then edits model policy, connectors, skills, approval
policy and budget. This one needs no work — it needs more suggestions.

## What is not true

**The daemon dies with the window.** `lib.rs:620`:

    if let RunEvent::Exit = event { ... child.kill(); }

`ExitRequested` is never intercepted, so closing the last window exits the app,
which kills the daemon with SIGKILL — the graceful shutdown at `main.ts:174`
never runs. No tray icon, no autostart plugin, no single-instance plugin.

The scheduler and the run loop are already window-agnostic: `routines.ts:129`
is a plain `setInterval` in the daemon, and `orchestrator.ts:230` is fire-and-
forget. **Nothing in `packages/server` needs to change to run in the
background.** The entire gap is in `lib.rs`.

Found while reading it: launching the app twice gives two windows and one
daemon (`lib.rs:245` attaches to an open port rather than spawning). Quitting
the first window kills the daemon out from under the second, which will never
respawn one because spawning only happens in `setup`. That is a defect
independent of everything else here.

**Bots cannot talk to each other.** This is the big one, because it is the
premise of the product.

Nothing subscribes to `message.created` for dispatch. The bus has exactly two
subscribers — the WebSocket fan-out and the notifier — and the orchestrator
never listens to its own bus. `startRun` has four callers: a human message, a
resume, a handoff, and the scheduler. **A bot posting a message invokes
nothing.**

`rpc.ts:227` hardcodes `authorKind: 'human'` on the only path that starts a run
from a message. `resolveMention` (`rpc.ts:568`) returns a single id from a
start-anchored regex, so one message can never address two bots.

`handoff_to_bot` is not conversation. `orchestrator.ts:939` routes the work to
`dmFor(target)` — a **private DM thread** with no history. The tool text says
it: *"they cannot see this conversation"*, and nothing posts a result back.

And a thread is owned by exactly one bot (`schema.ts:82`, `bot_id NOT NULL`).
`orchestrator.ts:474` throws `CONFLICT` if a second bot is invoked in a thread
that already has a session. So even a human cannot get two bots talking in
`#general`: the second `@mention` fails.

**There is no reply model.** `message` has no `parent_id` — grepped
`parent|reply|replies|thread_ts` across core, store and server. A "thread" here
is a conversation, not a reply chain. The UI renders one flat list.

**Channels are seed-only.** `channel.create` and `channel.update` RPCs exist and
work; nothing in the UI calls them. The rail has "New bot" and no "New channel".
Every workspace has exactly one channel, `#general`, forever. Bots have four
local tools — `remember`, `handoff_to_bot`, `save_routine`, `ask_human` — and
none of them creates a channel or posts to one.

**There is one workspace, and it is a settings bag.** `workspace` has four
columns: id, name, knowledge_md, timestamps. `repos/workspace.ts:7` states the
position: *"Multi-workspace is a multi-file problem, not a multi-row one."*
`WorkspaceRepo` has only `get()` and `update()`. `ensureWorkspace` takes the
first row by `created_at` and ignores any others. Four tables already carry
`workspace_id` (bot, channel, connector, skill); the rest do not, and
`routines.scheduled()`, `approvals.listPending()`, `runs.spendByBot` and
`steps.spendByModel` are unscoped global scans.

## The loop problem, stated before it is built

`MAX_HANDOFF_DEPTH = 4` guards the handoff chain only. It lives on the in-memory
`ActiveRun` and is not persisted.

If a bot's message is allowed to invoke other bots, **nothing in this codebase
stops an infinite loop.** A message-triggered run starts at `handoffDepth: 0`
every time. There is no conversation-depth cap, no per-channel turn budget, no
self-reply suppression, no cooldown, and no rule against invoking the author of
the message being replied to. The only backstop is a per-bot monthly budget,
which is money already spent.

Any fan-out design has to land the brake in the same change as the engine.
