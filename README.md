<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/lobstack-mark-light.png">
    <img src="docs/readme/lobstack-mark.png" alt="Lobstack" width="44">
  </picture>
</p>

# Lobstack app

The Lobstack app is a desktop app for Windows, macOS and Linux where AI agents
do real work and ask before they change anything.

**The human layer for superintelligence.** Does the work. Asks first.

[Download](https://www.lobstack.ai/download) · [Docs](https://www.lobstack.ai/docs/app) · [lobstack.ai](https://www.lobstack.ai)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/home-light.png">
    <img src="docs/readme/home-dark.png" alt="The Lobstack app's Home: what needs you, with Review on each waiting approval, what is working now, recent documents and what is coming up." width="800">
  </picture>
</p>

You message an agent like a colleague. It does the job in your repos and tools,
and it stops for your approval before it changes anything.

The rule the whole product is built on:

> **A step that only reads runs straight through. A step that changes something
> stops and waits for you.**

Reads run. Writes wait. That is what makes an agent something you can leave
running instead of something you have to watch.

It runs on your machine, against your files and your credentials. The model
calls go to the AI account you pick: the Lobstack API when you Log In with
Lobstack, or GitHub Copilot, or your own key.

---

## Status: public beta, code-signed

Read this before anything else.

- **There are installers.** Windows `.exe`, macOS `.dmg` and Linux
  `.AppImage`/`.deb`, built on their own runners and attached to every tagged
  release. Get them from
  [lobstack.ai/download](https://www.lobstack.ai/download), which streams the
  file for whichever platform you are on. The download is free.
- **It updates itself.** Windows, Linux and Apple Silicon Macs check
  `lobstack.ai` on launch and install in place; there is no reinstall. Intel
  Macs are told there is no update, because there is no Intel build — which is
  the honest answer rather than a download that will not launch.
- **It is code-signed.** Since v0.11.10 the Windows installer and app are
  signed through Azure Artifact Signing (publisher: Brandon Crenshaw, verified
  by Microsoft), and the Mac app and disk image are signed with an Apple
  Developer ID and notarized, so Gatekeeper does not stop the
  first launch on a Mac. On Windows, SmartScreen also weighs reputation, which a
  new certificate builds over weeks of installs, so it may still ask once (More
  info shows the publisher; then Run anyway). Linux packages are not signed;
  nothing on Linux asks. How
  signing is set up is in
  [docs/RELEASING.md](docs/RELEASING.md#code-signing).
- **Your workspace stays on your computer.** Your Lobstack account pays for
  model calls; it does not hold your agents or threads. Sharing is opt-in:
  **Share this workspace…** puts agents, skills, the knowledge page and schedules
  on lobstack.ai for your team, and keys, conversations and memory stay on each
  person's computer.

What changed in each version is in [`release-notes/`](release-notes/), and on [lobstack.ai/docs/changelog](https://www.lobstack.ai/docs/changelog).

---

## What is in it

- **Start from the job.** A new workspace opens on **What do you want help
  with?**: a handful of plain jobs (follow up after sales calls, sort the
  support inbox, reconcile payouts) plus Start blank and all 42 ready-made
  agents. Pick one and the agent introduces itself in its conversation, with a
  first task already in the message box. Nothing is sent until you press Send.
- **Simple by default.** New workspaces start in a simpler layout: tool calls
  in plain words ("Read a file", "Sent an email with Gmail"), connectors
  under **Apps**, and less chrome. **Show advanced** (Settings › General, or
  the foot of Home) brings everything back. Existing workspaces keep what they
  had.
- **Agents that work in your repos and tools.** An agent can read and change files
  in a repository and run commands. By default, each change and each command
  waits for your yes.
- **Approval rules per agent.** Each agent has its own rules ("Post on Slack to
  #finance: Allow", "Change files outside reports/: Don't allow"), and each
  connector opens out into its tools, each set to Allow, Ask or Off.
  **Settings › Permissions** shows every agent against every connector.
- **Model routing you can see and set.** Under every reply: which model
  answered and why, with a link to its receipt. Each agent picks a preset
  (Cheapest that can do it, Best quality, or A specific model), inside limits
  you set for the workspace.
- **Agents that take turns.** Name two agents in one message and the first does
  its part, then hands its result to the next.
- **Agents that learn, with your say.** After work, an agent suggests what to
  remember next time and which skill edits would help, tested against its past
  jobs. Nothing changes until you press Keep. After enough clean yeses for the
  exact same thing, it offers to stop asking for that one thing.
- **Home.** What needs you, what is running now, and what happened while you
  were away.
- **Performance.** Per agent and under Activity: cost per finished run, how its
  requests were answered, and what stopped it, week by week. Worked out on your
  computer.
- **Files, in a canvas.** Agents hand work over as documents (Word, PDF or a web
  page), slide decks, spreadsheets, designs, diagrams and small apps. They open
  in tabs beside the conversation, with every version kept, and **Library**
  keeps every file any agent has made.
- **Delegate a whole job.** The agent writes a plan, nothing runs until you
  approve it, and a review card shows what it did and what it cost.
- **Changes and pull requests.** When an agent has changed a repository, a
  **Changes** chip shows the diff with **Commit**, **Push** and **Open pull
  request**.
- **Teams.** Put several agents in one team and talk to them together. Name
  two in one message and they take turns.
- **Schedules and Events.** Under **Automations**: a finished thread becomes
  a schedule, with steps if you want them. An event starts one from a webhook,
  a folder, a table or a page that changes. Both run while the app is running.
- **Memory.** **Settings › Memory** lists everything your agents remember, and
  what is about you stays on this computer.
- **Approve from your phone.** Pair a phone once and waiting approvals reach
  it.
- **Web access built in.** Every agent can search, read pages and use a browser.
  See [Web access](#web-access).
- **Apps (connectors).** 72 services and local tools, most with a **Sign
  in with…** button, plus any MCP server as a **Custom tool**. They live in the
  **Apps & Skills** window. See [Connectors](#connectors).
- **A skills library.** Skills → **Library** has 71 procedures on nineteen shelves
  that you can add to a workspace and give to an agent — weekly status reports,
  meeting notes to actions, research briefs, bug reproduction, security
  reviews, SEO audits, first-touch outreach, revenue snapshots, invoice
  follow-ups, x402 payments and more. A new workspace starts with six of them.
- **Getting around.** A menu bar (File, Edit, View, Go, Window, Help) and a bar
  across the top of every view that shows where you are and holds that view's
  buttons. The sidebar folds to icons with ⌘B (Ctrl+B on Windows and Linux).
  ⌘1 Home, ⌘2 Approvals, ⌘3 Library, ⌘[ and ⌘] for back and forward, ⌘. to
  close a panel, and ⌘K for recent places and quick actions. Ctrl+` opens a
  terminal.

---

## Why you can leave it running

**The approval is the product, not a setting.** You should not have to choose
between watching every step and trusting the whole run. Lobstack splits the
difference at the only place it can be split honestly: whether the call
changes anything. Reading a file, searching a repo, querying a database
read-only — those never interrupt you. Writing, executing, spending, posting —
those stop and show you what will happen: the exact command, or the diff of
the file.

**Read-only is never guessed from a tool's name.** It comes from the flag the
tool itself declares. For connectors that means the MCP server's own
`readOnlyHint`, not a regex over the word "get". Guessing here would be a
security hole wearing a convenience hat.

**Approving a command approves that command.** Allowing `git status` is not
allowing `git push`.

**"Allow in this conversation" ends with the conversation.** The rule is held
in the daemon's memory and is never sent to the model, because a session
resumes across restarts and would then stop offering the call at all. And the
unattended check runs *before* the remembered-rule check: a click you made at
2pm with a window open is not standing authority to act unreviewed at 6am. Only
an offer you keep, or a rule you write, lets an agent stop asking for good.

**An approval outlives the process that asked for it.** Kill the daemon mid-run
and the pending decision is still there when it comes back. There is a hostile
test for exactly this — see `pnpm spike`.

---

## Install

**If you just want to run it**, take an installer from
[lobstack.ai/download](https://www.lobstack.ai/download) — Windows `.exe`, macOS
`.dmg`, Linux `.AppImage` or `.deb`. It updates itself after that.

The rest of this section is for building from source.

You need **Node 20.11+** (22.14+ to package the desktop app), **pnpm 10**, and — for the desktop app only — the
**Rust toolchain** plus your platform's WebView dependencies (on Ubuntu:
`libwebkit2gtk-4.1-dev`, `libappindicator3-dev`, `librsvg2-dev`, `patchelf`).

```bash
git clone https://github.com/Lobstack-ai/app
cd app
pnpm install
```

### Look around first, with no credentials

```bash
pnpm dev
```

Daemon on `:8787`, UI on `:5173`. This starts on the **real** engine, so a
machine with no credential lands on **Log In with Lobstack** — which is the
truth.

`pnpm dev` and `pnpm daemon` run the daemon in **development mode** (`--dev`, or
`HARNESS_DEV=1`): a page on the Vite origins (`:5173`, `:4173`) connects on
loopback without the token, because a page served by Vite has no way to read
one. Nothing packaged runs that way. Outside development mode every connection
needs the token, loopback included — open a daemon-served client with the
`?token=` URL it prints.

To see the whole product working without a credential and without charges:

```bash
pnpm daemon --engine=mock    # in one terminal
pnpm ui                      # in another
```

The mock is a local engine that behaves like a real one, including suspending on
approvals. It is opt-in on purpose: a product whose default is a simulator is
lying by omission.

### Run the desktop app

```bash
pnpm tauri dev                                      # run it
pnpm --filter @harness/desktop exec tauri build     # build installers
```

---

## First run

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/start-light.png">
    <img src="docs/readme/start-dark.png" alt="What do you want help with? Plain jobs such as following up after sales calls, sorting the support inbox and reconciling payouts, each making a ready agent." width="800">
  </picture>
</p>

A new workspace opens on a short welcome (three cards: meet your agents, give
each one a job, they ask before they act; Skip works) and then **What do you
want help with?** Pick a job and you meet a ready agent: what to call it, the
one app it works best with (connect it or skip), what it always asks first, its
schedule if the job repeats, and a first task that works with nothing
connected. It waits in the message box until you press Send.

To see the approval model in four messages, send these to **Research** (one of
the ready-made agents):

| Say this to **Research** | What it shows you |
| --- | --- |
| `Look up when the next release ships` | Streaming, the run card, the step trace, what the turn cost |
| `read the release notes` | A read-only call runs without asking |
| `write the summary to notes.md` | The run suspends. An approval card appears with a diff, the agent's ring starts to breathe, and the rail counts it. Approve it and the run continues. |
| `delete the stale records` | Deny it with a reason. The run still finishes — a denial is an instruction, not a crash. |

Then save that thread as a schedule, and open **Spend**.

**New agent** in the rail offers the same 42 ready-made agents, each with the
connectors it needs, its skills and its schedule, or a blank one you describe
yourself. Either way you get the same editable fields, and an agent's
**Training** panel keeps its instructions, its skills and the notes it has
written about working with you in one place afterwards.

---

## The approval model

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/approval-light.png">
    <img src="docs/readme/approval-dark.png" alt="An approval card: the agent wants to change a file, the diff is shown, and nothing is written until you press Approve or Deny." width="800">
  </picture>
</p>

Each agent has a preset, one of three:

| In the app | Policy | What waits |
| --- | --- | --- |
| Ask about everything | `ask_always` | Every call, reads included. |
| Ask before it changes anything | `ask_on_write` | Reads run. Anything that writes, executes or spends waits. **Default.** |
| Never ask | `auto` | Nothing waits. For a narrow, well-scoped agent on a schedule. |

An approval card says what the agent is asking to do, in its own words, and
shows exactly what will happen:

- **A command** is shown as it will run, under the agent's reason for it ("Push
  the branch so you can open the pull request").
- **A file change** is shown as a diff — added lines on a faint tint, removed lines grey and struck through.
  Nothing is written until you approve. If the file changes on disk after you
  saw the card, nothing is written and the agent is told to look again. Windows
  line endings are kept, so the diff shows only the lines that really changed.
- **A document** reads **Post "Competitor brief" as a document** and shows you
  the page.
- **Anything else** shows the tool and the arguments as they will actually be
  sent.

You can **Approve** once, **Allow in this conversation** for calls of that
shape, or **Deny** with feedback the agent has to work around. In simple mode a
card shows the call as plain fields (To, Subject and the whole message for
anything that sends words), with **Show details** for the raw arguments.

### Rules, tool switches and earned permissions

On top of the preset, each agent has its own **rules**, read top to bottom: the
first rule that fits decides, and anything else falls to the preset. Each
connector on an agent opens out into its tools, each set to **Allow**, **Ask**
or **Off**; an Off tool is taken out of the agent's toolset and refused if it is
asked for anyway. Rules apply to reads too.

When an agent has asked for exactly the same thing many times and you said yes
every time with no changes, it offers to stop asking for that one thing (Keep,
Keep for 7 days, or Reject). One mistake on it and it asks again. Everything it
may do without asking is listed in its profile with **Revoke**.

Some things always ask. An earned permission never covers moving money,
deleting anything, changing settings, permissions, keys or connectors,
controlling your computer, pushing to your main branch or force pushing, or
messaging someone new. A rule can never loosen moving money, publishing, using
your computer, setup, memory or events: it can make a payment ask or refuse
it, never approve it.

Scheduled runs never make changes on their own: they read and report what they
found, and changes wait for you. A scheduled run cannot publish or run a
command nobody approved.

---

## Three ways to run your agents

Settings › **AI Account** picks which service answers your agents. In code each
one is an *engine*: one interface with six methods, three real implementations,
and no vendor type crossing the seam. They are the **Lobstack API**, **GitHub
Copilot**, and **your own key** (OpenAI or Anthropic, called directly; `byok` in
flags and code).

### The Lobstack API — the default

A new install opens on one button: **Log In with Lobstack.** Your browser opens
on lobstack.ai, you Log In or sign up, check that the code on the page matches
the one in the app, and press Connect. The Lobstack window comes back to the
front and says which account it is connected to. The app collects a key made
for this computer, keeps it in its encrypted vault, and runs your agents on the
Lobstack API (the endpoint is still `…/api/gateway/v1`) — there is nothing to
install and no key to paste.

**Credit.** The first time your account logs in from the app, it gets $5 of
credit for 30 days, charged at provider price. No card. When it is used or
expires, the Free plan keeps going free with your own provider key or GitHub
Copilot (neither goes through Lobstack), or you pick a plan — see
[lobstack.ai/pricing](https://www.lobstack.ai/pricing). A paid plan's included
usage is at provider price; past it, and for credit you buy, models are at
provider price + 15%. (There is a daily limit on how many credits are given
out; past it, Log In still works, without the credit.)

**Once logged in**, Settings › AI Account shows which Lobstack account the app
is using and the end of its key, with **Switch account** and **Log Out**.
Logging out removes the key from this computer; it stays listed in the Console
under API Keys until you revoke it there. While a Log In is waiting in the
browser, every place that offers it shows the same code, and pressing again
does not make another key. If the browser does not open, the link is shown
with a Copy button.

A key made by hand in the Console still works — **Use an API key instead** —
and so does the environment, for a container or a script:

```bash
LOBSTACK_API_KEY=lsk_live_… pnpm daemon --engine=lobstack
```

Every turn is an ordinary API call, so it is billed to your Lobstack account,
metered, and visible in the Console the moment it happens. Calls carry
`x-lobstack-client: lobstack-app/<version>` (`lob-bot/<version>` before 0.8.0),
so the Console can tell the app's usage from your own code's.

What it buys you that Copilot cannot: **a per-call receipt.** The API
returns what the request actually cost alongside the answer, so the number in
the Spend view is the seller's own figure rather than a local guess against a
rate card that drifts. When the router served something cheaper than what was
asked for, the receipt also says what the comparison was measured against — and
the app renders those two cases differently on purpose:

- You named a model and got a cheaper one. Like for like. That is **"saved"**.
- You sent `auto`, which names no model, and the API measured against the
  priciest model your plan allows. That is a real comparison and not one you
  asked for, so it reads **"vs ceiling"**, with the baseline model named beside
  it.

A receipt that does not say which it is resolves to the second, because a
missing reason quietly resolving to the flattering case is precisely the bug.

A turn the API could not price is reported as **unpriced**, never as $0.00.
Zero is a number a UI renders as free, and writing off a real charge is the most
expensive way to be wrong here.

### GitHub Copilot

```bash
pnpm daemon --engine=copilot
```

Runs on **your** Copilot subscription. Every prompt counts against your GitHub
allowance; you are not paying us for inference and there is no inference margin
in this path. Sign in once with the Copilot CLI (`npm install -g @github/copilot`,
then `copilot`); the app reads the credential that stores and never sees your
token.

> The Copilot SDK is MIT, which covers the code and not the service. GitHub's
> terms for building a product on other people's Copilot subscriptions are a
> real open question, and it is why the engine sits behind an interface.

### Your own key

An OpenAI or Anthropic key, called directly, with an optional base URL. Add it
under Settings › AI Account; `--engine=byok` picks it from the command line. You
pay that provider, and no Lobstack account is needed.

### Installs from before 0.7 stay where they were

Copilot was the default until 0.7. An install that never chose an engine has
been running on that default without a settings file, so on its first start
after the upgrade the daemon writes `engine: copilot` into `provider.json`
rather than moving it — nobody is signed out of a working setup by an update.
Switching to the Lobstack API is one press of **Log In with Lobstack** in
Settings › AI Account.

### Choosing one

**Settings › AI Account.** Log In with Lobstack, or pick another option, paste its
key and press Test. The key field is write-only: once saved you see four
characters of it and never the rest, because a field that renders a secret back
is a secret on a screenshot. The same panel sits under "Other ways to run your
agents" on the Log In screen, so the first run and the tenth change it the same
way.

A flag still wins, for a container or a scripted start:

| | Flag | Environment |
| --- | --- | --- |
| Engine | `--engine=copilot\|lobstack\|byok\|mock` | `HARNESS_ENGINE` |
| Lobstack API key | `--lobstack-key=…` | `LOBSTACK_API_KEY` |
| Lobstack API URL | `--lobstack-url=…` | `LOBSTACK_BASE_URL` |

When a flag or environment variable names the engine, the picker says so and
goes inert rather than pretending to offer a choice the daemon will ignore.

---

## Connectors

In the app these are **Apps**, opened from the rail's **Apps & Skills** row. A
new workspace can think and write text. It cannot read a file, run a command or
open a page until you connect something.

74 kinds can be added. 72 name a service or a thing on this computer, and two
name none: a **Custom tool (web address)**, which is any MCP server over HTTP,
and a **Custom tool (command on this computer)**, which is any MCP server you
launch as a command. (Counted from `offeredCatalog()` in
`packages/server/src/connectors/catalog.ts`, as exported by
`pnpm export-catalogs`.)

- **Sign in with a button** — the vendor's own hosted MCP server, reached with
  standard MCP sign-in (OAuth 2.1, dynamic client registration, PKCE; nothing
  to paste). 53 of them, among them **Linear**, **Notion**, **ClickUp**,
  **GitLab**, **Jira and Confluence**, **monday.com**, **Todoist**, **Zapier**
  (Gmail, Calendar, Drive and the rest, for now), **Miro**, **Canva**, **Webflow**,
  **Supabase**, **Airtable**, **Attio**, **Sentry**, **Datadog**,
  **Cloudflare**, **AWS**, **Stripe**, **Square**, **Mercury**, **Ramp**,
  **PayPal**, **Intercom**, **Cal.com**, **Calendly**, **Apollo.io**, **Clay**,
  **Hunter**, **Lusha**, **Exa**, **Tavily**, **Firecrawl**, **Apify**,
  **Perplexity**, **PostHog**, **Mixpanel**, **Ahrefs**, **Semrush**,
  **Typefully**, **Buffer**, **beehiiv**, **Resend**, **Customer.io**,
  **Contentful**, **WordPress.com**, **Fireflies**, **Greenhouse**,
  **Higgsfield**, **HeyGen**, **ClimbX**, **Alchemy** and **Coinbase**
  (read-only).
- **Paste a token** — **GitHub**, **Slack**, **Postgres**, **MongoDB**,
  **Brave Search**, **Adyen**, **Coinbase Developer Platform**, **Moralis**,
  **Helius**, **1Password** (agents get names and `op://` references, never a
  secret value), and a **Telegram** or **Discord** bot of your own. If you
  already use the GitHub CLI, **Use my GitHub CLI login** reuses it.
- **On this computer** — **Files** (one folder you choose), **Figma (desktop
  app)** and **Azure** (with your `az` login).
- **Watch a wallet** — **MetaMask**, **Coinbase Wallet** and **Phantom**
  addresses, read-only. No recovery phrase is ever asked for.
- **Open, nothing to sign in to** — **x402 Bazaar**, for finding pay-per-call
  APIs that accept x402. An agent can search and check endpoints there but
  cannot pay for one through it.

Connectors that move money (such as Stripe, PayPal and Coinbase) or publish
(such as Webflow, WordPress.com, Typefully, Buffer and beehiiv) ask a person
for every change, even on **Never ask**, and a scheduled run refuses them.

Web search, page reading and a browser are not on the list because they are not
connectors any more: every agent has them. See [Web access](#web-access).

25 more are listed as coming and cannot be added yet, each saying what it waits
on: Gmail, Google Calendar, Google Drive, Figma's hosted server, Vercel,
Dropbox, Zoom, X, Meta Ads, Facebook Pages, Instagram, WhatsApp Business, eBay,
Shopify, Scrap.io, ZoomInfo, HubSpot, Robinhood, Gong, Salesloft, QuickBooks,
Salesforce, Zendesk, Asana and pen.dev. Which vendors accept a sign-in from an app
like this one was checked live, not read off a page: `docs/connector-probe.md`
has the results and `scripts/probe-mcp-servers.mjs` re-runs them.

The sign-in comes back to `http://127.0.0.1:<port>/oauth/mcp/callback` on the
daemon. Calendly accepts only an https address, so its sign-in comes back
through `https://www.lobstack.ai/oauth/mcp/callback`, a page that passes the
answer on to that same loopback address and keeps nothing; the app still checks
the sign-in's state and redeems the code with its own PKCE verifier. The tokens live in the vault beside the connector's other secrets, are
renewed before a run when they are close to expiry, and never reach the
database, a log line or an event. A connector whose sign-in the service stops
accepting says "Sign in again" and is left out of runs until you do.

`pnpm export-catalogs` prints the connector and skill catalogues as JSON; the
website's library pages are generated from it.

Every one of them is an MCP server. You choose the scope; an agent sees only what
you gave it. A connector that fails to start does not fail the session — the agent
is told in one line which ones are unavailable and why, because an agent silently
missing half its abilities is worse than one that says so.

### Web access

Every agent can search the web, read pages and drive a browser, with nothing to
add and nothing to download.

- **`web_search`** returns titles, URLs and snippets, and says which service
  answered and what it cost. It tries, in order: your own **Brave Search** or
  **Tavily** key, if you saved one in **Settings › AI Account › Web search** (billed
  by that service to you); the **Lobstack API's search** whenever you are logged
  in to Lobstack, whichever AI account the agent thinks with (charged to your
  Lobstack credit); and last, the agent's own browser on DuckDuckGo, then Bing.
  A service that says no (out of credit, rate limited, not available) is not
  asked again for a while, and nothing is retried. Searches run one at a time
  per agent, a little apart, and the same words within ten minutes are answered
  from a cache at no charge.
- **`web_fetch`** reads one URL as text — the main content of a page with its
  links kept, JSON pretty-printed — in a fraction of a browser's time. It reads
  plainly first, with no cookies; only when that read is refused or the page is
  built by a script does it open the page in the agent's browser, and it says
  so. It stops at 2 MB and 15 seconds, and refuses loopback, private and
  link-local addresses (checked in the connection's own DNS lookup, on every
  redirect, and again on every navigation when it falls back to the browser),
  so a page cannot talk an agent into reading your router.
- **The browser** is the Microsoft Edge or Google Chrome already on the machine
  (Windows always has Edge), driven by `playwright-core`, which ships with the
  app at a few megabytes. Only a machine with no Chromium-family browser at all
  downloads one, once, into the data directory. Pages are addressed through the
  accessibility tree rather than selectors that break when someone renames a
  class.

Reading is free: `web_search`, `web_fetch`, `navigate`, `read`, `find`,
`screenshot`, `tabs` and `current` never ask. Acting — `click`, `type`,
`select`, `back`, `reload` and the tab operations — goes through the same
approval card as everything else, and a scheduled run with nobody watching is
refused them outright, even on an agent set to run without approvals. Every agent has
its own browser profile, so its cookies are its own.

**You sign in, not the agent.** Open an agent's profile and use **Sign in to a
website** under Web: a real browser window opens on that agent's own profile, you
sign in the way you always do, and close it. (`pnpm signin -- <url>
--profile=default--<botId>` does the same from a terminal.)

**When a site asks to check you are human** — Cloudflare's "Just a moment…",
DuckDuckGo's "bots use DuckDuckGo too", a reCAPTCHA wall — the agent never
answers it, and nothing in the app tries to get past it. The tool call that met
it waits; the agent's browser opens (in a real window on a computer with a
screen, beside the conversation otherwise), and Needs You says "*site* wants a
human check — open it, complete the check, then Continue". Press **Continue**
and the agent carries on from the page; **Skip**, or no answer in ten minutes,
and the agent is told the site requires a human check and moves on to another
source. It does not ask about the same site again for ten minutes. A run nobody
is watching does not wait: it moves on at once and leaves a note under Home ›
Needs you, whose **Open** button lets you pass the check once in that agent's
own browser. The pass is kept in the agent's profile; after it, that agent's
browser opens in a window, because a site's pass belongs to a visible browser
(delete `.lobstack-show-window` in the profile folder to go back to headless).

**When it needs you mid-run**, at a sign-in, a one-time code or a payment, an
agent calls `request_help` and waits. Its browser opens beside the conversation
with the reason; you **Take Over**, do the step, and **Hand Back**, and it
carries on. A scheduled run has nobody to ask, so it is refused at once. An agent
that meets a login wall it should not get past calls `browser_signin_required`
and stops.

A Browser connector added before 0.9.0 still works — with the domain list it was
given, in place of the built-in one — and is marked "Built in now"; you can
remove it.

Know the limits before you trust it:

- **The built-in browser may go anywhere.** What stands between a page and a
  signed-in browser is the approval card on every acting tool, not a domain
  list. Sign agents in only to what they need.
- **Sub-resource requests are not filtered**, and a page can send what it likes
  once it is loaded.
- **A browser profile is a credential store on disk**, encrypted under a key
  from your OS account (on Windows always; on macOS and Linux for profiles made
  since 0.11.17), not by the vault. Older macOS and Linux profiles are protected
  by file permissions only.
- **The sign-in window ignores any domain list**, because SSO bounces through
  identity providers nobody lists.

---

## Agents talking to each other

A team with several agents in it is the point, so the header does not pin one:
until a thread has a message in it, no agent owns it, and `@name` reaches whoever
you name.

**Name two or more and they take turns.** Lobstack reads what you asked and who
each agent is, then puts whoever gathers or finds first and whoever reviews or
plans after (or your order, when nothing depends on anything). The first is told
who comes next and to leave a result they can work from; the next starts when it
finishes, with that result in hand. Under your message you see who is working
and who is up next, and each reply says where it sits ("2 of 2 · after
Prospecting"). If an agent does not finish, or ends its turn with a question,
the next one waits and you choose: try again, start the next anyway, or stop.

Agents reach each other through two tools, and the difference between them is who
can see it:

- **`ask_teammate`** speaks *here*. The question and the answer land in the
  thread everyone is reading, attributed.
- **`handoff_to_bot`** sends the work *away*, into a thread of its own, and the
  team sees the result rather than the working.

Prose never dispatches. An agent writing "@Ana could you look at this" does
nothing at all; it has to call the tool. That is deliberate — a model that can
summon colleagues by mentioning them in a sentence is a model that summons them
by accident.

Five gates stop a loop before it starts: an agent cannot address itself, cannot
dispatch while nobody is watching, cannot nest beyond a depth, cannot fan out
past a width, and cannot exceed a rate. Every refusal posts a visible system
line naming which gate fired, because a cap that silently drops work is a bug
report nobody can write.

---

## Talking, and handing over files

**Push to talk.** Hold the microphone button, speak, and the transcript appears
in the composer for you to read and edit. You send it; it is never sent for
you — a transcription you did not check is a message you did not write.
Transcription runs in the webview against a model served from the daemon's own
origin, with remote models switched off, so audio does not leave the machine.

**Attachments.** Hand an agent a screenshot, a PDF or a file from the composer. An
agent that cannot accept one is told so in a sentence instead of receiving
something it will silently ignore.

---

## Schedules and Events

Both live under **Automations**. In the code and the protocol they are still
called routines and triggers.

Turn a finished run into a schedule. A schedule carries only the tools that
actually *succeeded* during that run, so a schedule distilled from a thread
where you denied something cannot hand that call back to an agent running
unattended at 6am. The allowlist restricts the MCP servers too, not just the
local tools.

**Schedules fire for as long as the app is running — the window does not have to
be open.** Closing the window hides it to a tray icon; the workspace keeps
running behind it, and `Open` in that menu brings it back. `Quit` in the same
menu is what actually stops it.

Which still leaves this a desktop application, not a server. Quitting stops the
clock, and so does a reboot: there is no launch-at-login, so nothing is
scheduled again until you open the app. A closed laptop runs nothing. If you
want schedules to fire regardless, run the daemon as a container — see below.

What it does not do is pretend. When you open the app, it works out which
scheduled times passed while it was closed and says so, with each schedule, how
many times and when.
By default it does not catch up on its own: a burst of unattended runs on
launch is what the approval gate exists to prevent. **Run now** starts one
ordinary run with you watching, which asks for approval like anything else;
**Dismiss** closes the notice. Either way the record stays in the workspace
database. A schedule's **If missed** setting can instead run it once, run each
missed time, or skip.

A schedule can also have steps. Each step has its own instruction, and can use
another agent, fewer tools, a stricter approval, an **Only if** condition or a
**For each**. **Dry Run** does the real look-ups and changes nothing.

---

## Spend

Every run records what it cost and how much that figure can be trusted:

- **metered** — the Lobstack API's own charge for that request.
- **estimated** — computed from published per-token rates.
- **unpriced** — tokens were spent and we cannot say what they cost.

The Spend view rolls those up per agent and per run without flattening the
distinction, because a total that mixes a measured charge with a guess and
prints one number is not a total.

**Performance**, per agent and under Activity, reads the same records week by
week: cost per finished run, how its requests were answered, and what stopped
it. It is worked out on your computer from what the app already keeps.

### Model routing

Under every finished reply, **why this model**: which model answered and why
(for example "Routed to Claude Sonnet 5 — it has 14 tools to use, which needs a
mid-size model"), with a link to its receipt.

Each agent has a preset: **Cheapest that can do it** (Nex, the router inside
the Lobstack API, picks), **Best quality**, or **A specific model**. Limits are
set for the workspace in **Settings › AI Account › Model routing**, and each
agent can only narrow them: the allowed model companies and models, the order
of fallback models, and a price limit per call (use a cheaper model that fits,
or don't send). On Lobstack, naming a model sets the most it may use rather
than pinning it, so the reply line flags any answer from a model outside your
allowed list.

---

## Where your data is

One folder on your disk — `%APPDATA%`, `~/Library/Application Support`, or
`$XDG_DATA_HOME` depending on the platform. The workspace database, sessions,
browser profiles and logs all live there, and so does a downloaded browser on
the rare machine with no Edge or Chrome — which is why it goes there and not
into the app bundle, where macOS would break the signature and Windows would
refuse the write. Delete the folder and nothing else is touched.

**Secrets never enter the database.** A connector row holds a reference; the
secret lives in a vault encrypted with AES-256-GCM. In the packaged desktop app
the key lives only in your operating system's own credential store — Credential
Manager, Keychain, or Secret Service — so a copied home directory, a backup or a
synced folder is useless without it. Under `pnpm dev`, in the container, or on a
machine whose credential store is unavailable, the key is an owner-only file
beside the vault instead, which is weaker; Settings › Where It Runs says which you have.

Model and tool output is redacted **on write**, not on display — including error
strings, which routinely echo the failing request's headers, and anything an agent
writes into its own memory.

Prompts and whatever a tool reads go to whichever engine you chose, because that
is what running a model means. Connector traffic goes to that connector's
service, and the app checks lobstack.ai for updates. Beyond that, nothing is
sent unless you say yes: no analytics and no automatic crash reporting. A crash
or failure report goes only when you press Send report, and you see it first.
After your first answer the app asks once whether to share how long it took from
install -- one number, your system (Mac, Windows or Linux) and the app version,
nothing about you or your work -- and sends it once only if you say Yes
(Settings › Updates shows the choice). If you pair a phone, sealed copies of
waiting approval cards pass through lobstack.ai. It can't read them.

---

## Always on

The daemon has been headless behind a socket since the first commit, so running
it as a container is a deployment rather than an architecture:

```bash
cp .env.example .env          # set HARNESS_TOKEN
docker compose up -d
```

Or directly:

```bash
pnpm --filter @harness/server start \
  --host=0.0.0.0 --port=8787 \
  --ui-dir=packages/ui/dist \
  --public-url=https://work.example.com \
  --notify-webhook=https://ntfy.sh/your-private-topic
```

One container, one URL, no CORS surface — the client and the daemon share an
origin. Three things change once it is off loopback:

- **The token is mandatory on every connection** — as it is on loopback too,
  outside development mode. On a network interface even `--dev` cannot relax it:
  "a browser at the right origin" is anybody.
- **Schedules fire whether or not your laptop is open.**
- **Notifications reach you** through a webhook — ntfy, Slack, Discord,
  Pushover, Home Assistant. Only `needs_you` is high priority, and it is
  coalesced per agent, because five buzzes for one task teaches you to ignore the
  sixth.

The UI works on a phone. An approval card with its diff and its three buttons is
usable one-handed, which is the actual use case for a 6am decision.

### Letting other people in

Everyone who uses a shared server should have their own token. Then the app can
say who started each run and who approved it.

On the server, run:

```bash
lobstack-server token add maaz            # in Docker: docker compose exec harness lobstack-server token add maaz
lobstack-server token list                # who has access, and when they last used it
lobstack-server token revoke maaz         # their token stops working; open windows close
```

`token add` prints the token once. Send it to them privately. They open
**Settings › Where It Runs**, and paste the server's address and their token.
An admin can do the same from that page: **People with access** has **Add a
person** and **Remove**. Add `--admin` to let someone add and remove people too.
Running the server from a clone? Use `pnpm lobstack-server token add maaz`.

A few rules:

- **Only the person who started a run can approve what it asks for.** Anyone
  else, admins included, can deny it or stop the run. The server enforces
  this, not only the app.
- **The server's own token** (`HARNESS_TOKEN`, or the `token` file) keeps
  working and is the owner's. Set `HARNESS_OWNER_NAME` so the trail says your
  name instead of "Owner".
- **Only a hash of each token is kept**, in `people.json` in the data folder.
- **Wrong tokens are slowed down.** After five in a minute, that address has to
  wait, and the wait doubles each time. Behind a reverse proxy, set
  `HARNESS_TRUST_PROXY=true` so the real address is used — only if the proxy is
  the only way in.
- **Connectors act as whoever connected them.** On a shared server the
  Connectors page says whose account each one uses.

With no one added, nothing changes: the app looks exactly as it does on your
own computer.

---

## How it is put together

```
apps/desktop      Tauri 2 shell — a window and a child process. No product logic.
                      │  ws://127.0.0.1:8787
packages/ui       React + Vite. Speaks only the protocol. Runs in a browser too.
                      │  @harness/core — the protocol
packages/server   The daemon: orchestrator, approval policy, connectors,
                  scheduler, RPC
packages/store    SQLite spine (better-sqlite3)
packages/runtime  Lobstack API, Copilot, your-own-key and mock adapters; the MCP client
packages/core     Domain, protocol, AgentRuntime, pricing, prompt composition
packages/cli      The approval-survives-a-crash proof (`pnpm spike`)
packages/browser  Every agent's web tools: search, fetch, and the machine's Edge/Chrome
```

Two decisions everything else follows from:

**The daemon does not know a window exists.** It is a headless process behind a
WebSocket, spawned as a child by the desktop shell. The same entry point runs in
a container and the client connects over a socket instead — same protocol, same
code, two hosts.

**No vendor type crosses `AgentRuntime`.** `packages/runtime` is the only place
an engine SDK is imported. Everything above it speaks six methods: `start`,
`stop`, `auth`, `models`, `startSession`, `resumeSession`. Adding an engine is a
file and a case statement; it is also what makes the Copilot licensing question
survivable.

Things worth knowing before you change anything:

- **Every path out of a run calls `finishRun` exactly once** — idle, error,
  interrupt, a thrown exception, a dead session. A run stuck in `running` is an
  agent that looks busy forever.
- **Every suspended permission is resolved by somebody**: the daemon, the human,
  or expiry. Nothing is left holding a promise.
- **Prompt order is stable on purpose.** Base, then identity, then the agent's
  memory, then workspace knowledge. Cached input is billed at a fraction of
  fresh, so reshuffling the prefix per turn quietly multiplies the bill.
- **One run at a time per thread.** A second concurrent run shares the session,
  interleaves its output, and misattributes every token. The daemon refuses it.
- **The socket is not open to the web.** WebSocket connections are not subject to
  CORS, so without a check any page you visit could drive the daemon — and since
  a custom MCP connector is a command line, that would be drive-by code
  execution.

---

## Checking that it works

```bash
pnpm verify
```

Walks every phase and checks what that phase actually promised — not that the
code exists, but that the behaviour holds. Exits non-zero if any check fails, so
a release can gate on it.

```bash
pnpm spike
```

The riskiest assumption in the design was that an approval can outlive the
process that asked for it. This proves it, hostilely: phase one starts a run,
waits until the engine has suspended a tool call, and then `SIGKILL`s itself —
no decision recorded, no clean shutdown. Phase two is a brand-new process that
reattaches by session id alone, finds the ask still pending, approves it, and
drives the run to completion.

---

## Commands

| | |
| --- | --- |
| `pnpm dev` | Daemon and UI together |
| `pnpm daemon` | Daemon only (`--engine=`, `--port=`, `--data-dir=`) |
| `pnpm ui` | UI only. Add `?fixtures=1` to run with no daemon at all |
| `pnpm tauri dev` | The desktop app |
| `pnpm verify` | Check every phase does what it claims |
| `pnpm spike` | The approval-survives-a-crash proof |
| `pnpm test` / `pnpm typecheck` | Every package |
| `pnpm signin -- <url>` | Sign a browser profile into a site, by hand |
| `pnpm flows` | Re-record the UX flow screenshots |
| `pnpm sync-product` | Push branding into the bundle config |
| `pnpm export-catalogs` | Print the connector and skill catalogues as JSON |
| `pnpm probe:mcp` | Re-check which vendors' MCP servers accept a sign-in |

Branding lives in one file — [`product.config.json`](./product.config.json).
Change it, run `pnpm sync-product`, and the app, the window, the bundle and the
installer follow.

---

## Where it is unfinished

Honestly, and in roughly the order you will hit it:

- **SmartScreen may still ask once on Windows.** The installer is signed, but
  a new certificate builds reputation over weeks of installs.
- **No Intel Mac build.** Apple Silicon only, and the updater tells an Intel Mac
  there is nothing for it rather than handing it a binary that will not launch.
- **Schedules need the app open**, unless you run the daemon as a container.
  Times missed while it was closed are shown when you reopen it, and run only
  if the schedule's **If missed** setting says so.
- **No `browser_switch_tab`.** An agent can open and close tabs but cannot return
  to the first except by closing the second.
- **Sessions are evicted on archive and shutdown, but not on idle.** A long-lived
  workspace with many active threads holds more MCP processes than it needs.
- **One daemon per data directory.** A container daemon and a desktop daemon
  cannot share one workspace, so "always on" means the container holds the
  workspace and the app attaches to it — not two copies syncing.
- **Tokens, not accounts, on a shared server.** Each person has their own
  token, as an admin or a member, and there are no finer permissions.
- **Prompt injection reaching tools an agent already has is real and unsolved.** The
  approval gate reduces it. It does not eliminate it. Tool output reaches the
  model labelled as untrusted data, results that read like an instruction
  override get a warning badge, and an approval that differs from what the agent
  was approved for before says so — all of which help a person notice, and none
  of which stops a determined attacker; [the threat model](docs/THREAT-MODEL.md#prompt-injection-what-is-in-place)
  says what each catches and misses. And a custom MCP connector runs a command
  line you supply — no permission model helps if you pointed it at something
  hostile.

Deliberately not here: a hosted runner. Desktop control (an agent using the apps
you list, one approved action at a time) is in **Settings › Labs**, off by
default, early, and macOS and Windows only.

---

## License

Lobstack is open source under the [Apache License 2.0](./LICENSE). See
[NOTICE](./NOTICE). You may use, change and redistribute it, commercially
too, on the licence's terms.

**One component is not covered: the GitHub Copilot CLI.** `@github/copilot`
and its platform packages are © GitHub, under the GitHub Copilot CLI License,
and not under this project's licence. The installers don't bundle it; the app
finds the copy you install yourself. When it is redistributed (the Docker image
does), it goes unmodified with its own `LICENSE.md`. The SDK the app imports,
`@github/copilot-sdk`, is MIT. Using it needs your own GitHub account and
Copilot subscription, under GitHub's terms; running a commercial service on
other people's subscriptions is a separate GitHub service-terms question (see
"Three ways to run your agents" above).

Every other third-party package keeps its own licence.
[THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) lists material copied into
this repository, and `node scripts/oss-audit.mjs` lists the packages by licence.

**The name and the logo are not licensed.** Apache-2.0 doesn't grant
trademark rights. "Lobstack" and the L mark are Lobstack's trademarks; a fork
must ship under its own name and icons. [TRADEMARKS.md](./TRADEMARKS.md) says
what is fine ("based on Lobstack" is) and what to change.

Contributions are welcome under the same licence, signed off with the
[Developer Certificate of Origin](./CONTRIBUTING.md#sign-off-dco).

---

## Links

- [lobstack.ai](https://www.lobstack.ai)
- [Download the app](https://www.lobstack.ai/download)
- [Docs](https://www.lobstack.ai/docs) · [App docs](https://www.lobstack.ai/docs/app) · [Changelog](https://www.lobstack.ai/docs/changelog)
- [Threat model](docs/THREAT-MODEL.md) · [Security policy](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md)
