# Run any agent: Runtime and Model

Brandon, 2026-12-09: "the best and easiest UI/UX update that allows user to run any agent. Lobstack, Copilot, Claude, Codex, etc … agents aren't listed in models, since they aren't really models." And, after seeing Hermes: "just list it as Runtime … Just name and logo … making Lobstack the top and highlighted."

## The model in three lines

- **Runtime** is what runs your agent: Lobstack, GitHub Copilot, your own API key, or another agent program (Claude Code, Codex, Gemini, Hermes, OpenCode, Cursor and the rest).
- **Model** is which brain inside that runtime. Only Lobstack, Copilot and your own key offer a list to pick from.
- An agent program keeps its own model setting, so its agent's Brain tab says "Uses Claude Code's own model setting" in place of a picker.

## Where you choose

| | What | Where it's stored |
|---|---|---|
| Workspace runtime | Lobstack, GitHub Copilot or your own key. Every agent without one of its own uses it. | The daemon's `provider.json`, as before (`provider.set`). |
| An agent's runtime | "Workspace default (Lobstack)" or an agent program. | `Bot.runtime` (migration 60): null, or `acp:<id>`. |

Two things are deliberately not offered:

- **An agent program as the workspace runtime.** Titles, routing a message and memory upkeep still need a model from an account runtime, and the sign-in gate is about that account. An agent program is picked per agent.
- **One agent on Copilot while the rest are on Lobstack.** The daemon runs one account runtime at a time (`RuntimeHost`). Running two at once is its own piece of work, so the Brain tab's list is the workspace default plus the agent programs.

## Settings › AI & Usage › Runtime

It replaces the old "AI account" list. It's laid out like Hermes's "Connect an account": the same Settings menu, with only this content changed.

