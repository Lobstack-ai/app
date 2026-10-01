# Agent workspace: delegation, a canvas, memory that is yours, and hands

2026-10-01. Brandon: "Big scope of work read and plan." Eight areas:

1. **Delegation.** Hand off a task, get a plan, let it run in the background, get a review card. Improve the delegation we already have.
2. **Artifacts as the canvas.** Drafts, decks, apps and diagrams live and iterate beside the chat, the way Claude and Grok Bot do it; a pop-up modal stays for full screen. Not just doc and PDF. Artifacts are kept in Library.
3. **Taste profile.** Bots learn your voice and aesthetic from the edits you accept and reject.
4. **Thinking dial.** Choose Quick, Deliberate or Deep, and see the reasoning when you want it.
5. **Past-chat recall.** Continuity that works like search, so "the thing we decided last week" resolves.
6. **Per-bot conversation history.** Each bot keeps its own conversations instead of everything going into one session. Saved on the person's computer.
7. **Computer and browser use.** Lobstack can act in apps and sites, not just talk about them.
8. **Router and memory service.** A router that classifies intent as chat, delegate or create; a memory service that is user-owned, scoped and auditable.

This spec covers what exists today, what changes, the order to build it in, and when each task counts as done. Every task is a GitHub issue on project #3, assigned to Brandon. The epic issues link their tasks.

## Order, and why

Memory is the foundation. Recall, taste, the router and delegation all read or write it, so it ships first, together with history and the thinking dial, which stand on their own.

| Milestone | Epics | Sprints |
|---|---|---|
| **0.11 Bots that learn** | E1 Memory service · E2 Past-chat recall and per-bot history · E3 Thinking dial | 2–3 |
| **0.12 Canvas** | E4 Delegation 2.0 · E5 Artifacts canvas · E6 Router | 3–4 |
| **0.13 Hands and taste** (new) | E7 Taste profile · E8 Computer and browser use | 5–6 |

Dependencies:

- E2.3 (`search_history`) needs E2.1 (the index).
- E6 needs E1 (it reads memory) and E4.1 (delegate has to exist before the router can choose it).
- E7 needs E1 (taste is stored as memories) and E5.2 (edits in the canvas are the main signal).
- E8.2 (desktop control) needs E8.3's approval and audit model in place first; the two land together.

Milestone dates follow the sprints (Brandon, 2026-10-01): 0.11 on Nov 5, 0.12 on Nov 19, 0.13 on Dec 17.

## Principles

- **On the person's computer.** Memory, history, reasoning, feedback and screenshots stay in the local SQLite stores. Nothing here is sent anywhere new. Shared workspaces sync only what is already shared (see `shared-sync-protocol.md`), and user-scoped memory never syncs.
- **The person owns it.** Everything a bot remembers can be seen, edited, exported and forgotten. A bot proposes; the person keeps.
- **Visible.** Plans, reasoning, routing choices and actions are shown, and can be expanded. Nothing important happens off screen.
- **Asks before acting.** Delegated work and computer use go through approvals. Computer use never runs unattended.
- **Same look.** Plain CSS against `tokens.css`, no new colours or fonts, ink not red. The canvas, review card and thinking block reuse existing components.
- **Honest copy.** The UI never claims more than the code does: no "learns everything", no "fully autonomous".

---

## E1 Memory service (0.11)

