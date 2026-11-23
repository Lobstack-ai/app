# Outside agents

Lobstack can run other people's agent programs as one of your agents: Claude Code, Codex, Hermes Agent, Gemini CLI, GitHub Copilot CLI, OpenCode, Cursor, goose and about thirty more. They run under Lobstack's rules:

- they ask first, on the normal approval card;
- you can undo what they changed;
- every step and decision is in the run's record;
- they get Lobstack's own tools (memory, channels, ask a teammate, hand off, payments that ask first, routines) and the agent's connectors.

They use the person's own account. Lobstack never asks for, sees or stores their credentials.

This page is for developers. The code lives in:

- `packages/runtime/src/multiplex.ts`
- `acp.ts`, `acpTools.ts` and `acpAgents.ts`
- `packages/server/src/outsideAgents.ts`

## How it works

```
model picker: "Claude Code (your login)" = model id acp:claude-code
        │
RuntimeHost ── MultiplexRuntime ──┬── default engine (Gateway / own key / Copilot)
                                  └── acp: ─ ACP engine ── spawns <our node> <adapters>/claude-code-0.109.1/…/claude-agent-acp
                                                 │           (JSON-RPC over stdio)
                                                 └── tool host ◀─ loopback + token ─ bridge (stdio MCP server
                                                                                       the agent was given)
```

1. **Picking one.** An outside agent is an entry in the existing per-agent model picker. Its model id is `acp:<agentId>` (core `outsideAgent.ts`). Agents whose program is on PATH are listed (`OutsideAgentCatalog`), and so are the popular ones (Claude Code, Codex, Hermes, Gemini CLI, Copilot CLI, OpenCode, Cursor) even when they aren't installed yet: picking one sets it up from the conversation (see Easy setup). Finding them runs nothing; the first start runs the agent's documented check (`--version`, or `hermes acp --version`) once and refuses a program that fails it. Automatic picks ("best", "fast") never choose one, and the price table leaves them out. They show $0 because Lobstack doesn't bill them, not because they're free.
2. **Routing.** `MultiplexRuntime` sends a session whose model starts with `acp:` to the ACP engine, and everything else to the daemon's engine.
   - A route's session ids carry its prefix, so a saved id only ever goes back to the engine that minted it.
   - Moving an agent between engines opens a fresh session. Lobstack's visible history stays.
3. **Speaking ACP.** `acp.ts` is an ACP client built on `@agentclientprotocol/sdk` (Apache-2.0, pinned).
   - One agent process per Lobstack session, in its own process group, with its process working directory set to a neutral folder of ours (`<data>/acp/lobstack-acp-proc-*`), never the repository.
   - The sequence is `initialize`, then `session/new` with `cwd` set to the run's working copy, then `session/prompt` per turn.
   - `session/resume` or `session/load` picks a conversation back up, and `session/cancel` interrupts.
   - ACP has no system prompt, so the agent's Lobstack context goes first in its first turn.
4. **Events.**
   - `session/update` becomes text, thinking and tool steps.
   - The turn ends with `usage`, `message` and `idle`. Usage is the agent's own dollar estimate when it reports one, and `unpriced` otherwise.
5. **Our tools.** `acpTools.ts` serves the session's `localTools` and its connectors as one stdio MCP server, passed in `session/new.mcpServers`.
   - The server is a tiny bridge script, run with the daemon's own Node, that forwards to an in-process host over a loopback socket. The host refuses any connection without the session's one-time token.
   - Each call is checked against the tool's schema, put on a card when it isn't read-only (or a stricter rule covers the read), and run by the tool's own handler or by `McpPool`. These are the same helpers the Gateway and own-key engines use.
   - When the agent asks whether it may call one of our tools, the engine says yes to the agent and lets the tool host put the call itself on the card. That way there's one card, where the call actually runs.

## The safety model

The 2026-11-22 safety review's findings are fixed and tested in `runtime/src/acpSafety.test.ts`, with round 2 in `acpSafety2.test.ts` and `server/src/outsideAgentMoney.test.ts`.

