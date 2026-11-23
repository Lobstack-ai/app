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
                                  └── acp: ─ ACP engine ── spawns `npx -y @agentclientprotocol/claude-agent-acp@…`
                                                 │           (JSON-RPC over stdio)
                                                 └── tool host ◀─ loopback + token ─ bridge (stdio MCP server
                                                                                       the agent was given)
```

1. **Picking one.** An outside agent is an entry in the existing per-agent model picker. Its model id is `acp:<agentId>` (core `outsideAgent.ts`). Only agents whose program is on PATH are listed (`OutsideAgentCatalog`). Automatic picks ("best", "fast") never choose one, and the price table leaves them out. They show $0 because Lobstack doesn't bill them, not because they're free.
2. **Routing.** `MultiplexRuntime` sends a session whose model starts with `acp:` to the ACP engine, and everything else to the daemon's engine.
   - A route's session ids carry its prefix, so a saved id only ever goes back to the engine that minted it.
   - Moving an agent between engines opens a fresh session. Lobstack's visible history stays.
3. **Speaking ACP.** `acp.ts` is an ACP client built on `@agentclientprotocol/sdk` (Apache-2.0, pinned).
   - One agent process per Lobstack session, in its own process group.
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

| Promise | How it holds |
|---|---|
| **It asks first** | Every `session/request_permission` becomes a `permission` event that the daemon decides with the agent's approval rules, taint and earned autonomy, as for native tools. The engine never answers one itself. |
| **A no stops it** | A deny is sent as the agent's `reject_once`. |
| **"Allow for this session" doesn't silence it** | It's sent to the agent as `allow_once`. The daemon keeps the session rule and answers the next ask itself, so the agent keeps asking. Sending `allow_always` would let the agent stop asking under its own idea of "the same thing". |
| **A timeout or a close is a no** | A permission waits up to an hour (`permissionTimeoutMs`). After that it's refused and the turn ends with the reason, so the card expires too. Closing the session or stopping the engine refuses everything still waiting. |
| **Files go through our guard** | The agent's file reads and writes over ACP are offered only when the session has our guarded `write_file` (a repository is bound), and a write goes through that tool: inside the worktree, no `.git`, symlinks resolved, Undo snapshot first. A write that wasn't on a card, or whose text doesn't contain what the card showed, gets its own card with the real diff. The client terminal capability isn't offered. |
| **Connectors stay ours** | Connector specs are never handed to the agent. Handed over raw, a payments connector would be called under the agent's rules. They reach it only through the tool host, which gates every call. |
| **Undo covers it** | Before every turn the engine calls `StartSessionSpec.beforeChange`, which is the run's Undo snapshot. Whatever the agent changes in the working copy, asked or not, `run.undo` can put back. |
| **No orphans** | Close and stop kill the agent's whole process group (SIGTERM, then SIGKILL), or use `taskkill /T` on Windows. |

**What a host cannot stop.** An outside agent's owner can tell it, in the agent's own settings, not to ask before some actions. A change made that way never reaches Lobstack before it happens. Lobstack still:

- snapshots first, so Undo works;
- records the step, labelled "Ran without asking first: the agent's own settings allowed it."

Say this plainly wherever outside agents are offered.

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
     - `{ kind: 'npx', package: 'name@x.y.z', args }` runs an official adapter, pinned, with the person's npx. Use this only when the agent's own CLI is what `detect` finds.
   - `auth`: how the person signs in, in the agent itself.
   - `mcp: true`: only when its own docs say it takes client MCP servers.
3. `pnpm --filter @harness/runtime test` checks:
   - the source is official;
   - ids and programs are unique;
   - adapters are pinned.

## Testing

- `runtime/src/__fixtures__/fake-acp-agent.mjs` is a real ACP agent process with no model. Its prompt says what to do: `edit:`, `fswrite:`, `rogue:`, `run:`, `read:`, `mcp:`, `cost:`, `hang`. No test depends on a real agent CLI.
- `runtime/src/acp.test.ts` covers the engine: asks, denies, timeout, mapping, kill, resume.
- `runtime/src/acpTools.test.ts` covers our tools over MCP and the bridge's token.
- `runtime/src/acpAgents.test.ts` covers the catalogue and detection.
- `server/src/outsideAgent.integration.test.ts` runs the real orchestrator with a real repository and git. It checks that the agent's asks are our cards, that a no stops it, that Undo restores what it changed (including without asking), and that our tools over MCP are our cards.