- **Header:** "Runtime" on the left and a "Have an API key instead?" link on the right, which opens the own-key row. One line under it: "What runs your agents. Any agent can use a different one in its Brain tab."
- **Lobstack first.** A tinted row with a small monochrome "Recommended" tag. It's never blue, and never gold, because gold is for approve.
- **Other runtimes ⌄** folds the rest into a plain list: GitHub Copilot, Your own API key, then the agent programs in the catalogue's order. The fold opens by itself when the runtime in use isn't Lobstack.
- **Each row** has a mark, a name and one short line ("Uses your Claude subscription", "Uses your ChatGPT plan"). It shows a status pill only when that matters: Signed in, Needs sign-in (amber), Not installed, Not set up, or Error (red, with the one-line reason in the row's detail). The runtime in use has a "Default" check.
- **Opening a row** shows its own step, reusing what exists:
  - **An account:** `ProviderPanel` for that one account, with no choice of three above it. The button says "Use as default", or "Save" for the one in use. What the account said is folded under Details.
  - **An agent program:** what happens next, in plain words. Either it installs the first time an agent uses it (about N MB), after you say yes on the card, or there's a "Get it" link to its own site. It asks you to sign in in the conversation, and it asks before it changes anything. Then "Runs Ada, Iris" and **Use for an agent…**, which sets that agent's runtime. Nothing installs from Settings: installing and signing in still happen only behind their cards in the conversation.
- **Copy rules:** no "CLI", "ACP", "engine" or "outside agent" anywhere a person reads (tested). Paths, hosts and what an account said sit behind Details.
- **Marks** are single-colour Simple Icons (CC0; Copilot's is Primer, MIT), drawn in the text colour, unmodified: Claude, OpenAI, GitHub Copilot, Google Gemini, Cursor, Mistral, JetBrains. Anything else gets an initials tile, and Lobstack uses its own L. Licences are in THIRD_PARTY_NOTICES.md.

## Agent details › Brain

- A **Runtime** section comes first, with one picker: "Workspace default (Lobstack)", then each agent program with its mark, its line and a status when there is one.
- **Model** lists only models for that runtime. For an agent program it shows one line instead, and Model limits is hidden, because there are no models to limit.
- Agent programs are gone from every model list: Main, Fast, Thorough, "A specific model", the routing limits and the model price table. The message box's thinking dial is hidden for an agent on an agent program, because it would do nothing there.

## Who bills it

| Runtime | Line |
|---|---|
| Lobstack | Billed by Lobstack (metered, free credit to start) |
| GitHub Copilot | Uses your GitHub Copilot plan |
| Your own key | Billed by the key's provider |
| An agent program | Uses your <vendor> account, or "Uses your own account with it". Never $0 or free (`runtimeBilling`, `OWN_ACCOUNT_COST`). |

## Migration and compatibility

- **Migration 60** adds `bot.runtime`. A bot whose model policy holds `acp:<id>` gets `runtime = acp:<id>`, and those slots go back to the default models. The agent runs on exactly what it ran on before: `engineModel(bot)` hands the engine the same `acp:<id>`.
  - One edge: a bot whose Fast slot was itself an agent program now runs side jobs (titles, routing a message) on the default light model.
- **Read anywhere, the old way still works.** The store normalises every bot it reads, writes and creates (`normalizeBotRuntime`), so a row from sync or an older daemon reads as today's runtime. A patch that sets a model policy without a runtime is read the old way: its `primary` says the runtime too, as picking a model did before. A patch that says the runtime wins.
- **The sync and pack wires keep the old spelling.** The runtime travels in `modelPolicy.primary` (`legacyModelPolicy`), so an older Lobstack on another computer keeps running the agent where it ran. The sync body's shape is unchanged.
- **Protocol 15.** A window that read `modelPolicy.primary` for the runtime would show such an agent on Lobstack, so the window and the daemon must match.

## Safety: unchanged

Agent programs still ask on the same approval cards, and money always asks. Project settings can't switch asking off, because the settings gate (`acp.ts`) is untouched. Installing still needs a yes on its card. Settings only picks which runtime an agent uses.

## Status data

The agent catalogue (`models.list`) now carries the following on each agent program. Reasons are one plain line, and nothing raw goes to the window:

- `notInstalled`
- `installSizeMb` (Lobstack installs it)
- `installUrl` (you get it yourself)
- `agentProblem`: `sign_in` or `error` from its last start, cleared once it next answers cleanly. Kept per engine in memory (`AgentHealth`).

## OpenClaw: not added

OpenClaw (MIT, `openclaw` on npm) has an `openclaw acp` mode, but it's a bridge to OpenClaw's own Gateway daemon, not an agent we can drive under our rules:

- It rejects per-session MCP servers, so Lobstack's tools (memory, hand off, payments that ask first) can't reach it.
- It relays only the Gateway's command approvals as `session/request_permission`. Its other tools run inside the Gateway without our card.
- It works in the Gateway's own workspace, not the run's working copy, so Undo snapshots and the settings gate don't cover it.
- It needs a Gateway token of its own.

What would be needed: client MCP servers accepted in bridge mode, every tool call relayed as a permission request, and the session's `cwd` honoured. Until then nothing is shown for it. Sources: [docs.openclaw.ai/cli/acp](https://docs.openclaw.ai/cli/acp), [docs.openclaw.ai/tools/acp-agents](https://docs.openclaw.ai/tools/acp-agents/), and the npm registry (`openclaw`, MIT).

goose stays left out too, for the existing reason: its program name is common enough to belong to something else (`LEFT_OUT_AMBIGUOUS` in `acpAgents.ts`).

## Boot screen

- **While waiting:** Lob (the transparent "working" picture) breathes on `--loop-breathe`, and stays still under reduced motion. One mono-caps line moves through the real stages: Starting, Connecting (still dialling after 1.5 s), then Opening your workspace (the service answered).
- **After 4 s:** the address it's dialling is one press away, under "Taking longer than usual".
- **At 15 s** (it was 12 s): Lob at rest, "Didn't start", a plain sentence, then Try again, Open logs (the shell's last output and log folder, in the desktop app) and Send report.
- **No flash on a cold start:** `index.html` paints the system canvas colour before any stylesheet loads.
- **Cost:** one 4 to 9 KB picture and one timer. On the dev server, first paint was 1.00–1.07 s both before and after (median of 5, three runs), which is within noise.

## Setting a runtime up from its row (after 0.11.30)

Brandon, on 0.11.30 for Windows: "none of the runtimes actually work", and "doesn't actually let me set up any of the other agents/runtimes". What was wrong, and what each row does now:

- **A row had nothing to press.** Install and sign-in only happened inside a conversation, after a message to an agent already set to that runtime. Now each agent program's row has its own steps (`runtimes.setup`): **Install…** (Lobstack's pinned copy, after a confirm with the same words as the in-chat card; the gold Install is the yes), **Sign in** (its own browser sign-in, or its terminal sign-in in the terminal panel), **Check again**, and for one Lobstack can't install, **Get <name>** with Check again. **Use for an agent…** stays.
- **Programs installed after the app started weren't found.** A desktop app's PATH is the one the desktop started with: on Windows, a winget, npm, scoop, Hermes or Claude Code install afterwards isn't on it; on a Mac, Homebrew and npm's folders never are. Programs are now also looked for in each installer's own folder (runtime `knownBinDirs`), and started with that PATH.
- **Codex never signed in.** codex-acp lists `api-key` first; Lobstack took the first non-terminal method, so its sign-in asked for an OPENAI_API_KEY. It now picks the sign-in the agent runs itself (ChatGPT) and never one that needs a key or a gateway from us.
- **Claude Code on Windows** runs commands in Git Bash and finds it through `git` on PATH. Its own `CLAUDE_CODE_GIT_BASH_PATH` now reaches it, and is set to Git for Windows' bash.exe when the person hasn't set it.
- **One GitHub Copilot.** "GitHub Copilot" (the account, with models) and "Copilot agent" (GitHub's program, for one agent) are one row: the account's own setup ("Use as default"), then "GitHub Copilot on this computer" with Install, Sign in and Use for an agent. Nothing stored changed: an agent on either keeps running as before (`runtime: acp:copilot`, or the workspace's Copilot), so there is no migration. The account runtime also finds the Copilot that Settings installed.

## Hermes settings content Lobstack lacks

This compares content only: Lobstack's Settings menu stays as it is (Brandon, 2026-12-09). It's judged from Hermes's desktop docs (hermes-agent.nousresearch.com/docs/user-guide/desktop). Each row says where the content would live in Lobstack's menu.

| Hermes | What it holds | Lobstack home | Have? |
|---|---|---|---|
| Providers › Accounts | Browser sign-in per provider, remove an account | AI & Usage › Runtime | have (this PR) |
| Providers › API keys | A key per provider | AI & Usage › Runtime › Your own API key | have |
| Providers › Custom endpoints | Base URL, API mode (Chat Completions / Responses / Anthropic Messages), Test | Your own API key | partial: base URL and Test, no API-mode choice |
| Providers › Local models | Installs and manages a llama.cpp runtime | AI & Usage › Runtime | missing (docs/claude/2026-10-16-local-models-plan.md) |
| Model › Main model | Per-agent default model | Agent › Brain › Model | have |
| Model › Defaults | Reasoning effort, speed | Brain › Thinking by default | have |
| Model › Subagents | Model, turn limit, concurrency, timeout for sub-agents | Brain | missing |
| Model › Auxiliary models | A model per side job (titles, compression) | Brain › Fast | partial: one light model for all side jobs |
| Chat | Show or hide reasoning blocks | General | missing: no switch |
| Appearance | Theme, chat and terminal fonts, collapse thinking, minimise to tray, reopen last chat | General › Appearance | partial: theme only |
| Workspace | Repository discovery roots and excludes | General, or the Repositories panel | missing |
| Safety | Approval behaviour | Permissions | have (per agent, plus earned autonomy) |
| Memory & Context | What the agent remembers, compression | Memory | have |
| Voice | Speech in and out | General | partial: hold-to-speak in the message box, no settings |
| Tools & Keys | Tools on and off, credentials | Permissions (tools off), Vault (keys) | have |
| MCP | MCP servers | Apps & Skills (not in Settings) | have |
| Gateway / Machines | Local, remote or cloud connection, saved connections, per-agent override | Devices | partial: devices and relay, no remote-daemon picker |
| Advanced | Setup guide again, quick-entry hotkey, keep computer awake, web access | General / Computer | partial: no quick entry or keep awake |
| Archived chats | Restore archived conversations | General | missing: no list of archived conversations |
| About | Background updates, update now, uninstall | Updates | partial: no uninstall |