| Promise | How it holds |
|---|---|
| **It asks first** | Every `session/request_permission` becomes a `permission` event that the daemon decides with the agent's approval rules, taint and earned autonomy, as for native tools. The engine never answers one itself, except to refuse. |
| **The agent's label never makes a call safe** | A read is a `files` ask on the real path, so the local-files rules decide: inside the agent's folders it runs without a card, outside them it gets a card, and a key store or the app's own data is never read. A read of two outside places at once is refused. A delete carries `delete: true`, so the never-earnable delete rule applies. A change Undo can't restore is irreversible: outside the working copy, or with no snapshot. "Outside" is decided on the real location, with symlinks resolved in the path and its parents, including a link to a file that doesn't exist yet. A glob that reaches out (`/etc/**`, `~/.ssh/*`, `../..`) is a `files` ask on its base. `mcp__<server>__<tool>` is a fingerprinted connector call, and because an agent names its own servers, every MCP call it makes is treated as one that may move money (`mayMoveMoney`): asked every time, even on "Never ask", refused unattended, never earnable. Anything else the agent didn't classify is irreversible and never earnable. |
| **A no stops it** | A deny is sent as the agent's `reject_once`. |
| **"Allow for this session" doesn't silence it** | It's sent as `allow_once`; the daemon keeps the session rule. An agent that offers only `allow_always` is refused. |
| **A timeout or a close is a no** | A permission waits up to an hour, then it's refused and the turn ends with the reason. Closing or stopping refuses everything still waiting. |
| **One card licenses one change** | A write the agent asks us to make skips its own card only when it is exactly the change an approved edit card showed. That's a whole new text, or the card's fragment (Claude Code's Edit card shows `old_string`/`new_string`) applied once to the file as it is now and giving exactly the content. Anything else gets its own card with the real diff: different text, a card with no diff, or a command's card. |
| **Files go through our guard** | File reads and writes over ACP are offered only with our guarded `write_file` (a repository is bound). Writes go through that tool. Reads stay inside the working copy, are capped at 1 MB, have secrets taken out, and are recorded as a `read_file` step, which marks the run as having read a file. The terminal capability isn't offered. |
| **The repository can't start code or change the rules** | The agent process runs in a neutral folder of ours, so a planted `node_modules` or `.npmrc` isn't what starts it. The repository is only `session/new.cwd`. Agents read project settings from that folder, and those can switch off asking, add sub-agents and skills with their own permissions, or run commands at start. The gate covers whole directories (`AGENT_SETTINGS_DIRS` in `acp.ts`: `.claude/`, `.cursor/`, `.gemini/`, `.qwen/`, `.codex/`, `.kiro/`, `.github/hooks`, …), `.mcp.json` and any root `.env*`. When any are there, the agent isn't started until a person approves a `setup` card naming them (never with nobody watching, never earnable). The yes is remembered for that project, that agent and a hash of those files' content (`acpConsent.ts`), so it's asked again only when the files change. The check runs again every turn against the exact state approved; a change stops the agent until a new yes. A change the agent asks to make there is itself a `setup` ask. A session that started after such a card resumes like any other. |
| **Adapters are pinned** | Claude Code, Codex, Gemini CLI and Copilot CLI run from pinned packages (the official adapters for Claude Code and Codex), installed with `npm ci` from a lockfile in this repo (`runtime/src/adapters/*/lock.json`, integrity for every package): public registry, empty user config, no scripts, version checked. There's no floating `npx`. |
| **No secrets in its environment** | An allow-list, not a deny-list: PATH, HOME, the user and shell, the locale, temp folders, XDG folders, the Windows basics, proxies with any `user:password@` removed, `NO_PROXY`, and CA bundles. Plus the agent's own sign-in variables (`envKeys`). Everything else is dropped, whatever it's called. |
| **The network limit is said out loud** | A repository with a network allowlist promises its commands reach only those hosts. An outside agent runs its own commands outside that jail, so the first time it runs there it asks once, on a `setup` card that says the allowed-sites list doesn't apply to it. The card is never approved unattended and never earnable. The yes is remembered for that project and that agent only (`network:<project>:<agent>`). A no is one message, and nothing runs. |
| **Connectors stay ours** | Connector specs are never handed to the agent; they reach it only through the tool host, which gates every call. A call to one of our tools is recognised only by its exact name under the session's random server name *and* arguments that fit the tool's schema. The agent's own step for it is still recorded. |
| **Undo covers it** | The run's Undo snapshot is taken before the agent starts and before every turn. A failed snapshot makes every change irreversible on its card. |
| **No orphans** | Close and stop kill the agent's whole process group (SIGTERM, then SIGKILL), or use `taskkill /T` on Windows. Agent processes are recorded (`<data>/acp-agents.json`, written atomically) with their start time and full command line for this boot. The next engine kills any a dead daemon left behind, but only an exact match: never itself or its own group, and nothing after a reboot. Windows relies on the shell's job object. |

**What a host can't stop.** An outside agent's owner can tell it, in the agent's own settings in their home folder, not to ask before some actions. A change made that way never reaches Lobstack before it happens. Lobstack still snapshots first, so Undo works, and it records the step, labelled "Ran without asking first: the agent's own settings allowed it."

## Easy setup

Brandon, 2026-11-22: "Let the agents run. Do what's best and easiest UX so there is not complications or confusion. User can do everything within Lobstack app." Each yes is asked once and remembered, an agent that isn't ready sets itself up from inside the conversation, and the safety floors above stay. There are no new screens: everything is a card or a message in the conversation.

- **Remembered yeses.** `ConsentStore` (`runtime/src/acpConsent.ts`) keeps them in `<data>/acp-consents.json`, written whole (a temporary file, then a rename). Keys are `network:<project>:<agent>` and `settings:<project>:<agent>:<content hash>`. A project is the bot's repository (`repo:<id>`), else the bot's own folder (`bot:<id>`) (`outsideAgentProject` in `server/src/outsideAgentGuards.ts`). The store also maps a session that started after a card (`<agent>:pending-<id>`) to the agent's own session id, so it resumes after a restart.
- **Forgetting a yes.** There's no screen for it yet. Delete `<data>/acp-consents.json`, or one entry in it, or call `ConsentStore.revoke(prefix)` (for example `network:repo:<id>`). The next session asks again.
- **Order of a first turn.** Install, then the network card, then the settings gate, then start. Each is skipped when it's already settled. When nothing needs settling, the session starts at once.
- **Install.** A pinned package (Claude Code, Codex, Gemini CLI, Copilot CLI) gets one card, "Install <agent> (about N MB)". A yes runs `npm ci` from our lockfile into our own folder (`ensureAdapter`). Anything else that isn't installed gets one message with its official link: "Install it from <link>, then send your message again." There's no card and nothing runs.
- **Sign-in.** When a prompt fails with ACP's `auth_required`, the engine signs in and tries the turn once more. An agent that opens its own sign-in (an ACP auth method of the agent type) gets one card, then `authenticate`. A terminal sign-in (`type: "terminal"`, offered because we advertise `clientCapabilities.auth.terminal` when the app has a terminal panel) gets one card. Its command is then typed into a new tab of the app's own terminal panel, followed by "Finish signing in to <agent> in the terminal panel, then send your message again." Lobstack never sees, asks for or stores a password.
- **Plain errors.** A start that fails, an install that fails, a crash mid-turn and an expired sign-in are each one message with one next step, as the turn's answer (for example "Codex stopped unexpectedly. Send your message again to restart it."). The raw detail and the agent's stderr go on an `agent_status` step, never into the conversation. After a crash, the next message restarts the agent and resumes its session.
- **No double asks for an ordinary edit.** Claude Code's Edit card shows a fragment, then writes the whole file through us. The write runs without a second card when it is exactly that fragment applied once (`matchesApproved`).
- **Left as it is: picker wording.** The model picker's line under each model is hard-coded in the UI (`Drawer.tsx`, `${m.tier} · $${price} per M in`), so an outside agent still shows a tier and $0 there. Changing it is a UI change, which this work doesn't make.

## Adding an agent

1. Find its launch command in an official source: preferably the [ACP registry](https://github.com/agentclientprotocol/registry) (`<id>/agent.json`, `distribution`), otherwise the agent's own documentation. Don't guess a command.
2. Add an entry to `OUTSIDE_AGENTS` in `packages/runtime/src/acpAgents.ts`:
   - `id`: lowercase and dashes; it becomes `acp:<id>`.
   - `name`: the picker adds "(your login)".
   - `homepage`.
   - `source`: the URL you verified the command at, pinned to a commit for the registry.
   - `detect`: the program names that mean it's installed. No two entries may claim the same name.
   - `launch`:
     - `{ kind: 'bin', args }` runs the detected program;
     - `{ kind: 'adapter', adapter, args }` runs an official adapter from `acpAdapters.ts`. Add a new one with a `manifest.json` and a `lock.json` generated with `npm install --package-lock-only --ignore-scripts --registry=https://registry.npmjs.org/`.
   - `check`: the documented command that proves it's this agent (default `--version`), and `identity`: what its output must match (default: a version number). Use `variants` when a second program name starts or checks differently.
   - `envKeys`: the agent's own sign-in variables.
   - `popular: true` lists it even when it isn't installed; `pinned: '<adapter>'` installs it from our lockfile on a yes.
   - Don't add an agent whose program name is common enough to be something else (see `LEFT_OUT_AMBIGUOUS`).
   - `auth`: how the person signs in, in the agent itself.
   - `mcp: true`: only when its own docs say it takes client MCP servers.
3. `pnpm --filter @harness/runtime test` checks:
   - the source is official;
   - ids and programs are unique;
   - adapters are pinned.

## Testing

- `runtime/src/__fixtures__/fake-acp-agent.mjs` is a real ACP agent process with no model. Its prompt says what to do: `edit:`, `fswrite:`, `fragedit:`, `rogue:`, `run:`, `read:`, `mcp:`, `cost:`, `hang`, `crash`. `FAKE_ACP_AUTH=agent|terminal` makes it need a sign-in. No test depends on a real agent CLI.
- `runtime/src/acp.test.ts` covers the engine: asks, denies, timeout, mapping, kill, resume.
- `runtime/src/acpSafety.test.ts` covers the safety review's cases (C1 to C3, I1 to I5 and the minors), each a regression that fails on the old engine. `__fixtures__/review-agent.mjs` asks for one thing and then does another.
- `runtime/src/acpEasySetup.test.ts` covers easy setup: remembered yeses, the network card, install, sign-in both ways, plain errors and a crash restart, and one card for a fragment edit.
- `runtime/src/acpTools.test.ts` covers our tools over MCP and the bridge's token.
- `runtime/src/acpAgents.test.ts` covers the catalogue and detection.
- `server/src/outsideAgent.integration.test.ts` runs the real orchestrator with a real repository and git. It checks that the agent's asks are our cards, that a no stops it, that Undo restores what it changed (including without asking), and that our tools over MCP are our cards.
