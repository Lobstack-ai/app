# Using a Lobstack agent from another app

Status: shipped behind a per-agent key (protocol 16, migration 61). Brandon, 2026-12-09: "run agents on real work, because of the approvals and receipts."

## What it is

An agent running outside the app (Claude Code, Codex or OpenClaw in a terminal, Cursor, any MCP client) can use **one** Lobstack agent's tools and connectors through an MCP server Lobstack provides. It works *as* that agent:

- it gets that agent's tools, connectors, memory, tables, channels and teammates, and nothing else;
- anything that changes something goes on that agent's approval card, in its Approvals, decided by its own rules;
- every call is a step in a run of that agent, with a receipt in Activity, labelled with the outside app's name.

The person turns it on per agent in the agent's settings › Permissions › Use from another app.

## How it fits together

```
outside app (Claude Code, Codex, …)
   │ stdio MCP: initialize, tools/list, tools/call
   ▼
lobstack-mcp.cjs          written by the app to <data>/outside-apps/, run with the app's own Node.
   │                      Holds no tools and no secrets of its own: the agent id is an argument,
   │                      the key comes from LOBSTACK_AGENT_KEY in its environment.
   │ newline JSON over 127.0.0.1:<port from endpoint.json>
   ▼
OutsideDoor               server/src/outsideMcp.ts. Checks the key, then for each stretch of work
   │                      starts a run of the agent: Orchestrator.startRun({ engine: 'outside-app:mcp' }).
   ▼
the agent's session       built by the orchestrator exactly as for any engine (tools, connectors,
   │                      memory, approval rules, Undo snapshots, redaction).
   ▼
outside-app engine        runtime/src/outsideMcp.ts. Calls no model. Serves the connection's
                          requests through ToolGate (runtime/src/acpTools.ts), the same gate that
                          serves outside agents running inside the app.
```

`ToolGate` was split out of `AcpToolHost` for this, so there is one copy of "check the arguments, ask when it must, run on a yes, label the result". `AcpToolHost` keeps its own transport and one-time token, unchanged.

Why a run per stretch of work, and not a free-standing tool server: a run is what the rest of Lobstack already understands. Approvals belong to runs, receipts are a run's steps, the taint rule is per run, Stop stops a run, and Activity lists runs. Reusing it means none of those needed a second path, and none can be skipped.

## Threat model

### Assets

- The agent's connectors and the person's accounts behind them (email, Slack, GitHub, payments).
- The agent's memory, tables, channels and files.
- The person's attention: a flood of cards is an attack too.

### Who might attack

1. **Another program on the same computer**, run by the same user or another user, that wants to act as an agent.
2. **A web page** in the person's browser trying to reach a loopback port.
3. **Another computer** on the network.
4. **The outside app itself**, or the model inside it, steered by something it read (prompt injection), trying to do more than the person would approve.
5. **Someone who got hold of the key** (from a config file, a screenshot, a dotfiles repo).

### What stops each

| Threat | What stops it |
|---|---|
| A program with no key | The door refuses the first line unless it carries the agent's current key. The key is 256 random bits, compared by SHA-256 in constant time (`timingSafeEqual`). A missing, wrong, unknown-agent or turned-off key all get the same words, so the refusal says nothing about which agents exist. |
| A web page | The door is a raw TCP socket that speaks newline JSON, not HTTP; a browser cannot open one. It is on its own port, separate from the app's WebSocket and its origin checks. |
| Another computer | The door listens on 127.0.0.1 only, whatever address the daemon itself serves on, and refuses any connection whose remote address isn't loopback. A daemon on a server (Docker) can still only be reached from that server. |
| The outside app asking for more | It can call only the tools the agent's session was built with. Arguments are checked against each tool's schema before anything else. Anything not read-only, or a read a stricter rule covers, is a `permission` event that the orchestrator decides with the agent's own rules, autonomy and money rules, and puts on a card. Nothing the outside app sends can answer a card: answers come only from the person, through the app. |
| Injection steering the outside app | The run starts as having read outside content (`TAINT_REASONS.outside`: "This came from an app outside Lobstack, which may have read anything first"). Under the taint rule, sends, deletes, payments and other irreversible steps ask even where an Allow rule, an earned permission or "Never ask" would let them through, and never offer "Always allow". Memory it writes is marked unverified. |
| A stolen key | It works only from the same computer, only while the app is open, only as that one agent, and every change still waits for the person on a card that names the app. Settings shows when it was last used and by what. Turn off or Make a new key stops it at once, live connections included (every request re-checks the key). |
| Key in logs | The key is never logged, never stored (only its hash and last four characters), and travels in the environment, not on the command line where `ps` shows it. The door logs "refused" with no detail and "came in" with the agent id and app name only. |
| A flood of calls or cards | One run at a time per conversation; a second connection from the same app gets its own conversation. An approval nobody answers is refused after an hour. A first line over 8 KB, or no first line within 10 seconds, closes the connection. |

