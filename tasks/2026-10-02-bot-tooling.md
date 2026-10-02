# Bot tooling: every feature, and what a bot can do with it (2026-10-02)

Brandon, after his Prospecting bot answered "I don't have access to the add_rows tool in this session … Could you add these 5 rows to the Leads table?": *"bot is being dumb about simply adding to an existing Table... Please implement ALL THE RIGHT TOOLING FOR EVERY SINGLE FEATURE FOR BOTS."*

The session-reuse cause is fixed in 555d35f. This is the rest: an inventory of what a person can do, what a bot can do, the gaps, and the decision on each.

## Where a bot's tools come from

| Source | Built in | What it gives |
|---|---|---|
| Local tools | `server/src/localTools.ts` `buildLocalTools` | memory, delegation, teammates, routines, `ask_human`, and the modules below |
| Tables | `tableTools.ts` | list, describe, query, add, **upsert**, update, delete rows; create table, add/rename/remove columns, rename/delete table |
| Routines | `routineTools.ts` (auto part) + `save_routine` in localTools | list, update (incl. pause/resume), delete, save |
| Run a routine now | **`runRoutineTool.ts` (new)** | `run_routine` |
| Skills | `skillTools.ts` | list, read, save, attach/detach on itself, delete |
| Files | `libraryTools.ts` | `list_files`, `read_file` (now with links) |
| Triggers | `triggers/tools.ts` | list, create, update (incl. on/off), delete |
| Channels | **`channelTools.ts` (new)** | `list_channels`, `read_channel`, `post_to_channel` |
| Connectors | **`connectorTools.ts` (new)** | `list_connectors` |
| Spend | **`spendTools.ts` (new)** | `my_spend` |
| Deliverables | `outputTools.ts` + `post_file` | post_document/design/slides/spreadsheet/diagram/app, add_part |
| Repository | `shellTool.ts`, `fileTools.ts`, built in `createSession` when the bot has a repo | `shell`, `edit_file`, `write_file` |
| Computer | localTools `computer_*`, only with Labs on, a driver, a person watching | screenshot, click, type, key, scroll, open app |
| Web | `packages/browser` MCP server (`toolTable.ts`), every bot | web_search, web_fetch, browser_* |
| Connectors (MCP) | `ConnectorManager.specsFor(bot.connectorIds)` | whatever each connected service exposes |
| Built-in connectors | `builtin/server.ts` | watch-only wallets, Telegram, Discord |

The prompt's new **## Your tools** section (core `toolFamilies.ts`, composed by `composeSystemPrompt`) names each family the session has and what it is for. **## This run's limits** appears when a session has fewer tools than normal.

## The matrix