**Today.**
- `bot.profile_md` (a bot's notes; the `remember` tool appends to it) and `workspace.knowledge_md`.
- `memory_budget_chars` (V16) caps what goes into the prompt; `composeMemorySections` and `fitMemory` in core trim to it.
- Edited as free text in the drawer's Notes and in Settings → Memory.
- No item-level history, no sources, no scopes beyond bot and workspace, no audit, no export.

**Design.**
- A `memory_item` table: `id`, `scope` (`user` | `workspace` | `bot` | `thread`), `scope_id`, `kind` (`fact` | `preference` | `decision` | `lesson` | `taste`), `text`, `source` (message, run, artifact, import or person), `source_ref`, `pinned`, `expires_at`, `created_by` (person or bot id), `created_at`, `updated_at`, `forgotten_at`. Searched through an FTS5 index.
- **User scope** lives in `<dataDir>/me/memory.db`, outside every workspace, so it follows the person between workspaces and is never part of a shared workspace's sync.
- **Lossless migration.** Today's `profile_md` and `knowledge_md` are split into items (one per line or bullet). The markdown views stay, rendered from items, so nothing anyone wrote is lost or reworded.
- A `memory_event` table records every create, edit, use, forget and export: who, when, from which run, and the before and after text. "Why does the bot know this?" opens the item's events.
- **Retrieval.** For each turn, rank items by scope (thread, then bot, then workspace, then user), pinned first, then FTS relevance to the message and recency, within `memory_budget_chars`. Each use is logged as a `use` event with the run id. Supersedes #89 (structured memory).
- **Bot tools.**
  - `remember({text, scope, kind})` writes an item; a user-scope write asks first.
  - `recall_memory({query, scope?})` searches.
  - `forget({id})` always asks.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E1.1 | `memory_item` table, FTS5 index, lossless migration from `profile_md` and `knowledge_md` | Migration test: every line of a seeded profile and knowledge file comes back as an item and re-renders byte-identical; FTS finds them. |
| E1.2 | `memory_event` audit log and "Why does the bot know this?" | Every create, edit, use and forget path writes an event (test per path); the item's popover lists its events with run links. |
| E1.3 | Scopes and the user store | User items sit in `me/memory.db`; switching workspace keeps them; a shared workspace's sync payload never contains a user-scope item (test). |
| E1.4 | Relevant retrieval within the budget | The prompt holds pinned items plus the top-ranked rest under the budget; a 50-question fixture eval beats today's whole-file memory on recall without going over the budget. Closes #89. |
| E1.5 | Memory page: list, filter, edit, pin, forget, export and import | One page under Settings → Memory with scope and kind filters; export writes JSON plus Markdown; import round-trips; forget hides the item from prompts immediately. |
| E1.6 | Bot tools `remember` (with scope), `recall_memory`, `forget` | Tool tests; `forget` and user-scope writes raise an approval; the drawer shows "Remembered" with an undo. |

## E2 Past-chat recall and per-bot history (0.11)

**Today.**
- `thread` (with `runtime_session_id` and `bot_id`) and `message` tables, per workspace, in `harness.db` on the person's computer.
- Only the owning bot resumes a runtime session. `promptFor` sends the last 30 messages (`MAX_CONTEXT_MESSAGES`).
- A bot's direct conversation tends to stay one long thread, so unrelated work piles into one session. There is no list of a bot's past conversations, no search over messages and no recall tool.

**Design.**
- **Per-bot history.** A **Conversations** list in the thread's top bar shows the bot's conversations (or the channel's), newest first, each with a title: the first line of the first message, as today (no model call spent on a title), and renamable. **New Conversation** starts a fresh thread and a fresh runtime session; old ones resume their own session. Each bot in a thread keeps its own persisted runtime session (`thread_session`, migration 30), so a channel bot no longer starts cold after a restart.
- **Local by default.** History stays in `harness.db`. Settings → General gets retention (forever, a year, 90 days or 30 days: after that long idle, a conversation's words are cleared while its cost and files stay) and export of one conversation (Markdown) or all of them (JSON).
- **Search.** An FTS5 index over message text and thread titles, backfilled once at migration and kept current by triggers. ⌘K searches messages; a hit opens the thread at that message.
- **Recall tool.** `search_history({query, bot?, since?, until?})` returns snippets with thread links and dates. The bot cites them in its answer ("On Sep 24 in *Pricing review* you decided…").
- **Decisions.** Messages a person marks as a decision (or a bot records with `remember` as kind `decision`) rank first in recall, so "the thing we decided last week" resolves to it.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E2.1 | FTS5 index over messages and thread titles, with backfill | A 50k-message fixture backfills in under 10 s; new messages are searchable at once; a search returns in under 50 ms. |
| E2.2 | Per-bot conversation history | The bot view lists its conversations; New Conversation starts a new thread and session; an old one resumes its own session (test); retention and export work; nothing leaves the computer. |
| E2.3 | `search_history` tool with citations | Fixture eval: 20 "what did we decide about X" questions return the right thread in the top three; the answer links to the message. |
| E2.4 | Decisions, and message search in ⌘K | "Mark as decision" on a message; decisions rank first in recall; ⌘K shows a Messages group that opens at the message. |

## E3 Thinking dial (0.11)

**Today.**
- `ModelPolicy {primary, light, heavy?}`, but runs use `primary` only. The Gateway maps its tiers in `TIER_MAP` (`runtime/src/lobstack.ts`).
- Engines emit `{type: 'thinking'}` events (Copilot maps `assistant.reasoning`), but the stored `think` step keeps only its first line.
- No effort setting, no reasoning UI.

**Design (as built).**
- **Three settings**, per message (beside the message box, sticky for the conversation) and as a per-bot default (bot profile → Models):
  - **Quick:** the bot's Light model.
  - **Deliberate:** the Primary model, exactly as every run worked before. The default.
  - **Deep:** the Heavy model (Primary if none), plus extended reasoning where the engine supports it safely.
- **Why the dial mostly picks a model.** Every engine that takes a model per request can switch per turn, so that part works on the Gateway and on BYOK. Explicit reasoning is narrower:
  - BYOK Anthropic: Deep sends `thinking` (budget 6,000 tokens, `max_tokens` 16,000) on models from 3.7 on, and keeps the thinking blocks (with signatures) so a tool loop can continue.
  - BYOK OpenAI: no `reasoning_effort`, because Chat Completions refuses it alongside function tools and every bot has tools.
  - Lobstack Gateway: the model only; the Gateway does not take a caller's reasoning setting today (a Gateway change, in the website repo).
  - Copilot: the dial is hidden, because the engine picks its own model.
- A cost hint in the menu, from the model catalogue's prices ("Deep costs about 3× Deliberate").
- **Reasoning is stored in full** when an engine streams it (Anthropic thinking, `reasoning_content` or `reasoning` from OpenAI-compatible models, Copilot's reasoning events): a `reasoning` column on the step, capped at 64 KB, kept on the computer. It shows as a collapsed **Thinking** block above the reply, closed by default; "Keep reasoning open" keeps it open on that device.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E3.1 | Quick, Deliberate and Deep, per message and per bot, mapped per engine, with a cost hint | Request-body tests for each engine and setting; Copilot hides the control; the per-bot default persists; the hint matches catalogue prices. |
| E3.2 | Capture and store the whole reasoning stream | The reasoning column holds the full text from each engine that streams it (fixture per engine); the 64 KB cap truncates with a marker. |
| E3.3 | Collapsible Thinking block | Closed by default and opens on click; a setting keeps it open; screen readers get a labelled disclosure; screenshots in dark and light. |

## E4 Delegation 2.0 (0.12)

**Today.**
- `ask_teammate` (waits for an answer), `handoff_to_bot` (fires and forgets, so no result comes back) and `split_work` (`awaitRuns`) in `server/src/localTools.ts`; `startHandoffRun` in `orchestrator.ts`.
- Runs carry an `Initiator` (person, routine, handoff, dispatch, event).
- `StepKind` is think, tool, message or error: there is no plan step. `routeModel('plan')` exists but nothing calls it. No review card.

**Design.**
- **A Job.** A new `job` entity groups the runs for one delegated task: `id`, `title`, `brief`, `origin_thread_id`, `owner_bot_id`, `status` (`planning` → `awaiting_plan` → `running` → `in_review` → `done` | `changes_requested` | `discarded`), `plan_json`, `result_summary`, artifact links and timestamps.
- **Delegate**, from the composer (a Delegate button, or the router's choice) or from a bot's tool. It creates a job, which runs in the background by default.
- **Plan first.** The bot writes a plan, a new `plan` step kind with numbered steps, the tools it expects to use and an estimate. The person sees a **plan card** with Approve, Edit and Cancel. Routines and triggers can be set to approve plans automatically, with the same rules as tool approvals.
- **Background.** The origin thread shows a slim job row with live progress (step *n* of *m*). A notification arrives when it needs the person or when it finishes. Jobs also appear in Activity.
- **Review card.** When the job finishes, a card posts to the origin thread and to Approvals: summary, what changed, artifacts (opening in the canvas), cost and time, and three actions: **Accept**, **Request Changes** (a note goes back to the same job, which re-plans) and **Discard**.
- **Results come back.** `handoff_to_bot`, `ask_teammate` and `split_work` all post their result to the origin thread as a review card (handoff) or a reply (ask). Nothing is lost.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E4.1 | `job` entity and the Delegate action, background by default | Migration, RPC and UI action; a delegated job runs while the person keeps chatting in the same thread (e2e). |
| E4.2 | Plan step and plan card | `StepKind` gains `plan`; the bot writes a plan before acting; the card supports Approve, Edit and Cancel; an edited plan is what runs (test); auto-approve is per routine or trigger. |
| E4.3 | Background progress and notifications | The job row updates live; desktop and phone notifications on needs-you and done (respecting the existing notification settings); jobs listed under Activity. |
| E4.4 | Review card in the thread and in Approvals | Accept, Request Changes and Discard work from either place; Request Changes re-plans with the note; Discard archives the job's artifacts and does not delete them. |
| E4.5 | Results from `handoff_to_bot`, `ask_teammate` and `split_work` return to the origin thread | Test for each tool: the origin thread receives the result; `handoff_to_bot` posts a review card. |

## E5 Artifacts canvas (0.12)

**Today.**
- `server/src/outputTools.ts` (`post_document`, `post_design`, `post_slides`, `post_spreadsheet`, `post_diagram`, `add_part`).
- An `artifact` table (V14 `artifact_files`); versions are derived by grouping in `core/src/library.ts` (`groupVersions`).
- `ArtifactViewer.tsx` is a full-screen modal. `ArtifactKind` is file, link, diff or table; there is no app kind. HTML runs in a sandboxed frame with scripts off by default.

**Design.**
- **The canvas** is a resizable pane to the right of the thread (it replaces the drawer while open; 40% by default, with the width remembered).
  - Opens automatically when a bot posts an artifact, and from any artifact chip.
  - A header shows the title, a version picker, Copy, Download, Open in Library and Full Screen (today's modal).
  - Under 1100px it is a sheet over the thread; on a phone, a full-screen sheet.
- **Iterate in place.**
  - Documents: edit the text directly; the edit is saved as a new version with the person as author.
  - Select text, a slide or a diagram node, then **Ask for a Change**: the comment goes to the bot with the selection attached, and the bot's revision becomes the next version.
  - **Compare** shows the diff between two versions.
- **Kinds.** Document, slides (a live deck with presenter view), diagram (Mermaid and the existing diagram tool, rendered live), spreadsheet, code, image, PDF and **app**.
  - An app is HTML, CSS and JS that runs in a sandboxed frame (no same-origin, no top navigation, network off by default), talking to the canvas only by `postMessage`.
  - The person turns scripts on per artifact, as today.
- **Library.** An `artifact_version` table replaces derived grouping. Every artifact and version is in Library, filterable by kind, bot and thread, and opens in the canvas.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E5.1 | Side canvas beside the chat, with the modal kept for full screen | The canvas opens on post and on chip click; resizes with the width remembered; becomes a sheet under 1100px; keyboard and focus work; screenshots at 1440, 1000 and 390. |
| E5.2 | Iterate in place: direct edit, Ask for a Change on a selection, version compare | An edit makes a person-authored version; a selection comment makes a bot revision that cites the selection; Compare diffs any two versions. |
| E5.3 | App kind plus live slides and diagrams | The app runs sandboxed with `postMessage` only (a test proves it has no same-origin access and no network); slides present full screen; Mermaid renders live as it streams. |
| E5.4 | `artifact_version` table; everything in Library opens in the canvas | Migration keeps every existing artifact and version (test); Library filters by kind, bot and thread; Open goes to the canvas. |

**As built (0.12, branch `claude/agent-workspace`).**
- **Versions are rows.** Migration 33 adds `series_id`, `version` and `author` to `artifact` instead of a separate table: every version already was its own row with its own bytes, so a series id is all that was missing. The migration assigns series the way Library already grouped them (same bot, same name, oldest first). A new post joins a series when the same bot posts the same name again; a person's edit and a requested revision join it explicitly. Nothing is overwritten.
- **The canvas** (`ui/components/Canvas.tsx`, `lib/canvasState.ts`) sits in the shell's row after the centre. Wider than 1100px it is a pane, 40% to begin with, resizable by dragging or with the arrow keys on its edge, the width kept per device. 761–1100px it is a sheet over the conversation; on a phone, the whole screen. Opening it closes the drawer. Header: name, who wrote this version, version picker, Compare, Copy, Save a Copy, Open in Its Own App, Full Screen (the existing viewer), Close. Escape steps back one layer.
- **Opens by itself** when a bot posts in the conversation on screen (wide windows only; on narrower ones it would cover what the person is reading), once per post, on the file that stands for it (the page, not its Word copy; an app first). It never takes focus when it opens by itself, and never replaces a file the person opened, except with a newer version of that same file.
- **Iterate in place.** `artifact.saveVersion` (text formats only: Markdown, text, code, CSV, JSON, HTML, SVG, Mermaid), `artifact.requestChange` (posts the request as the person's message in the file's conversation, with the selected passage quoted, and starts the bot with the current text, the selection and the file name to post under), `artifact.compare` (a unified diff, older to newer, from `core/lineDiff.ts`, moved from the server so the UI fixtures can use it). A selection inside a sandboxed page or app cannot be read by the canvas, so a request about one covers the whole file.
- **Apps.** `post_app` builds one self-contained page (`server/outputs/app.ts`) with a no-network CSP in its own `<meta>`, strips remote scripts, stylesheets, frames and `src`s and says what it removed, and posts it as kind `app`. The canvas runs it with scripts on, in the existing sandbox (`sandbox="allow-scripts"`, never `allow-same-origin`; the daemon's `/page` route adds `connect-src 'none'`). Checked in Chromium: `origin` is `null`, and `parent.document`, `localStorage`, `fetch` and a remote image are all refused. The canvas does not act on anything an app posts to it.
- **Slides** have Present (the deck full screen, one slide a screen). **Not done:** Mermaid rendering live while the bot is still writing it -- an artifact exists only once it is posted, so this needs the tool call's arguments streamed to the client, which no engine path does today.
- **Library** gains an Apps tab and a Conversation filter (beside Bot), groups by series, and opens everything in the canvas. "Other files" no longer includes apps.

## E6 Router (0.12)

**Today.** A message goes to the bot it mentions, or the thread's bot (`Dispatcher.fromHuman`). The Gateway routes between models server-side. Nothing decides whether a message is a chat, a task to delegate or something to create.

**Design.**
- **Classify** each message a person sends as `chat`, `delegate` or `create` (with the artifact kind for create).
  - Rules run first: an explicit "make a deck", an attachment plus "turn this into…", a slash command.
  - Then the light model with a fixed prompt, given the message, the thread's last few turns and the bot's tools. It returns the class with a confidence score.
  - Under 0.7 confidence, it is chat.
- **Act on it.**
  - Chat answers inline.
  - Delegate creates a job (E4) and shows the plan card.
  - Create starts the artifact in the canvas (E5).
  - An **intent chip** on the message shows the choice ("Delegated", "Creating a deck"); one click changes it and re-routes.
  - The thinking dial's setting and `routeModel` pick the model.
- **Never overrides the person.** A mention picks the bot. An explicit Delegate or Create from the composer wins. The router only chooses among those three classes; it does not pick a different bot.
- **Eval.** 200 labelled messages from fixtures and real (redacted) threads, at least 90% accuracy, with delegate precision of at least 95% (a wrong delegate costs more than a wrong chat).

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E6.1 | Intent classifier (chat, delegate, create): rules plus the light model, with an eval | The eval passes at the bars above in CI (recorded model answers); it adds under 400 ms at p50; a mention or explicit choice is never overridden (test). |
| E6.2 | Act on the route, with an intent chip that changes it in one click | Each class does its action; the chip re-routes and the change is logged as feedback for E7. |

**As built (0.12, branch `claude/agent-workspace`).**
- **Rules first, and by default only rules** (`core/router.ts`). Slash commands (`/delegate`, `/doc`, `/deck`, `/sheet`, `/design`, `/diagram`, `/app`, `/chat`) are the person choosing. Delegate fires on an explicit hand-off phrase ("in the background", "take your time", "report back", "by Friday"…) or several steps of substantial work (a work verb plus "then", a numbered list, or a long brief), and never on a question or a small fix. Create fires on a make verb plus an artifact noun, "as a document", or an attachment plus "turn this into". Short writing (an email, a reply, a tagline) stays chat. Everything else is chat.
- **The light model is opt-in** (Settings → General → Routing, migration 34 `workspace.route_with_model`): asked only when the rules say nothing, with the fixed prompt, no tools, the bot's Light model, a 1.5 s cap, and acted on only at confidence 0.7 or more. Its call is not counted in Spend; the setting says so.
- **Eval** (`core/__fixtures__/router-eval.json`, run in CI by `router.eval.test.ts`): 200 hand-labelled messages (117 chat, 52 create, 31 delegate; 3 of them slash commands), rules only. Dev half 100/100, held-out half 97/100, delegate precision 100% on both; routing takes microseconds. Caveat: the same person wrote the rules and the labels, so this measures consistency with the stated policy, not accuracy on real conversations. The spec's "real (redacted) threads" and recorded model answers are still to collect.
- **Never over the person.** Several bots addressed: chat. A job's own working thread: chat. The composer's Delegate toggle goes straight to `job.create` as before.
- **Acting on it** (`message.send`): delegate creates the job and returns its card as the reply; create runs the bot with "make it with post_slides" (etc.) after the person's words, and the canvas opens when the file lands. The decision is stored on the message (`message.route_json`, migration 34) with the bot and the run or job it set going.
- **The chip** (`RouteChip.tsx`) shows "Making a deck", "Delegated" or, after a change, "Answered here"; on a plain chat it is quiet, shown on hover. One click (`message.reroute`) stops the first choice's run or cancels its job (refused once a job is back for review) and does the new one; the decision keeps `previous`, which is the reroute feedback E7 will read.

## E7 Taste profile (0.13)

**Today.** The `remember` tool appends to `bot.profile_md`. A reason given on deny is not stored. `approval.remember_rule` exists. `skills-distill.ts` turns runs into skills. There are no thumbs, no edit tracking and no correction capture.

**Design.**
- **Collect.** A `feedback_event` table:
  - `kind`: `accept`, `reject`, `edit` (a before-and-after diff from E5.2), `thumb_up`, `thumb_down`, `deny_reason`, `correction` (a person's reply that corrects the bot) or `reroute` (from E6.2).
  - `bot_id`, `artifact_id` or `message_id`, `text`, `created_at`.
  - Thumbs on bot messages and artifacts. Supersedes #87 (record outcomes).
- **Learn.** After a job's review, or after every 10 events, the light model reads the recent events and proposes **taste memories**: kind `taste`, scope bot or user, for example "Prefers short headlines with no exclamation marks" or "Decks: one idea per slide, ink on white".
  - Each proposal cites the events behind it.
  - **Proposals are not kept until the person accepts them**: they appear in the Taste panel and as a quiet card after a review. Relates to #88 (review after work).
- **Apply.** Accepted taste memories are always included, ahead of other memories, for create, design and writing work.
  - A **Taste** panel on each bot (and one for the person) lists them with their evidence, plus edit, pin and forget.
  - "Why this style?" on an artifact shows the taste items that shaped it.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E7.1 | `feedback_event` table: accept, reject, edit diffs, thumbs, deny reasons, corrections, reroutes | Each source writes an event (a test per source); thumbs show on messages and artifacts; deny asks for an optional reason. Closes #87. |
| E7.2 | Taste extraction into proposed taste memories | Proposals cite their events; nothing is kept without acceptance; a fixture of 30 edits yields the expected three or more preferences. |
| E7.3 | Apply taste to create and design work, plus the Taste panel | Accepted taste is in the prompt for create and design runs (test); the panel lists, edits and forgets; "Why this style?" works. |

**As built (0.13 work, on branch `claude/agent-workspace`).**
- **Collect** (migration 35 `feedback_event`): an edit saved in the canvas (before and after, 20 KB each), thumbs on replies (hover) and on files (canvas header), a reason typed on a deny, a reply that reads as a correction ("no, …", "actually …", "make it shorter"), a job accepted, discarded or sent back with a note, and a route changed with the chip. A test per source. #87's "record outcomes" is covered by accept/reject.
- **Learn** (`core/taste.ts`): every tenth unread event for a bot, after each job review, or on "Look for Patterns Now". Detectors that count and cite: no exclamation marks, shorter, short sentences, sentence-case headings, no emoji, plain words, bullets, British spelling, each needing two or three matching events and reading both edits and what the person said. A preference shown across two or more bots is proposed as the person's. The light model adds up to three freer proposals when the workspace's "Let the light model help" switch is on (the routing switch, renamed); evidence it cites that it was not shown is dropped. Nothing is proposed twice. The 30-edit fixture yields four preferences.
- **Keep** (migration 35 `taste_proposal`): proposed → kept (as is or reworded) or dismissed, once. A kept preference is a pinned memory item of kind `taste` -- the bot's notes, or the person's own memory file for one across bots -- so it is in the system prompt ahead of other notes for every run, not only create and design runs (a superset of the spec, and one less rule). A test checks the next run's system prompt.
- **Where it shows**: Taste on each bot's profile and "Your taste" in Settings → Memory (suggestions with "noticed from 3 edits and 1 correction", Keep / Reword / Dismiss, kept ones with Forget); up to two suggestions under a job's card after its review; "Why this style?" in the canvas lists the taste that was kept, and not yet forgotten, when the file was made.

## E8 Computer and browser use (0.13)

**Today.**
- `packages/browser` gives bots 14 browser tools plus `web_search` and `web_fetch`, with a profile per bot. It runs headless (sign-in is headed).
- `policy.ts` is deny-by-default per site. Unattended runs are refused acting browser calls.
- There is no way to see what the browser is doing, and no control of the computer outside the browser.

**Design.**
- **A visible browser.** A live pane, in the canvas slot, streams the bot's browser (CDP screencast) while it acts. **Take Over** hands the person the mouse and keyboard; **Hand Back** returns control. Each acting step adds a screenshot to the timeline.
- **Desktop control (Tauri shell, Windows and macOS first), behind Settings → Labs, off by default.** Tools for screen capture, mouse, keyboard and open-app.
  - **Allowlist.** Only apps the person has added to an allowlist.
  - **Approval.** Each action is approved, or a session is approved for one app for up to 10 minutes.
  - **Kill hotkey.** A global hotkey (Ctrl+Alt+Esc) stops everything.
  - **A visible frame**, an outline around the screen, while a bot has control.
  - **Never unattended.** Routines and triggers cannot use it.
- **Safety.**
  - It uses OS permissions (macOS Accessibility and Screen Recording, asked through the OS, never worked around).
  - An action audit (`computer_action`: tool, target app, before-and-after screenshots, approval id) is kept on the computer.
  - Password and payment fields are detected and blocked; the bot asks the person to type them.
  - A 20-task eval (forms, file save, settings toggles, multi-app copy-paste) is run before release, with results published in the PR.

**Tasks.**

| # | Task | Done when |
|---|---|---|
| E8.1 | Live browser pane with Take Over, plus screenshots in the timeline | The pane streams at 5 fps or more; Take Over and Hand Back work; each acting step has a screenshot; unattended runs are still refused acting calls (test). |
| E8.2 | Desktop control in the Tauri shell: capture, mouse, keyboard, app allowlist, per-action approval, kill hotkey | Windows and macOS builds; the allowlist is enforced (test); the kill hotkey stops within 200 ms; routines cannot call it (test). |
| E8.3 | Safety: OS permissions, action audit with screenshots, sensitive-field blocking, a 20-task eval | The audit row exists for every action; password and card fields are refused (test); the eval scores 15 of 20 or better, with results in the PR. |

**As built (on branch `claude/agent-workspace`). What is verified, and what is not.**
- **Live browser** (`browser/live.ts`, `server/liveBrowser.ts`, `ui/LiveBrowser.tsx`). Each bot's browser server listens on a local socket (a Unix socket chmod 600, or a named pipe), opened only with a token the daemon hands it in its environment. The daemon relays CDP screencast frames to the window while it is watched (at most 8 a second), and carries Take Over, Hand Back and the person's clicks, keys and scrolling back. While the person has it, every acting browser tool is refused with a sentence telling the bot to wait. "Watch the Browser" appears on a running run that has used the browser. *Verified* against Chromium here: 5+ distinct frames a second on a moving page, a person's click and typing landing, the bot refused meanwhile, a bad token dropped. Unattended runs are still refused acting calls (the existing `applyApprovalPolicy` tests).
- **A picture per acting step**: after each `browser_click`, `browser_type`, `browser_select`, back, reload or tab change on the built-in browser, the daemon asks the live socket for a JPEG and keeps it on the step (migration 36 `step.screenshot_sha`); the trace shows it, opening in the canvas. Not sent to the model, and not posted in the thread. Not yet for a browser *connector* (only the built-in one).
- **Desktop control** (`core/computer.ts`, `server/desktop/`), behind Settings → Labs (migration 36 `workspace.labs_desktop`, `desktop_apps_json`), off by default. Tools `computer_screenshot`, `_click`, `_type`, `_key`, `_scroll`, `_open_app`, offered only with Labs on, a driver on this computer, and a person watching. Approval kind `computer`: asks on every policy including "Never ask", above the read-only line; "for this session" is one app for ten minutes; refused unattended. The daemon re-checks at each action, in order: the kill switch, Labs, the app in front against the allowlist, card numbers anywhere in the text, and typing into a window titled like a sign-in or a payment. Screenshots reach image-capable engines (BYOK, Gateway) as pictures through a new local-tool image path (`TOOL_IMAGES`); the database never sees them.
  - *Drivers*: macOS through `screencapture`, `sips`, AppleScript and CoreGraphics via JXA; Windows through PowerShell, user32 and SendKeys. No native code, nothing to install; values go in as arguments or escaped literals (tested). **Not run on a Mac or a Windows PC** -- the build box is Linux, where there is no driver. OS permissions are asked by the OS; nothing works around them.
  - *Kill switch*: `computer.stop` interrupts every run that has used the computer and refuses all further actions until the person resumes in Labs (under 200 ms in the test, with a fake desktop). Ctrl+Alt+Esc works inside the window, and globally through `tauri-plugin-global-shortcut` in the shell, which tells the window. The shell change compiles (`cargo check`, Linux); the global shortcut is **not tested on macOS or Windows**.
  - *Frame*: a bar across the top of the app window while a bot has the computer ("Ada is using Notes · Stop"). **Not built**: an outline around the whole screen, which needs a native, click-through window on each OS.
- **Audit** (migration 36 `computer_action`): every desktop action, done, refused or failed, with the app, the arguments (typed text only as a count), the approval id and the screen before and after; Settings → Labs → What bots did reads it. Tested per outcome.
- **Sensitive fields**: the browser refuses typing into password fields (as before) and now payment fields (card, expiry, security code, IBAN, routing, account number) and any card number in the text; the desktop refuses the same. Tested.
- **The 20-task eval** (`docs/evals/computer-use.md`): written, **not run** -- it needs the desktop app on macOS and Windows and an image-capable model. The 15/20 bar is still open.

---

## Schema changes, in order (lob-bot store, from migration 29)

1. `memory_item` and `memory_fts`; the user store `me/memory.db` (E1.1, E1.3)
2. `memory_event` (E1.2)
3. `message_fts` and `thread_fts`, with backfill; `thread.title_source` (E2.1, E2.2)
4. `step.reasoning`, `bot.thinking_default` (E3)
5. `job`, step kind `plan` (E4)
6. `artifact_version`, artifact kind `app` (E5) -- built as migration 33: `series_id`, `version`, `author` columns on `artifact`
7. `feedback_event` (E7) -- built as migration 35, with `taste_proposal`; migration 34 is the router's `message.route_json` and `workspace.route_with_model`
8. `computer_action` (E8) -- built as migration 36, with `step.screenshot_sha` and the Labs columns on `workspace`

Every migration is tested on a copy of a real 0.10 workspace before release, and none of them is lossy.

## Sprints

| Sprint | Dates | Tasks |
|---|---|---|
| 2 | Oct 9–22 | E1.1, E1.2, E1.3, E2.1, E2.2, E3.1, E3.2 |
| 3 | Oct 23–Nov 5 | E1.4, E1.5, E1.6, E2.3, E2.4, E3.3, E4.1, E4.2, E5.1 |
| 4 | Nov 6–19 | E4.3, E4.4, E4.5, E5.2, E5.3, E5.4, E6.1, E6.2 |
| 5 | Nov 20–Dec 3 | E7.1, E7.2, E7.3, E8.1 |
| 6 | Dec 4–17 | E8.2, E8.3 |

## Out of scope

- Cloud sync of history or memory beyond what shared workspaces already sync.
- Linux desktop control (after Windows and macOS).
- Training or fine-tuning models on a person's data. Taste is memory in the prompt, nothing more.
- Voice.

## Decisions (Brandon, 2026-10-01)

1. Milestone dates move to match the sprints: 0.11 Nov 5, 0.12 Nov 19, 0.13 Dec 17.
2. User-scope memory stays on one computer. Syncing it through the Lobstack account is a later, opt-in feature.
3. Desktop control ships behind a **Labs** switch (Settings → Labs), off by default.