### What it does not protect against

- **Malware already running as the person** can read the key from the outside app's config file (`~/.claude.json`, `~/.codex/config.toml`, `~/.cursor/mcp.json`), just as it can read those apps' own credentials. It still gets only what the agent's cards allow, and the person still sees each card. Codex can read the key from the shell's environment instead (`env_vars = ["LOBSTACK_AGENT_KEY"]`) for people who keep secrets out of config files.
- **What the outside app does with its own tools.** Its own file edits and commands are its business; only calls to Lobstack's tools go through Lobstack. This is the difference from running Claude Code *inside* Lobstack (docs/outside-agents.md), where its own edits and commands are on Lobstack's cards too.
- **The client's name is its own word.** "Claude Code" on a card is what the connecting app called itself (MCP `clientInfo`). It is shown to tell runs apart, not as proof. The key is the proof.

## What an outside app can and cannot do

It **can**: list the agent's tools; call read-only ones (they run at once and are recorded); ask to call the rest (each waits for the person); use the agent's connectors through Lobstack, without ever seeing their credentials.

It **cannot**: approve anything; use a tool the agent doesn't have; act as a different agent with this key; reach the door from another computer; keep working after the key is turned off; get a connector's token or the key back from Lobstack.

## Running it

- **Per agent, one key.** Make a new key replaces the old one. Off keeps the record of past runs.
- **Runs.** The first request starts a run in a conversation called "From <app>". It ends when the app disconnects, when the person presses Stop (the app is told why, and its next call starts a new run), or after 15 quiet minutes. Its message says how many calls it made and how it ended.
- **Timeouts.** A call that waits on a card can wait up to an hour. Codex's default tool timeout is 60 seconds, so its setup sets `tool_timeout_sec = 3600`. Claude Code's idle limit for a stdio call is 30 minutes: the bridge sends a progress notification every minute when the call carries a progress token; when it doesn't, a card left longer than 30 minutes fails in Claude Code (and is refused in Lobstack when the run ends).
- **Packaging.** The bridge is written from a string at start (like the in-app tool bridge), so the bundled daemon needs nothing beside it. The setup runs it with the app's own Node (`process.execPath`, the bundled runtime in a packaged app), so nothing has to be installed. If the app is moved, the paths in the setup change: copy the setup again.

## Deferred

- **Cancelling from the outside app.** MCP `notifications/cancelled` is not forwarded yet; a card stays up until answered or the run ends.
- **Several keys per agent** (one per app, each revocable). One key is enough to start and keeps Settings simple.
- **A shared server.** Keys are made by admins only, and the door is loopback only, so an outside app on a laptop can't use a Lobstack running elsewhere. Reaching a remote daemon safely would need the people tokens and TLS, and is a separate design.

## Tests

- `runtime/src/outsideMcp.test.ts`: the engine with a fake connection. A read runs at once and is labelled; a change is a `permission` event naming the app and does not run until a yes; a no never runs it; bad arguments never reach a card; the turn ends with a summary when the app goes; Stop refuses what is waiting and closes the connection; a quiet spell ends the turn.
- `server/src/outsideMcp.test.ts`: keys (hashed, shown once, constant-time compare, admin-only), the door's refusals (missing, wrong, unknown agent, turned off, not JSON), the bridge's plain errors, and a fake MCP client running the real bridge against the real orchestrator: tools listed, a read labelled, a card on the agent's Approvals with a yes and a no, receipts on the run, the taint line on cards, turning the key off mid-connection, and Stop.