| Feature (protocol family / view) | What a person can do | Bot's tools | Gap found | Decision |
|---|---|---|---|---|
| Tables (`table.*`, Tables view) | create, rename, delete; add/rename/remove columns; add/edit/delete rows; import/export CSV; share per bot | list_tables, describe_table, query_table, add_rows, update_rows, delete_rows, create_table, add_columns, update_column, remove_column, update_table, delete_table | no way to add without duplicates; paging was "use offset" with no signal of more; no share status; refusals did not say where to fix access; a taken name for create_table was a dead end | **Added** `upsert_rows` (key column, case/space/URL-insensitive match, skip or update, repeated-in-call collapse, all checked before the card). **Added** `next_offset` on query_table, `youCan` + `sharedWith` on describe_table. **Changed** every refusal to name the place: *Tables → Leads → Bots (set Prospecting to "Can read and change"), or in Prospecting's profile → Tables*. Not-shared and not-there still read the same. CSV import/export: **not added** (a bot reads and writes rows directly; a CSV is a person's file). Sharing a table: **never** (access). |
| Files (`artifact.*`, Library view, canvas) | browse, open in canvas, compare, restore, save a version, ask for a change | list_files, read_file, post_* to make a new version | could not point the person at a file | **Added** `link` (`#thread/…/…`) to list_files and read_file, and the description says to put it in the reply; the person opens it in the canvas from there. A tool that opens the canvas directly: **not added** -- the canvas contract has no bot-driven "open" event, and the contracts are frozen this round. |
| Channels and threads (`channel.*`, `thread.*`, `message.*`) | post anywhere, start threads, read any channel, mention bots | ask_teammate (here), handoff_to_bot, split_work, ask_human | could not post outside its thread, start a thread, or read a channel | **Added** `list_channels`, `read_channel` (untrusted label), `post_to_channel` (new thread or reply; channels it is a member of and its own DMs only; wakes nobody). Creating or archiving channels, changing members: **not added** (who-can-reach-whom is access). |
| Mentions and hand-offs | @mention a bot | ask_teammate, handoff_to_bot, split_work | none | existing; post_to_channel says plainly that @name in a post reaches nobody. |
| Routines (`routine.*`, Routines view) | create, edit, pause/resume, run now, delete, catch up | save_routine, list_routines, update_routine (enabled), delete_routine | no "run now" | **Added** `run_routine` (own routines only, attended only, never from a routine or trigger run; uses `Scheduler.run`). Catch-up and workflow steps: **left to the auto part**. |
| Routine allowlists | read-only "Allowed tools" in the drawer | -- | a routine learned from a read-only run could not write its results; could not even look up a table it had not listed | **Decided and implemented**: (1) `widenAllowlist` in the allowlist builder adds family siblings -- any table row tool brings add_rows, upsert_rows, update_rows; any post_ tool brings add_part; a sibling the thread tried and did not get is withheld. delete_rows and table reshaping are not siblings. (2) `LOOKUP_TOOLS` (list/describe/query tables, files, memory, history, list routines/triggers/skills/channels/connectors, read_channel, my_spend, ask_human) pass any allowlist at run time, as web reads already do. |
| Triggers (`trigger.*`, Triggers view) | create, edit, on/off, test, rotate URL/secret, delete | list_triggers, create_trigger, update_trigger (on), delete_trigger | no "run now" | **Not added**: a trigger's "run now" is `trigger.test`, a dry run the dry-run part owns. Rotating URLs or secrets: **never** (secrets). |
| Skills (`skill.*`, Skills view) | add, edit, delete, library, bind to bots | list_skills, read_skill, save_skill, attach_skill, detach_skill, delete_skill | none | existing; the prompt now tells a bot to offer attach_skill when a job keeps coming back. Binding to another bot: **never** (that bot's profile). |
| Connectors (`connector.*`, Connectors view) | browse the library, add, sign in, give to bots, test, remove | the connected services' own tools | a bot without a service could only say "I can't" | **Added** `list_connectors`: what it has (status in words), what is in the workspace but not given to it, and with `search` the exact steps to connect one in the UI's words. No settings, addresses, tokens or credential refs. Adding, signing in or giving: **never** (access, secrets). |
| Spend and clients (`spend.summary`, `runs.ledger`, Spend view, Budget, Bill to) | read spend, set budget and client | -- | could not answer "how much have you spent" | **Added** `my_spend` (own figures only: spend, runs, requests, budget, left, paused, billed to). Setting budget or client: **never** (billing). |
| Memory (`memory.*`, Memory settings) | list, add, edit, forget, restore, import/export | remember, remember_about_person, recall_memory, forget_memory, search_history | none | existing. |
| Reminders and follow-ups | -- (no such feature) | -- | no one-off reminder exists anywhere in the app | **Not added**: it needs a one-shot schedule (a store column and a scheduler change, owned by the auto part). The prompt tells bots there are no one-off reminders and to offer a routine instead. |
| History (`history.*`, `thread.rename/export`, `message.markDecision`) | search, export, rename, mark a decision | search_history | rename, mark decision | **Not added**: renaming is cosmetic; a decision is written with `remember` (kind decision). |
| Delegated jobs (`job.*`, Jobs view) | create, approve or edit a plan, review, cancel | propose_plan, plan_progress, submit_for_review; handoff_to_bot creates work for others | planning run lacked even list_tables; nothing told it the work tools come later | lookups now pass the planning allowlist; **## This run's limits** says the tools arrive with the approved plan and not to ask the person to do those steps. Deciding a plan: **never** (approval). |
| Approvals (`approval.*`, Approval inbox, phone approvals) | decide, see history | -- | -- | **Never**: a bot must not decide approvals or change policies. |
| Bots (`bot.*`, profile drawer) | create, edit, archive, sign in a browser | update its own skills only (attach/detach, always asked) | -- | **Never**: changing its own or another's access, policy or budget, archiving a bot. |
| Workspace (`workspace.*`) | rename, settings, create/switch/delete | `remember` scope workspace writes shared knowledge | -- | **Never** delete or switch a workspace. |
| Sharing and people (`share.*`, `people.*`, Sharing view) | share, invite, sync, members | -- | -- | **Never** (share the workspace, invite people). |
| AI engine and provider keys (`provider.*`) | choose engine, keys, sign in | -- | -- | **Never** (billing, keys). |
| Packs (`pack.*`) | export/import a bot pack | -- | -- | **Not added**: whole-workspace configuration import is a person's act. |
| Repository (`repo.*`, Changes panel, terminal) | add, refresh, commit, push, open a PR, network policy | shell, edit_file, write_file (bound bot only) | push / PR | **Not added**: the person reviews and commits from the Changes panel; network policy is access. |
| Terminal (`terminal.*`) | open a shell | shell (bot's own commands stream to the Bots tab) | -- | existing. |
| Browser (`browser.*`) | watch, take over, hand back | web_search, web_fetch, browser_* | asking for help is the browser part's | left to the browser part. |
| Computer (`computer.*`, Labs) | stop, resume, audit | computer_* (Labs, attended) | -- | existing. |
| Design and artifacts (`artifact.design/restore`) | read a design's palette, restore a version | post_design, read_file | -- | left to the design part. |
| Taste (`taste.*`, feedback) | keep or dismiss learned preferences | -- (learned from feedback) | -- | **Not added**: taste is what the person teaches, not what a bot writes about itself. |
| Report a problem (`report.*`) | send a report | -- | -- | **Not added**. |
| Phone (`phone.*`) | pair a phone | -- | -- | **Never** (access). |

## What no tool does, by design

Change its own or anyone's access; change approval policies or decide approvals; read secrets or keys; share the workspace or invite people; change billing, budgets or provider keys; delete the workspace or a bot. The prompt says so once (`PERSON_ONLY`) and names where the person does each.

## Never a dead end

- Every family's purpose is in the prompt, so "add these to Leads" reaches add_rows/upsert_rows.
- A restricted session's prompt names what is missing, by family, and the one thing the person can do (ask in an ordinary conversation, save the routine again from a run that used it, or approve the plan).
- Table refusals name *Tables → <table> → Bots* or *<Bot>'s profile → Tables*. An unshared table and a missing one read the same, and both offer create_table.
- Connector gaps name *Connectors → <service>* and *<Bot>'s profile → Connectors*.
