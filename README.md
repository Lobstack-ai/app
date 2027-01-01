<div align="center">

<a href="https://www.lobstack.ai/download">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/banner-light.png">
    <img src="docs/readme/banner-dark.png" alt="LobstackOS. The desktop where agents work and you decide." width="900">
  </picture>
</a>

# LobstackOS

A whole desktop for you and your agents, on the computer you already have.<br>
They do the work and **stop for your yes before they change anything.**

[![Latest release](https://img.shields.io/github/v/release/Lobstack-ai/app?label=release&color=111)](https://github.com/Lobstack-ai/app/releases/latest)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-111)](LICENSE)
[![CI](https://github.com/Lobstack-ai/app/actions/workflows/ci.yml/badge.svg)](https://github.com/Lobstack-ai/app/actions/workflows/ci.yml)
[![Windows · macOS · Linux](https://img.shields.io/badge/Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-111)](https://www.lobstack.ai/download)

[**Download**](https://www.lobstack.ai/download) &nbsp;·&nbsp; [Docs](https://www.lobstack.ai/docs/lobstackos) &nbsp;·&nbsp; [The full guide](docs/GUIDE.md) &nbsp;·&nbsp; [Contribute](CONTRIBUTING.md) &nbsp;·&nbsp; [lobstack.ai](https://www.lobstack.ai)

<br>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/home-light.png">
  <img src="docs/readme/home-dark.png" alt="LobstackOS, a desktop with a dock and app icons. Home is open: what agents finished while you were away, a box to describe a job, and what is waiting for you." width="860">
</picture>

</div>

<br>

> [!IMPORTANT]
> **Reads run. Writes wait.** A step that only reads goes straight through. A step that changes
> something (writes a file, runs a command, sends a message, spends money) stops and shows you
> exactly what will happen. That one rule is what turns an agent you have to watch into one you
> can leave running.

<br>

## Why we built it

Computers were built for a person at the keyboard. You read the email before it went out. You
checked the amount before you paid. Now AI agents are doing that work, with your files, your logins
and your money, and somebody still has to answer for it.

LobstackOS puts your yes back in front of the moments that matter. It opens in a window or full
screen on Windows, macOS and Linux, and your other programs keep working. If you had the Lobstack
app, this is the same app: it arrived as an update, with your agents and conversations in it.

<br>

## What it does

<table>
<tr>
<td width="33%" valign="top">

### It asks first
Every change waits on an approval card with the real diff or the exact command. **Approve**, **Allow in this conversation**, or **Deny** with a reason it has to work around.

</td>
<td width="33%" valign="top">

### Bring any agent
Claude Code, Codex, Gemini CLI, Copilot CLI, Hermes, OpenCode, Cursor and more run *inside* Lobstack, under the same rules as your own agents.

</td>
<td width="33%" valign="top">

### Yours, on your machine
Your workspace, files, keys and memory stay on your computer. Secrets live in an encrypted vault keyed by your OS keychain.

</td>
</tr>
<tr>
<td valign="top">

### Real work, handed over
Documents, slide decks, spreadsheets, designs and small apps open in a canvas beside the chat, every version kept in your **Library**.

</td>
<td valign="top">

### Your tools, one click
72 apps and local tools (Linear, Notion, GitHub, Slack, Stripe, Supabase…), most with a **Sign in with…** button, plus any MCP server.

</td>
<td valign="top">

### It keeps working
Delegate a whole job: it plans first, works in the background, and runs on a schedule or when an event fires.

</td>
</tr>
</table>

<br>

## Bring any agent

Pick an outside agent in an agent's model picker the way you'd pick a model. It runs on **your own
account** with that tool, under Lobstack's rules:

<div align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/models-light.png">
  <img src="docs/readme/models-dark.png" alt="Models and Plans in LobstackOS Settings: Astacor as the default model, then Claude, ChatGPT, Gemini, GitHub Copilot, Grok and models on this computer." width="860">
</picture>
</div>

| Inside Lobstack, an outside agent… | |
| --- | :---: |
| asks before it changes a file or runs a command, on the same approval card | ✅ |
| can be undone: Lobstack's **Undo** restores the files it changed | ✅ |
| leaves every step and every decision in the run's record | ✅ |
| can't be switched to "don't ask" by settings files in the project: you approve those once, and again if they change | ✅ |
| always asks before anything that could move money, whatever the tool is called | ✅ |
| gets your Lobstack tools too: memory, teammates, hand-offs and your connectors | ✅ |

**Claude Code · Codex · Gemini CLI · GitHub Copilot CLI · Hermes Agent · OpenCode · Cursor · goose · and more.**
If one isn't installed, Lobstack offers to set it up from the conversation, and sign-in happens in
your browser or the app's own terminal. Lobstack never sees or stores those passwords.
How it works, and the safety model, are in [docs/outside-agents.md](docs/outside-agents.md).

### Or write one in Astac

[Astac](https://github.com/Lobstack-ai/astac) is our open source language for agents, and version 0.11
comes with LobstackOS. A program can't send, pay or delete until you say yes, and before you install one,
Astac tries to fool it and tells you what a stranger could get it to ask for. Ask any agent to write
you one, or read [the docs](https://www.lobstack.ai/docs/astac).

### Or use a Lobstack agent from another app

It works the other way too. Claude Code, Codex, OpenClaw, Cursor or any MCP app running in your
terminal can work **as one of your Lobstack agents**: with that agent's apps, memory and teammates,
asking you in Lobstack before it changes anything, and with every step in Activity.

1. Open the agent's settings › **Permissions** › **Use from another app**, and press **Make a key**.
2. Pick your app and copy the line it shows. For Claude Code, that's one `claude mcp add …` command.
3. Use your app as usual. Calls that change something wait for your yes in the agent's Approvals.

The key works only on this computer, only while Lobstack is open, and only for that agent. Turn it
off, or make a new one, and it stops at once. How it's kept safe is in
[docs/design/outside-agents.md](docs/design/outside-agents.md).

<br>

## One desktop, for you and them

<div align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/start-light.png">
  <img src="docs/readme/start-dark.png" alt="LobstackOS with Start open: pinned apps such as Files, Browser, Mail, Calendar and Wallet, then agents and recent work." width="860">
</picture>
</div>

Files, Browser, Mail, Calendar, Lobstack Code, Terminal, Wallet, Work, Store and Settings are built in.
Agents can't open your mail or calendar until you let one, and never your browser. The money in Wallet is test
money for now.

<br>

## The approval card

<div align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/approval-light.png">
  <img src="docs/readme/approval-dark.png" alt="Approvals in LobstackOS: a plan with its steps, then a GitHub request with its details. Each has Approve and Not Now." width="860">
</picture>
</div>

Each agent has a preset, plus its own rules on top:

| It asks about | What waits |
| --- | --- |
| **Changes** *(default)* | Anything that writes, runs, sends or spends. Reads go through. |
| Everything | Every call, reads included. |
| Only What Must Ask | Only what always asks: deleting, sending as you, paying someone new, and anything that can't be undone. |

- **Read-only is never guessed from a tool's name.** It comes from the flag the tool itself declares.
- **Approving a command approves that command.** Allowing `git status` is not allowing `git push`.
- **An approval survives a crash.** Kill the process mid-run and the decision is still waiting when it comes back — [`pnpm spike`](#check-it-yourself) proves it.
- **Agents earn trust, slowly.** After enough clean yeses for exactly the same thing, an agent offers to stop asking for that one thing. One mistake and it asks again.
- **Some things always ask.** Moving money, deleting, changing permissions or keys, force-pushing, messaging someone new. No rule or earned permission can loosen those.

The whole model is in [the guide](docs/GUIDE.md#the-approval-model).

<br>

## Get started

### Install the app

| | |
| --- | --- |
| **Windows · macOS · Linux** | [lobstack.ai/download](https://www.lobstack.ai/download) — `.exe`, `.dmg` (Apple Silicon), `.AppImage` and `.deb` |
| **Homebrew** | `brew install --cask lobstack-ai/tap/lobstack` |

Signed on Windows, signed and notarized by Apple on macOS, and it updates itself. Open it
and connect the AI you already have: a Claude, ChatGPT, GitHub Copilot or Grok plan, or your own
key. It's free to download, with no card. [Pricing →](https://www.lobstack.ai/pricing)

### Build it from source

You need **Node 20.11+** (22.14+ to package), **pnpm 10**, and for the desktop shell the **Rust
toolchain** plus your platform's WebView libraries.

```bash
git clone https://github.com/Lobstack-ai/app && cd app
pnpm install

pnpm daemon --engine=mock   # a local engine that behaves like a real one. No key, no charges
pnpm ui                     # in a second terminal, then open http://localhost:5173
```

Then try the approval model in four messages to the **Research** agent:

| Say this | What you see |
| --- | --- |
| `Look up when the next release ships` | Streaming, the run card, the step trace, what it cost |
| `read the release notes` | A read runs without asking |
| `write the summary to notes.md` | The run stops. An approval card appears with the diff |
| `delete the stale records` | Deny it with a reason. The run still finishes |

`pnpm dev` runs on the real engine, and `pnpm tauri dev` opens the desktop app. Every command is in [the guide](docs/GUIDE.md#commands).

<br>

## What's inside

<table>
<tr>
<td align="center" width="25%"><h3>42</h3>ready-made agents</td>
<td align="center" width="25%"><h3>71</h3>skills on 19 shelves</td>
<td align="center" width="25%"><h3>72</h3>apps and tools to connect, plus any MCP server</td>
<td align="center" width="25%"><h3>3</h3>ways to run: Lobstack API, Copilot, your own key</td>
</tr>
</table>

<details>
<summary><b>Everything an agent can do</b></summary>

<br>

- **Start from the job.** A new workspace asks *What do you want help with?* and gives you a ready agent with a first task waiting.
- **Work in your repos.** Read and change files and run commands; **Lobstack Code** shows each change, runs and debugs your program, and commits, pushes and opens pull requests.
- **Web access built in.** Search, read pages and drive the browser already on your machine. Reading never asks; clicking and typing do.
- **Teams.** Name two agents in one message and they take turns, handing each other their results.
- **Automations.** Turn a finished conversation into one that runs at a time, or when something happens: a webhook, a file in a folder, a new row, a page that changes.
- **Memory you can see.** Settings › Privacy and Security › What Agents Remember lists everything your agents remember. After work, an agent suggests what to remember; nothing changes until you press **Keep**.
- **Spend you can trust.** Every run is marked *metered*, *estimated* or *unpriced* — never a fake $0.00. Under every reply: which model answered and why.
- **Approve from your phone.** Pair a phone once and waiting approvals reach it.
- **Your devices.** Settings › Bluetooth and Devices › Devices lists the computers on your account, to rename or log out.
- **Push to talk.** Transcription runs on your machine; audio doesn't leave it.
- **Always on.** Run the same daemon in a container with `docker compose up -d`, and schedules fire with your laptop closed.

</details>

<details>
<summary><b>Connect your apps</b></summary>

<br>

**Sign in with a button:** Linear, Notion, ClickUp, GitLab, Jira and Confluence, monday.com, Todoist,
Zapier, Miro, Canva, Webflow, Supabase, Airtable, Attio, Sentry, Datadog, Cloudflare, AWS, Stripe,
Square, Mercury, Ramp, PayPal, Intercom, Cal.com, Calendly, Apollo.io, Clay, Hunter, Lusha, Exa,
Tavily, Firecrawl, Apify, Perplexity, PostHog, Mixpanel, Ahrefs, Semrush, Typefully, Buffer,
beehiiv, Resend, Customer.io, Contentful, WordPress.com, Fireflies, Greenhouse, Higgsfield,
HeyGen, Alchemy, Coinbase and more.

**Paste a token:** GitHub, Slack, Postgres, MongoDB, Brave Search, 1Password (agents get
references, never a secret), Telegram and Discord bots, and more.

**On this computer:** a folder you choose, Figma desktop, Azure. **Any MCP server** as a custom tool.

Connectors that move money or publish ask a person for every change, on every setting.
The full list, and what's coming next, is in [the guide](docs/GUIDE.md#connectors).

</details>

<br>

## How it's built

```
apps/desktop      Tauri 2 shell: a window and a child process. No product logic.
                      │  ws://127.0.0.1:8787
packages/ui       React + Vite. Speaks only the protocol. Runs in a browser too.
                      │  @harness/core: the protocol
packages/server   The daemon: orchestrator, approval policy, connectors, scheduler, RPC
packages/store    SQLite (better-sqlite3)
packages/runtime  Engines: Lobstack API, Copilot, your own key, outside agents (ACP), mock
packages/core     Domain, protocol, pricing, prompt composition
packages/browser  Every agent's web tools: search, fetch, and the machine's Edge or Chrome
```

Two decisions everything else follows from. **The daemon doesn't know a window exists:** it's a
headless process behind a WebSocket, so the same code runs on your desktop and in a container.
**No vendor type crosses the engine interface:** six methods, and adding an engine is a file and a
case statement. More in [the guide](docs/GUIDE.md#how-it-is-put-together) and the
[threat model](docs/THREAT-MODEL.md).

<br>

## Your data

Everything lives in one folder on your disk. Delete it and nothing else is touched.

- **Secrets never enter the database.** They live in a vault encrypted with AES-256-GCM, and its key lives in your OS credential store (Keychain, Credential Manager, Secret Service).
- **Output is redacted on write,** including error strings and what an agent writes to its own memory.
- **No analytics, no automatic crash reports.** Prompts go to the AI account you chose, connector traffic to that service, and the app checks lobstack.ai for updates and models.dev for model names and prices. Nothing else leaves without your yes.

<br>

## Honest limits

- **Prompt injection is real and unsolved.** The approval gate reduces it; it doesn't eliminate it. [The threat model](docs/THREAT-MODEL.md#prompt-injection-what-is-in-place) says what each defence catches and misses.
- **Schedules need the app running,** unless you run the daemon as a container. Missed times are shown when you reopen it.
- **No Intel Mac build.** Apple Silicon only.
- **Windows SmartScreen may ask once** while the signing certificate builds reputation.

The full list is in [the guide](docs/GUIDE.md#where-it-is-unfinished).

<br>

## Check it yourself

```bash
pnpm verify   # walks every phase and checks the behaviour holds, not just that the code exists
pnpm spike    # starts a run, SIGKILLs itself mid-approval, and a fresh process finishes it
```

<br>

## Contributing

Lobstack is built in the open and pull requests are welcome.

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) — how the codebase is laid out and what a good PR looks like.
2. Sign off your commits for the [Developer Certificate of Origin](CONTRIBUTING.md#sign-off-dco): `git commit -s`.
3. Found a security issue? Please report it privately — see [SECURITY.md](SECURITY.md).

Everyone is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

<br>

## License

Lobstack is open source under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The GitHub Copilot CLI isn't covered: it's
GitHub's, isn't bundled in the installers, and is used only if you install it yourself.

**The name and logo aren't licensed.** "Lobstack" and its logos are trademarks; a fork ships
under its own name and icons. [TRADEMARKS.md](TRADEMARKS.md) says what's fine.

<br>

<div align="center">

**If Lobstack is useful to you, a star helps other people find it.**

[lobstack.ai](https://www.lobstack.ai) · [Download](https://www.lobstack.ai/download) · [Docs](https://www.lobstack.ai/docs) · [Changelog](https://www.lobstack.ai/docs/changelog) · [Security](SECURITY.md)

</div>
