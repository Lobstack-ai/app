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
Brain › Runtime: "Claude Code" = Bot.runtime acp:claude-code   (docs/design/run-any-agent.md)
        │  engineModel(bot) hands the engine that same id as the session's model
        │
RuntimeHost ── MultiplexRuntime ──┬── default engine (Gateway / own key / Copilot)
                                  └── acp: ─ ACP engine ── spawns <our node> <adapters>/claude-code-0.109.1/…/claude-agent-acp
                                                 │           (JSON-RPC over stdio)
                                                 └── tool host ◀─ loopback + token ─ bridge (stdio MCP server
                                                                                       the agent was given)
```

1. **Picking one.** An outside agent is a *runtime*, not a model: it's picked in the agent's Brain tab › Runtime, or from Settings › Runtime › Use for an agent, and stored as `Bot.runtime` = `acp:<agentId>` (core `agentRuntime.ts`, migration 60; before that it was the agent's model id, which is still read and still written on the sync and pack wires). It is never in a model list. Agents whose program is on PATH are listed (`OutsideAgentCatalog`), and so are the popular ones (Claude Code, Codex, Hermes, Gemini CLI, Copilot CLI, OpenCode, Cursor) even when they aren't installed yet: picking one sets it up from the conversation (see Easy setup). Finding them runs nothing; the first start runs the agent's documented check (`--version`, or `hermes acp --version`) once and refuses a program that fails it. Automatic picks ("best", "fast") never choose one, and the price table leaves them out. Their prices are 0 because Lobstack doesn't bill them, not because they're free, so the UI never shows that 0 (see Picker wording).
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

The 2026-11-22 safety review's findings are fixed and tested in `runtime/src/acpSafety.test.ts`, with round 2 in `acpSafety2.test.ts`, round 3 in `acpSafety3.test.ts` and round 4 in `acpSafety4.test.ts`, plus `server/src/outsideAgentMoney.test.ts` for both.

| Promise | How it holds |
|---|---|
| **It asks first** | Every `session/request_permission` becomes a `permission` event that the daemon decides with the agent's approval rules, taint and earned autonomy, as for native tools. The engine never answers one itself, except to refuse. |
| **The agent's label never makes a call safe** | A read is a `files` ask on the real path, so the local-files rules decide: inside the agent's folders it runs without a card, outside them it gets a card, and a key store or the app's own data is never read. A read of two outside places at once is refused. A delete carries `delete: true`, so the never-earnable delete rule applies. A change Undo can't restore is irreversible: outside the working copy, or with no snapshot. "Outside" is decided on the real location, with symlinks resolved in the path and its parents, including a link to a file that doesn't exist yet. A glob that reaches out (`/etc/**`, `~/.ssh/*`, `../..`) is a `files` ask on its base. `mcp__<server>__<tool>` is a fingerprinted connector call, and because an agent names its own servers, every MCP call it makes is treated as one that may move money (`mayMoveMoney`): asked every time, even on "Never ask", refused unattended, never earnable. Anything else the agent didn't classify is irreversible and never earnable. |
| **A no stops it** | A deny is sent as the agent's `reject_once`. |
| **"Allow for this session" doesn't silence it** | It's sent as `allow_once`; the daemon keeps the session rule. An agent that offers only `allow_always` is refused. |
| **A timeout or a close is a no** | A permission waits up to an hour, then it's refused and the turn ends with the reason. Closing or stopping refuses everything still waiting. |
| **One card licenses one change** | A write the agent asks us to make skips its own card only when it is exactly the change an approved edit card showed. That's a whole new text, or the card's fragment (Claude Code's Edit card shows `old_string`/`new_string`) applied once to the file as it is now and giving exactly the content. Anything else gets its own card with the real diff: different text, a card with no diff, or a command's card. |
| **Files go through our guard** | File reads and writes over ACP are offered only with our guarded `write_file` (a repository is bound). Writes go through that tool. Reads stay inside the working copy, are capped at 1 MB, have secrets taken out, and are recorded as a `read_file` step, which marks the run as having read a file. The terminal capability isn't offered. |
| **The repository can't start code or change the rules** | The agent process runs in a neutral folder of ours, so a planted `node_modules` or `.npmrc` isn't what starts it. The repository is only `session/new.cwd`. Agents read project settings from that folder, and those can switch off asking, add sub-agents and skills with their own permissions, or run commands at start. The gate covers whole directories (`AGENT_SETTINGS_DIRS` in `acp.ts`: `.claude/`, `.cursor/`, `.gemini/`, `.qwen/`, `.codex/`, `.kiro/`, `.github/hooks`, …), `.mcp.json` and any root `.env*`. When any are there, the agent isn't started until a person approves a `setup` card naming them (never with nobody watching, never earnable). The yes is remembered for that project, that agent and a hash of those files' content (`acpConsent.ts`), so it's asked again only when the files change. A link in them is followed when every step of it stays inside the repository (a shared `CLAUDE.md`, a skills folder): its text and what it leads to are hashed, and where it leads counts as a settings place too. Settings that can't be hashed whole aren't started in at all: a link, in them or as a parent folder, that leads outside the repository at any step, or more than 2,000 files or 20 MB. That's one plain message saying why. After a yes the files are read again, and a change made while the card was up gets a new card. They're checked again just after the agent starts and every turn, against the exact state approved; a change stops the agent until a new yes. A change the agent asks to make there is itself a `setup` ask, judged by the name it gave (`.claude/settings.json`, even through a link) and by where the file really is. A session that started after such a card resumes like any other. |
| **Adapters are pinned** | Claude Code, Codex, Gemini CLI, Copilot CLI and Grok Build run from pinned packages (the official adapters for Claude Code and Codex), installed with `npm ci` from a lockfile in this repo (`runtime/src/adapters/*/lock.json`, integrity for every package): public registry, empty user config, no scripts, version checked. There's no floating `npx`. Each lock records the `libc` of its Linux packages, so one platform binary is installed, not both the glibc and musl ones. |
| **No secrets in its environment** | An allow-list, not a deny-list: PATH, HOME, the user and shell, the locale, temp folders, XDG folders, the Windows basics, proxies with any `user:password@` removed, `NO_PROXY`, and CA bundles. Plus the agent's own sign-in variables (`envKeys`). Everything else is dropped, whatever it's called. |
| **The network limit is said out loud** | A repository with a network allowlist promises its commands reach only those hosts. An outside agent runs its own commands outside that jail, so the first time it runs there it asks once, on a `setup` card that says the allowed-sites list doesn't apply to it. The card is never approved unattended and never earnable. The yes is remembered for that project, that agent and that exact list only (`network:<project>:<agent>:<list hash>`), so a changed list asks again. A no is one message, and nothing runs. |
| **Lobstack's own data isn't the agent's** | Any ask that names a place in Lobstack's data folder outside the agent's working copy is refused with no card, whatever kind the agent gives it and whatever the approval mode (`refusalFor`, `protectedRoots`). That covers the database, the vault, the remembered yeses, other agents' folders and the installed adapters. Paths are real locations from the native realpath, so the case and any Windows short name are as the disk stores them. They're compared as the file system compares names: case-insensitively on macOS and Windows (`samePathOrInside`). The remembered yeses are also signed (an HMAC with a key kept in the vault) and the file is readable by its owner only. An entry anything else writes, including an agent whose own settings let it edit without asking, isn't a yes. If the vault can't give the key at start, the daemon starts anyway: it logs a warning and uses a key for that run only, so remembered yeses are asked again. |
| **A file with another name isn't licensed by its first** | A change to a file with a hard link elsewhere (`nlink` above 1) changes it there too. So it's irreversible on its card, isn't remembered for the session, is never earnable (core `hard-linked-file`) and always gets its own card. A hard-linked agent settings file is refused outright. |
| **Connectors stay ours** | Connector specs are never handed to the agent; they reach it only through the tool host, which gates every call. A call to one of our tools is recognised only by its exact name under the session's random server name *and* arguments that fit the tool's schema. The agent's own step for it is still recorded. |
| **Undo covers it** | The run's Undo snapshot is taken before the agent starts and before every turn. A failed snapshot makes every change irreversible on its card. |
| **No orphans** | Close and stop kill the agent's whole process group (SIGTERM, then SIGKILL), or use `taskkill /T` on Windows. Agent processes are recorded (`<data>/acp-agents.json`, written atomically) with their start time and full command line for this boot. The next engine kills any a dead daemon left behind, but only an exact match: never itself or its own group, and nothing after a reboot. Windows relies on the shell's job object. |

**What a host can't stop.** An outside agent's owner can tell it, in the agent's own settings in their home folder, not to ask before some actions. A change made that way never reaches Lobstack before it happens. Lobstack still snapshots first, so Undo works, and it records the step, labelled "Ran without asking first: the agent's own settings allowed it."

## Easy setup

Brandon, 2026-11-22: "Let the agents run. Do what's best and easiest UX so there is not complications or confusion. User can do everything within Lobstack app." Each yes is asked once and remembered, an agent that isn't ready sets itself up from inside the conversation, and the safety floors above stay. There are no new screens: everything is a card or a message in the conversation.

- **Remembered yeses.** `ConsentStore` (`runtime/src/acpConsent.ts`) keeps them in `<data>/acp-consents.json`, written whole (a temporary file, then a rename). Keys are `network:<project>:<agent>:<list hash>` and `settings:<project>:<agent>:<content hash>`. Each entry is signed with a key from the vault (`outsideAgentConsentKey` in `server/src/outsideAgents.ts`), and the file is written readable by its owner only. A project is the bot's repository (`repo:<id>`), else the bot's own folder (`bot:<id>`) (`outsideAgentProject` in `server/src/outsideAgentGuards.ts`). The store also maps a session that started after a card (`<agent>:pending-<id>`) to the agent's own session id, so it resumes after a restart.
- **Forgetting a yes.** Settings › Permissions › Outside agents lists each remembered yes in plain words ("Claude Code may start in **my-repo** with its project settings") with a Forget button. Behind it, `outsideAgents.consents.list` and `outsideAgents.consents.forget` (`server/src/rpcOutsideAgents.ts`) read the same signed file with the same key: the list sends display fields only, never a key, hash or signature, and Forget revokes exactly that key. The engine reads the file on every check, so the next start asks again. Deleting `<data>/acp-consents.json` still works too. An install isn't a remembered yes (the program is simply there), so it isn't listed.
- **Order of a first turn.** Install, then the network card, then the settings gate, then start. Each is skipped when it's already settled. When nothing needs settling, the session starts at once.
- **Install.** A pinned package gets one card, "Install <agent> (about N MB)": Claude Code (about 390 MB), Codex (450), Gemini CLI (100), Copilot CLI (210) or Grok Build (270), measured on Linux x64. Gemini CLI's native modules (`@lydell/node-pty`, `@github/keytar`) ship prebuilt and load without install scripts, so its terminal tools and saved sign-in work. A yes runs `npm ci` from our lockfile into our own folder (`ensureAdapter`). Anything else that isn't installed gets one message with its official link: "Install it from <link>, then send your message again." There's no card and nothing runs.
- **Sign-in.** When a prompt fails with ACP's `auth_required`, the engine signs in and tries the turn once more. An agent that opens its own sign-in (an ACP auth method of the agent type) gets one card, then `authenticate`. A terminal sign-in (`type: "terminal"`, offered because we advertise `clientCapabilities.auth.terminal` when the app has a terminal panel) runs only when its arguments are exactly one the catalogue lists for that agent (`terminalSignIn`). It always runs with the agent's own program from the catalogue. A command the agent names itself (`_meta["terminal-auth"]`) is ignored, because the terminal has the person's whole environment. One card shows the exact command, and then it's typed into a new tab of the app's own terminal panel. `terminalLine` quotes it, curly quotes too on PowerShell. For a `.cmd` agent on Windows it types the `.cmd` itself with the call operator (`program`), never the cmd.exe line built for starting it, followed by "Finish signing in to <agent> in the terminal panel, then send your message again." Any other terminal sign-in is one message: open the agent once and sign in. Cards name the agent from the catalogue, never the agent's own label for its sign-in. Lobstack never sees, asks for or stores a password.
- **Plain errors.** A start that fails, an install that fails, a crash mid-turn and an expired sign-in are each one message with one next step, as the turn's answer (for example "Codex stopped unexpectedly. Send your message again to restart it."). The raw detail and the agent's stderr go on an `agent_status` step, never into the conversation. After a crash, the next message restarts the agent and resumes its session.
- **No double asks for an ordinary edit.** Claude Code's Edit card shows a fragment, then writes the whole file through us. The write runs without a second card when it is exactly that fragment applied once (`matchesApproved`).
- **Runtime wording.** Settings › Runtime and the Brain tab list each one by its plain name with one line saying whose account it uses ("Uses your Claude subscription"), its mark (single-colour Simple Icons, or initials) and a status only when it matters: Needs sign-in, Not installed, Error. The words a person reads never say "CLI", "ACP", "engine" or "outside agent" (`ui/src/lib/runtimes.ts`). The status comes from the catalogue: `notInstalled`, `installSizeMb`, `installUrl`, and `agentProblem` (the last start's sign-in or error, kept per engine until it next answers cleanly). No tier or $ rate is shown for one anywhere: it isn't in the model price table, and Spend and a run's receipt say "Your own account" where an outside agent's usage has no figure of its own.

## The other direction: a Lobstack agent used from another app

Everything above is an outside agent running *inside* Lobstack. The reverse also works: Claude Code, Codex, OpenClaw, Cursor or any MCP client running on its own uses one Lobstack agent's tools and connectors, with that agent's approvals and receipts. The design note with the threat model is [design/outside-agents.md](design/outside-agents.md).

```
outside app ──stdio MCP──▶ <data>/outside-apps/lobstack-mcp.cjs ──127.0.0.1 + key──▶ door (server outsideMcp.ts)
                           (run with the app's own Node)                               │
                                                     Orchestrator.startRun({ engine: 'outside-app:mcp' })
                                                                                       │ the agent's own session
                                                     outside-app engine (runtime outsideMcp.ts) ── ToolGate (acpTools.ts)
```

- **Setting it up.** The agent's settings › Permissions › Use from another app › Make a key. The key (`lsa_…`, 256 bits) is shown once and stored as its SHA-256 (`outside_access`, migration 61). The section then shows the copy-paste setup for Claude Code, Codex, OpenClaw, Cursor or any MCP app, and "last used … by …". Make a new key and Turn off act at once, live connections included (`outsideAccess.create`, `outsideAccess.revoke`).
- **The door.** A listener on 127.0.0.1 only, on a port chosen at start and written to `<data>/outside-apps/endpoint.json` (owner-only). The first line names the agent and carries the key; the key is checked against the stored hash in constant time, and a missing, wrong or turned-off key gets the same refusal. Every later request checks the key is still the agent's current one.
- **A run of the agent.** The first request starts a run of that agent in a conversation of its own ("From Claude Code"), with the session model `outside-app:mcp`. The orchestrator builds the session exactly as for any engine: the agent's tools, connectors, memory and approval rules. The engine behind it calls no model; it serves the outside app's `tools/list` and `tools/call` through `ToolGate`, the gate the in-app outside agents use. So every call is schema-checked, anything not read-only is a card in the agent's Approvals (its heading starts with the app's name), results are labelled, and each call is a step with a receipt in Activity. The run starts as having read outside content (`TAINT_REASONS.outside`), so sends, deletes and payments ask even where a rule would allow them.
- **Ending.** A run ends when the outside app goes, when the person presses Stop (the app is told, and its next call starts a new run), or after 15 quiet minutes. An approval nobody answers is refused after an hour.
- **Timeouts in the outside app.** Codex gives a tool 60 seconds by default, so its setup sets `tool_timeout_sec = 3600`. Claude Code's idle limit for a stdio call is 30 minutes; the bridge sends a progress notification every minute when Claude Code asks for progress, so a call waiting on a card stays alive.
- **Tests.** `runtime/src/outsideMcp.test.ts` (the engine with a fake connection) and `server/src/outsideMcp.test.ts` (keys, the door's refusals, and a fake MCP client running the real bridge against the real orchestrator: cards, a yes, a no, labelled results, receipts, turning a key off mid-connection, Stop).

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
     - `{ kind: 'adapter', adapter, args }` runs an official adapter from `acpAdapters.ts`. Add a new one with a `manifest.json` and a `lock.json` generated with `npm install --package-lock-only --ignore-scripts --registry=https://registry.npmjs.org/`. Then run `node scripts/adapter-lock-libc.mjs <lock.json>`, because npm 10 doesn't record `libc`. It asks about each package by its real name, so it works for npm aliases too. Measure the install and set `sizeMb`.
   - `check`: the documented command that proves it's this agent (default `--version`), and `identity`: what its output must match (default: a version number). Use `variants` when a second program name starts or checks differently.
   - `envKeys`: the agent's own sign-in variables.
   - `terminalSignIn`: the argument lists of its terminal sign-ins, from its own source. Only these are ever run.
   - `popular: true` lists it even when it isn't installed; `pinned: '<adapter>'` installs it from our lockfile on a yes.
   - Don't add an agent whose program name is common enough to be something else (see `LEFT_OUT_AMBIGUOUS`).
   - `auth`: how the person signs in, in the agent itself.
   - `mcp: true`: only when its own docs say it takes client MCP servers.
3. `pnpm --filter @harness/runtime test` checks:
   - the source is official;
   - ids and programs are unique;
   - adapters are pinned.

## Testing

- `runtime/src/__fixtures__/fake-acp-agent.mjs` is a real ACP agent process with no model. Its prompt says what to do: `edit:`, `fswrite:`, `fragedit:`, `rogue:`, `run:`, `read:`, `mcp:`, `cost:`, `hang`, `crash`. `FAKE_ACP_AUTH=agent|terminal` makes it need a sign-in. `__fixtures__/fake-meta-agent.mjs` is the same agent, except that its terminal sign-in names a command of its own (round 3). No test depends on a real agent CLI.
- `runtime/src/acp.test.ts` covers the engine: asks, denies, timeout, mapping, kill, resume.
- `runtime/src/acpSafety.test.ts` covers the safety review's cases (C1 to C3, I1 to I5 and the minors), each a regression that fails on the old engine. `__fixtures__/review-agent.mjs` asks for one thing and then does another.
- `runtime/src/acpSafety3.test.ts` covers round 3: settings behind a link or past the cap, terminal sign-in from the catalogue only, Lobstack's data and signed yeses, one platform binary, a change while the card is up, and a changed network list.
- `runtime/src/acpSafety4.test.ts` covers round 4: the data folder by another case, every ask kind, links inside the repository, hard links, a `.cmd` agent's sign-in and the libc script with aliases.
- `runtime/src/acpEasySetup.test.ts` covers easy setup: remembered yeses, the network card, install, sign-in both ways, plain errors and a crash restart, and one card for a fragment edit.
- `runtime/src/acpTools.test.ts` covers our tools over MCP and the bridge's token.
- `runtime/src/acpAgents.test.ts` covers the catalogue and detection.
- `server/src/outsideAgent.integration.test.ts` runs the real orchestrator with a real repository and git. It checks that the agent's asks are our cards, that a no stops it, that Undo restores what it changed (including without asking), and that our tools over MCP are our cards.
