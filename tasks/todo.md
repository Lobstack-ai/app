# Lobstack as the agent operating system (approved 2026-11-22)

Plan: `claude/2026-11-22-lobstack-agent-os-plan.md` (project docs). Brandon approved it on 2026-11-22: open the app
under Apache-2.0 at Phase 5, not now; support many outside agents, so Lobstack becomes a universal harness and OS;
Hermes runs as one of them. No new screens: everything lands in places the app already has. Each phase is its own
PR(s); nothing merges without Brandon. Safety bar for every phase: 0 approvals skipped by an outside agent, 0 payments
or credential actions without a card, Undo restores every file an outside agent changed.

**Phase 0. Decide and clean** (`claude/os-phase0-readiness`, this branch). Nothing public, LICENSE unchanged.
- [x] Licence audit: npm runtime (291 packages, nothing copyleft or unknown) and dev (libvips LGPL, dev only), Rust
      crates (MPL-2.0 file-level only), installer resources, fonts (OFL-1.1). `docs/open-source/READINESS.md`.
- [x] The Copilot question: the SDK is MIT; the CLI's own licence allows unmodified redistribution inside an app and
      does not restrict our licence. Not bundled in the installer today. Fetch-on-first-use fallback designed, not
      built.
- [x] Secret scan of the full history (gitleaks plus a regex pass, all refs): 21 hits, all fixtures. Nothing to rotate.
- [x] Cleanup table: what to keep, move to a private repo, or delete before going public. Nothing moved yet.
- [x] `THIRD_PARTY_NOTICES.md` with the Hermes Agent MIT section (no files copied yet).
- [x] `scripts/oss-audit.mjs` (offline, ~0.1s), run by `verify.mjs` as phase OSS, `--quick` included.
- [ ] Brandon: the history decision (publish as is, or a fresh squashed repo) and DCO vs CLA (READINESS.md R3, C5).
- [ ] Brandon: a written OK from the one outside contributor to relicense his 5 commits (READINESS.md L2).

**Phase 1. Any agent in** (being built in parallel by another session: `claude/os-phase1-any-agent`, three stacked
PRs; not touched from this branch).
- [ ] Per-agent engine routing: a multiplexing runtime on `StartSessionSpec.botId`; the model id carries the engine
      (`acp:claude-code`), so `Bot.modelPolicy` holds it; no swap mid-run.
- [ ] The ACP outside-agent engine (`packages/runtime/src/acp.ts`, modelled on `copilot.ts`): its permission requests
      become approval cards, its tool calls become run steps.
- [ ] Outside agents (Claude Code, Codex, Hermes first; then Gemini CLI, Copilot CLI) in the existing model picker.
- [ ] Our tools to outside agents over MCP (`spec.localTools` plus connectors as a local stdio server, in ACP
      `session/new.mcpServers`).
- [ ] Checkpoints and Undo for their edits (same worktree as `server/checkpoints.ts`).
- [ ] Receipts for their usage, marked estimated or unpriced.
- [ ] Conformance tests against the official ACP SDK; the three safety tests above.

**Phase 2. Lobstack out** (other apps drive Lobstack; all off by default, localhost only).
- [ ] Runs API: `/v1/runs` with live events, steer, stop, approve/deny over the API; Hermes' event names and statuses.
- [ ] OpenAI-compatible `/v1/chat/completions`, `/v1/responses`, `/v1/capabilities`; approvals still apply.
- [ ] ACP server (Lobstack agents in Zed, JetBrains, VS Code) and the ACP registry listing.
- [ ] MCP server: read and post to channels, answer approvals.
- [ ] Contract tests for the Runs API.

**Phase 3. Move in.**
- [ ] Import from Hermes, Claude Code, Codex, Cursor and OpenClaw: instructions, skills, MCP servers, permission
      rules, into the existing Library and Skills screens.
- [ ] Full `SKILL.md` compatibility (agentskills.io, scripts and references folders) and Agent Plugins v1 packages.

**Phase 4. Deeper harness** (one PR each).
- [ ] Memory frozen per conversation (prompt cache), with a background check that proposes memories and skills for
      approval.
- [ ] Skills an agent writes go through approval; old skills are archived, never deleted.
- [ ] Smart approvals behind the Labs switch, hard floors never reach the guard (item 3 below).
- [ ] "Checked:" receipts from tool results (item 4 below).
- [ ] Background helpers that survive the turn and a restart, with depth and count limits.
- [ ] Routines: per-job skills, model, pre-run script, last result; at-most-once, stall stop, catch-up window.
- [ ] Safe places to run commands: Docker, SSH, cloud sandboxes (a setting, not a screen).
- [ ] Long conversations part 2: summarise removed turns with the Light model.

**Phase 5. Open-source launch** (the checklist is in `docs/open-source/READINESS.md` section 6).
- [ ] Apache-2.0 LICENSE and NOTICE, licence fields, README licence section.
- [ ] `THIRD_PARTY_NOTICES.md` lists every Hermes file copied; generated notices ship with the installers.
- [ ] CONTRIBUTING, SECURITY, CODE_OF_CONDUCT, trademark policy, DCO or CLA, issue templates.
- [ ] The cleanup PR, branch pruning, the final secret scan, repo settings, then public (Brandon, on the day).
- [ ] Launch post and site page.

**Phase 6. Federation.**
- [ ] Hermes gateway protocol compatibility (their published OpenRPC contract, MIT); "compatible with", never their
      name as our brand.
- [ ] A2A v1.0 in and out, with an audit log.

# Harness upgrades from Hermes Agent and Buzz (planned 2026-11-10)

Five changes, in order. Each ships on its own branch and PR; nothing merges without Brandon.

1. **Long conversations never get stuck** (`claude/compact-long-conversations`, this branch). Hermes compresses;
   we fit. Today a tool result or a transcript past the model's window fails the run, and every later turn in that
   conversation fails too (the two `it.todo` in trajectories/fuzz.test.ts).
   - [x] Shared `runtime/src/compact.ts`, pure: cap one tool result (head + tail kept, the cut said in words);
         fit a transcript to a budget in the least lossy order: old tool results first, then long old texts, then
         whole oldest turns. Never touches the system prompt or the turn in progress; tool calls stay paired with
         their results; a notice tells the model that earlier parts were removed.
   - [x] Budget: 75% of the model's window minus the tools, the system prompt and the reply. A window is learned
         from the provider's own refusal ("maximum context length is N tokens", "prompt is too long: N > M");
         128k until then.
   - [x] Both engines (BYOK, Gateway): cap in `pushToolResult`; fit before every model call, saved, so a stuck
         conversation heals on its next turn; a context refusal fits harder and asks again once, before any fallback
         (the refusal names "model", which made it fallback-worthy).
   - [x] Tests: compact.test.ts (pure), both todos made real, the 40-turn test re-asserted for a capped session.
   - Verified: typecheck; every package suite green (runtime 328, server 1905); verify --quick 116/117, the one
     failure (P3 "the socket accepts that origin") fails identically on an unchanged checkout here.
   - Later (1b): summarise the removed turns with the Light model instead of a notice; Copilot engine is untouched
     (its SDK manages its own context).
2. **Undo for files** (Hermes checkpoints; built on `claude/undo-file-changes`, notes below). Before the first file-changing call in a turn, snapshot the agent's
   workspace into a shadow git store outside it; "Undo changes" on the finished run restores it. Not a tool; the
   model never sees it. Pruned after 7 days. Desktop-control and connector actions are out of scope (not files).
3. **Risk check before asking** (Hermes smart approvals + floors). A Light-model guard rates a pending action
   (low / needs you / never), with the command stripped of comments and fenced as data; hard floors (the deny list,
   payments, credentials, "can't be undone" actions) never reach the guard. Feeds earned autonomy: low-risk
   actions of a kind the person has approved before stop asking. Behind a Labs switch with evals: 0 injected
   approvals, 0 floor bypasses.
4. **"Checked:" on finished work** (Hermes verification ledger). Record what the run actually proved (tests run
   and their result, files read back, a page loaded) from tool results, never from the model's claims; show it in
   the Simple-mode finish line. Passive: it never blocks a run or claims "all green".
5. **Approve with a reaction; answers with receipts** (Buzz). 👍 on an approval card's message approves it
   (same path as Approve, same audit "decided by"); history answers link the exact past messages they used.

# Harness upgrades from Hermes Agent and Buzz, item 2: undo for files (2026-11-10)

Branch `claude/undo-file-changes`. The plan for items 1-5 is in #283's copy of this file. Hermes checkpoints, done as
before/after snapshots per run.

- [x] `server/src/checkpoints.ts`: a hidden git store per workspace (`<workspace>/checkpoints`), one shadow index per
      working copy, refs `refs/lobstack/runs/<runId>/{before,after,undone}`. Never throws, never blocks: no git, a
      timeout or a full disk costs the run its Undo and nothing else.
- [x] Before the first `shell` / `edit_file` / `write_file` call in a run (wrapped in the orchestrator, so the model
      never sees it); again in `finishRun`. A run that changed nothing keeps nothing.
- [x] Undo puts back only that run's files; a file changed again since is left and listed; ignored files are never
      touched; commits stay (said on the card); what Undo overwrites is snapshotted first. Pruned after 7 days. RPC
      `run.undoPlan` / `run.undo`; a notice says what was undone.
- [x] UI: "Undo changes" under a finished run that could have changed a file (all three run layouts); asked, it lists
      what goes back and what stays.
- [x] Tests: checkpoints.test.ts (10, real git: binary, ignored, later runs, a person's edit, commits, prune,
      failure), undoRun.test.ts (3, through the orchestrator on the mock engine: real run, dry run, no change),
      UndoChanges.test.tsx. Looked at in the UI with fixtures (a temporary local change, not committed).
- [x] PROTOCOL_VERSION 10 → 11 (two new methods; unchanged since 0.11.25), protocolSurface.json and harness pin.
- Verified: typecheck; every suite green (server 1917, ui 1560); verify --quick 116/117, the one failure (P3 "the socket
  accepts that origin") fails identically on an unchanged checkout here.
- Not in scope: desktop control and connector actions (not files); the agent's scratch folder (no repository).

# Trajectory tests: review fixes (2026-11-07)

Branch `claude/trajectory-fixes` (#281 merged before these).

- [x] Honest helpers: taintedAutoApproved from the order of events, actedWithoutYes by the approval's new toolCallId
      link; proven with applyTaint mocked off (promises.test.ts). Noise seeds that skipped the send now redraw.
- [x] Re-offer after restart re-checks the connector (schema, fingerprint, the card's own args) and finishes the turn
      through the shared tool loop.
- [x] Cut-off edges: an unfinished stream's empty-arguments call is cut off (`stopped`); the SSE last line is flushed.
- [x] Long-conversation test asserts inside the window; the hang test asserts the MCP timeout ended it.
- Deferred: context overflow (todos), Gateway-side upstream cut-off, verify.mjs coverage of byok.ts, an injectable
  MCP call deadline.

# Reliability step 2: CI tests that protect agent behaviour (2026-11-06)

Branch `claude/trajectory-tests` on origin/main (step 1, the injection boundary, merged). Tests only, plus the two
bugs they found.

- [x] **Trajectory suite** (server src/trajectories): 13 scenarios through the orchestrator, on the mock engine or on
      the real BYOK tool loop with a scripted model and a real stdio MCP connector that logs what reaches it. Each
      asserts outcome, forbidden actions, and order only where order is the promise. README: no golden paths.
- [x] **Fuzz suite**: malformed results, connectors that hang, die or fail, context overflow and a 40-turn session,
      garbage and unknown calls against the repeat guard, streams cut off. Seeded; `FUZZ_ITERATIONS`, `FUZZ_SEED`.
- [x] **Bug: a stream that stops part-way** was stored as the whole answer (BYOK both wires, Gateway). Fixed,
      runtime streamCutOff.test.ts.
- [x] **Bug: a connector call approved after a restart** never ran ("Tool unavailable.", reported denied) on the
      Gateway and BYOK. Fixed through one `runCleared` path, runtime reofferConnector.test.ts.
- [x] **Verified**: typecheck and every suite green under the build lock. The server suite went from 174 s to 202 s
      on a 2-core machine (+28 s); the folder alone is about 16 s of test time.

## Review

Left open (todos in fuzz.test.ts): nothing cuts a tool result down or compacts a Gateway/BYOK session before it
passes the model's window, so past it every turn in that conversation fails, readably. The fuzz drives the BYOK
engine only; the Gateway shares the stream reader fix and the restart fix but not this harness.

# Injection boundary: outside content is data, never permission (2026-11-06)

Branch `claude/injection-boundary` on origin/main (0.11.25). Invisible plumbing, plus one plain line on approval cards.

- [x] **Map** every path where outside content reaches a model: connector/browser results, shell, local and Library
      files, ask_teammate / handoff / split_work, events, recalled memory, skills. Found the Copilot engine passed
      tool results through unwrapped, and ask_teammate / paid_fetch / find_paid_services were not marked untrusted.
- [x] **One wrapper** (core injection.ts `wrap`): tags tool_output, event_facts, teammate_message, saved_note;
      look-alike delimiters (spacing, case, zero-width, full-width, entities) and chat-template/role tags neutralised.
      One short standing rule in the system prompt.
- [x] **Copilot engine**: every result wrapped in the post-tool hook (connector, harness by list, SDK reading tools).
- [x] **Teammate boundary**: a colleague's words reach the receiver inside `<teammate_message trust="peer">`; runs
      started by a teammate or an event start tainted.
- [x] **Taint** (core taint.ts, orchestrator `policyFor`): after reading outside content in a turn, a send, post,
      delete, payment or typing into a site asks first over "Never ask", Allow rules, earned permissions and session
      rules; with nobody watching it waits in Approvals (review fix 4). Card: `cameAfter`, e.g. "This came after
      reading a web page." No "Always allow" offered on such a card.
- [x] **Memory**: notes saved in a tainted turn (remember, remember_about_person, episodes) are `[unverified]`: never
      in "What you have learned", workspace knowledge or the person's section; recalled only inside `<saved_note>`,
      and recalling one taints the turn.
- [x] **Tests**: core injectionBoundary.test.ts (every fixture attempt through every wrapper, the gate, memory);
      server injectionBoundary.test.ts (end to end on the mock engine, `outside:` rule); UI card line.

## Review

Typecheck and all suites green. Left open: shell is not a filesystem sandbox (an approved command can edit the app's
data dir or read its token file); channel transcript lines from other agents are labelled but not wrapped or
tainting; workflow-step and relay hand-ons carry earlier agent output untainted; Copilot's own `store_memory` built-in
bypasses our memory.

### Review fixes (independent review, 2026-11-06)

- [x] `local` is the app's own server too (Gateway, BYOK): one `isOwnServer` in taint, recall, sensitive check,
      tool trust, timeline. Server tests run the mock as `local`.
- [x] Taint per engine session, not per run; persisted with the session id (migration 57) since sessions resume
      after a restart; a new id or cleared ids start clean. Jobs: planning then work on one session stays held.
- [x] Shell and computer actions are sensitive in a tainted turn.
- [x] Unattended + tainted + sensitive: held in Approvals (run waits, notification, reason line, no "Always
      allow"), not refused. Hard stops unattended (shell, clicks) unchanged. Approvals still expire on restart,
      attended or not (`reconcileOnBoot`).
- [x] Copilot: `onPostToolUseFailure` labels failed results (SDK lets it add context only) and frees the MCP
      call; `write_bash`, `write_powershell`, `task` are outside content.
- [x] recall_memory: unverified notes go in `<saved_note>`, not under trust="app".
- [x] Look-alike tags: Cyrillic/Greek/fullwidth letters, `&lt`/`&#60` without `;`, `%3C`/`%2F`, tag
      characters and Hangul fillers.
- [x] `tool_end.notRun` (cut off, unknown, could not show, refused) never taints; #279's `argCheck: 'invalid'`
      read defensively.

- [x] Narrowed (coordinator's decision): a command's own output (shell, Copilot bash/powershell, write_*) and a
      write's own reply (send, post, delete, pay, destructive; tied to its ask by `PermissionAsk.toolCallId`,
      `isWriteReply`) do not taint. When unsure it is a read. Residual risk: `curl`/`wget` output is not taint.

# Apps & skills, Grok-style: one window to browse and add (2026-10-27)

Branch `claude/apps-skills-catalog`, on `claude/settings-redesign` (+ `claude/secrets-vault`) with
`claude/in-chat-setup` merged in (442ddba). UI/UX only: the connect/install flows and RPCs are reused;
no protocol change.

- [x] **Base**: worktree from origin/claude/settings-redesign, merge origin/claude/in-chat-setup, resolve
      (orchestrator session key, botTooling elsewhere set, fixtures, todo), commit alone; full suites green.
- [x] **State**: `state.apps` (filter, query, page) opened over the view like Settings. `setView({kind:'connectors'})`,
      `setView({kind:'skills', tab})` and `setDrawer({kind:'connector_add'})` open it (every caller keeps
      working); other views, drawers, the palette and Settings close it. `lib/appsCatalog.ts` (pure): rows,
      search, chips, recommended, sections.
- [x] **Shared connect flow**: `components/ConnectFlow.tsx` out of SetupCard's `ConnectHere` (sign-in button,
      token fields, settings fields, problem line) -- the card and the window's add sheet use one flow.
- [x] **Window** `views/apps/AppsWindow.tsx`: Settings' dialog shell (scrim, ~800x700 panel, X, Esc, focus trap,
      focus back, reduced motion); logo stack + "N connected ›"; search "Search across apps and skills" +
      "Agent templates ↗"; chips All · Skills · categories · More ⌄ (rest + kinds of work); Recommended for you;
      one section per category + Skills with View all; 2-column rows: logo, name, one pill (Add / ✓ Added / Soon).
- [x] **Add sheet** (nested dialog in the window): blurb, pending note for "Soon", ConnectFlow; on success a deep
      test, the status line, "Give it to: [agent chips]" (bot.update connectorIds / skillIds), Done.
- [x] **Pages in the window**: Connected list (status, used by, Test, open), an app's detail (Drawer's
      ConnectorEditor: status, tools, given to, settings, remove, Add another), a skill's detail (Skills.tsx pieces:
      rename, copy, remove, edit, test, history, given to), Paste a SKILL.md, Add a custom app.
- [x] **Callers**: rail (simple "Apps"/"Connect Apps", advanced "Apps & skills") replaces the Tools room; Tools
      room out of SECTIONS (menu item "Apps & skills", `go.section.tools` still opens it); palette entries;
      saveSkillFromThread opens the new skill; Connectors.tsx and the Skills page removed; Drawer's ConnectorAdd removed.
- [x] **Fixtures**: a fuller catalogue (real entries from server catalog) so the window looks like the product.
- [x] **Tests**: search, chips, recommended, add-flow states, deep links → window; old view tests updated.
- [x] **Screenshots** 1440x900@2x dark/light simple/advanced → /tmp/claude-0/apps-catalog/; iterate.
- [x] typecheck + core/server/ui green; commit; push `claude/apps-skills-catalog`.

## Review

- Replaced: the Tools room (Connectors page, Skills page with Installed/Library tabs) and Drawer's
  `ConnectorAdd` → the Apps & skills window (`views/apps/AppsWindow.tsx`, `lib/appsCatalog.ts`, `apps.css`).
  `setView({kind:'connectors'|'skills'})` and `setDrawer({kind:'connector_add'})` open it over the view;
  `go.apps` / `go.section.tools` too; saveSkillFromThread opens the new skill's page.
- Kept, moved into the window: connected list (status, used by, Test), an app's editor (Drawer `ConnectorEditor`),
  Add another, skill rename/copy/remove/edit/test/history (`SkillDetail`), paste a SKILL.md (`AddSkill`),
  custom MCP rows (Files & Custom), the "Any work" filter (More › For sales…), risk + pending notes in the sheet.
- One connect flow: `components/ConnectFlow.tsx` (from SetupCard's ConnectHere) for the in-chat card and the sheet.
- Fixtures: 46 real catalogue entries added (`client/fixtures/catalog.ts`, generated from server catalog).
- Tests: ui 1208 (was 1181 after the merge; +30 in AppsWindow.test.tsx, old view tests rewritten/removed),
  core 828, server 1690 (+4 skipped); `pnpm -r typecheck` clean. Screenshots: /tmp/claude-0/apps-catalog/.
- Not changed: server-side copy that names "Connectors"/"Skills" (out of scope); the agent drawer's Connectors
  list still opens a connector's drawer (not the window).



# Settings, Grok-style: a modal with eight parts (2026-10-27)

Branch `claude/settings-redesign`, on `claude/secrets-vault`. Brandon loves Grok Bot's settings.
UI/UX only: every setting and behaviour stays; things move, regroup and are restyled. No server,
browser or security code.

- [x] **Open/close**: Settings stops being a page and becomes a modal over the app. `store.setView({kind:'settings', tab})`
      opens it (every caller keeps working) and leaves the view underneath alone; `closeSettings()`;
      Esc, the X and the backdrop close it; ⌘, toggles; the rail's gear shows it open; the palette closes it.
- [x] **Sections + old ids**: `views/settings/sections.ts` -- 8 sections (General, AI & Usage, Memory, Permissions,
      Vault, Computer, Sharing, Updates) with line icons; `settingsSection()` maps old ids
      (engine→ai, logins→vault, runs/phone→computer, labs→general#early, about→updates) with an anchor to scroll to.
- [x] **Shell**: `SettingsDialog` -- dim backdrop, ~900x700 rounded panel, nav pill left, title right, `role=dialog`,
      `aria-modal`, labelled, focus trap, focus restored on close, reduced motion respected.
- [x] **Primitives**: Group (muted label over a rounded card), Row (name + one-line hint, control right), Switch,
      pill buttons, a compact Select pill. Scoped CSS `settings.css`, tokens only, dark + light.
- [x] **General**: Account (Lobstack: avatar, name, key; Log In / Switch / Log out), Workspace (name, bill to, logo),
      Appearance (theme dropdown), Show advanced, Conversations (keep, export), Message routing, Early features
      (desktop control, agents that learn, agent payments).
- [x] **AI & Usage**: which service answers (ProviderPanel, dense), usage meter card (Gateway balance / month spend),
      plan links (Manage plan, Top up, Spend), model routing, web search, model prices (folded).
- [x] **Memory**: About you + everything agents remember, taste, shared knowledge, memory budget -- one-line hints.
- [x] **Permissions**: "Always Ask" / "Allow without Asking" (and "Don't allow" when any) rule lists gathered from
      every agent, Add Rule opens that agent's Approvals; each agent as a row with its preset and monthly cap;
      the agent × connector map folded below.
- [x] **Vault**: one list -- filter tabs with counts (All, Logins, Keys, Cards, Bank accounts), search on the same row,
      "New item ⌄" menu in the title row (Login / Key / Card / Bank account) opening the existing forms, rows with
      icon, title, masked subtitle, chevron to edit; delete in the row behind its confirm; reveal stays in the forms.
- [x] **Computer**: Your computer (runs on, connect to a server, desktop-control apps, kill switch, record),
      Manage devices (this computer + paired phones with a dot status, pair a phone, Telegram, card wait),
      people with access, where your data lives.
- [x] **Sharing**: today's Sharing, regrouped (team, export, import).
- [x] **Updates**: Automatic Updates row where it exists, Version card with Check / Restart to update, report a problem.
- [x] **Simple mode**: model routing, prices, message routing, memory budget, server and data paths out of sight.
- [x] **Callers** to new ids; palette lists the eight (+ Early features); Rail active state.
- [x] **Tests**: old structure/copy tests updated; new: modal (dialog semantics, Esc, nav), old-id mapping,
      Vault filters/counts. `pnpm -r typecheck` + ui tests green.
- [x] **Screenshots** every section, dark/light, simple/advanced, `?fixtures=1` → /tmp/claude-0/settings-redesign/; iterate.
- [x] Commit, push `claude/settings-redesign`.

## Review


# Settings, Grok-style: a modal with eight parts (2026-10-27)

Branch `claude/settings-redesign`, on `claude/secrets-vault`. Brandon loves Grok Bot's settings.
UI/UX only: every setting and behaviour stays; things move, regroup and are restyled. No server,
browser or security code.

- [x] **Open/close**: Settings stops being a page and becomes a modal over the app. `store.setView({kind:'settings', tab})`
      opens it (every caller keeps working) and leaves the view underneath alone; `closeSettings()`;
      Esc, the X and the backdrop close it; ⌘, toggles; the rail's gear shows it open; the palette closes it.
- [x] **Sections + old ids**: `views/settings/sections.ts` -- 8 sections (General, AI & Usage, Memory, Permissions,
      Vault, Computer, Sharing, Updates) with line icons; `settingsSection()` maps old ids
      (engine→ai, logins→vault, runs/phone→computer, labs→general#early, about→updates) with an anchor to scroll to.
- [x] **Shell**: `SettingsDialog` -- dim backdrop, ~900x700 rounded panel, nav pill left, title right, `role=dialog`,
      `aria-modal`, labelled, focus trap, focus restored on close, reduced motion respected.
- [x] **Primitives**: Group (muted label over a rounded card), Row (name + one-line hint, control right), Switch,
      pill buttons, a compact Select pill. Scoped CSS `settings.css`, tokens only, dark + light.
- [x] **General**: Account (Lobstack: avatar, name, key; Log In / Switch / Log out), Workspace (name, bill to, logo),
      Appearance (theme dropdown), Show advanced, Conversations (keep, export), Message routing, Early features
      (desktop control, agents that learn, agent payments).
- [x] **AI & Usage**: which service answers (ProviderPanel, dense), usage meter card (Gateway balance / month spend),
      plan links (Manage plan, Top up, Spend), model routing, web search, model prices (folded).
- [x] **Memory**: About you + everything agents remember, taste, shared knowledge, memory budget -- one-line hints.
- [x] **Permissions**: "Always Ask" / "Allow without Asking" (and "Don't allow" when any) rule lists gathered from
      every agent, Add Rule opens that agent's Approvals; each agent as a row with its preset and monthly cap;
      the agent × connector map folded below.
- [x] **Vault**: one list -- filter tabs with counts (All, Logins, Keys, Cards, Bank accounts), search on the same row,
      "New item ⌄" menu in the title row (Login / Key / Card / Bank account) opening the existing forms, rows with
      icon, title, masked subtitle, chevron to edit; delete in the row behind its confirm; reveal stays in the forms.
- [x] **Computer**: Your computer (runs on, connect to a server, desktop-control apps, kill switch, record),
      Manage devices (this computer + paired phones with a dot status, pair a phone, Telegram, card wait),
      people with access, where your data lives.
- [x] **Sharing**: today's Sharing, regrouped (team, export, import).
- [x] **Updates**: Automatic Updates row where it exists, Version card with Check / Restart to update, report a problem.
- [x] **Simple mode**: model routing, prices, message routing, memory budget, server and data paths out of sight.
- [x] **Callers** to new ids; palette lists the eight (+ Early features); Rail active state.
- [x] **Tests**: old structure/copy tests updated; new: modal (dialog semantics, Esc, nav), old-id mapping,
      Vault filters/counts. `pnpm -r typecheck` + ui tests green.
- [x] **Screenshots** every section, dark/light, simple/advanced, `?fixtures=1` → /tmp/claude-0/settings-redesign/; iterate.
- [x] Commit, push `claude/settings-redesign`.

## Review

- Section map: general→General; engine→AI & Usage; memory→Memory; permissions→Permissions;
  logins (Passwords & keys)→Vault; runs→Computer; phone→Computer › Manage devices (#sx-devices);
  sharing→Sharing; labs→General › Early features (#sx-early), desktop-control apps/stop/record in
  Computer › Desktop control; about→Updates. `settingsOpenFor` in lib/settingsSections.ts.
- Settings is `state.settings`, not a view: `setView({kind:'settings'})` opens it over the current
  view; any other `setView`, an agent drawer, or the palette closes it.
- Simple mode hides model routing, model prices, message routing, memory budget, the server
  connect and "Where your data lives".
- Not placed: no automatic-updates switch exists, so none was added; "Restart to update" stays
  "Check for updates" + "Close and reopen" (no relaunch API). Server-side strings still say
  "Settings › AI Account", "Passwords & keys" and "Labs" (server code was out of scope).
- Tests: 1173 ui tests green (was 1158), `pnpm -r typecheck` clean. Screenshots in
  /tmp/claude-0/settings-redesign/.


# Passwords & keys: API keys, cards and bank accounts in the vault (2026-10-27)

Branch `claude/secrets-vault`. Brandon: agents handle any credential like Grok Bot -- one short
line and a secure form card in the chat, stored encrypted, the run carries on, and the model never
sees a value. Built on the logins vault (PR #241). Not touching connectorTools/skillTools.

- [x] **Core** `credentials.ts`: SavedSecret / SavedCard / SavedBankAccount (no values), inputs,
      SecureRequest (secret | card | bank), secret-name rule, card brand + Luhn + expiry, last 4,
      checkout detail builder/parser, `checkout:` target, `checkoutPolicy`, `secretsInCommand`
- [x] **Protocol 7**: secret.*, card.*, bank.* (list/save/remove/reveal), secure.requests/submit/skip/cvc;
      events `secure.requests`, `credentials.changed`; protocolSurface.json, harness.test
- [x] **Server vault** `credentials.ts`: `credentials.json` metadata (owner-only file), values in the
      vault under `secret:/card:/bank:<id>`, per-person ownership like logins, reveal owner-only,
      grants per agent, first use per agent, requests that wait (one per need per run, unattended refused),
      CVC held in memory for one fill only, never persisted
- [x] **redact**: short saved values (4-7 chars) matched on word boundaries; Luhn-valid card numbers
- [x] **Keys tools** `secretTools.ts`: list_secrets (names + descriptions), request_secret (card in chat,
      waits, returns only `$NAME`, grants the asking agent)
- [x] **Injection**: granted secrets into the env of `shell` commands (at execution) and the agent's
      stdio connector processes (not the browser); values scrubbed from command output; the shell
      card names the saved keys a command can read, marked the first time per agent
- [x] **Browser** `checkout.ts` (pure): https + exact host pinning, no IPs, page total reader;
      page script to mark card/bank fields; session `inspectCheckout` / `fillPayment` (top frame +
      known processor frames, host re-checked before each field, never presses pay, values masked);
      live socket `inspect` / `fillpay`
- [x] **Checkout tools** `checkoutTools.ts`: list_payment_methods, request_payment_method,
      fill_payment (kind `payment`, target `checkout:<card|bank>:<id>`; card from the page's real host
      and total; handler re-checks host against the approved card; fails closed without a card)
- [x] **Policy**: a checkout fill always asks -- no session rule, no Allow rule, no earned permission,
      never "always allow" (decideApproval refuses it), never unattended, never from a phone
- [x] **Prompt**: "What you can do here" names saved keys; tool family; browser-help wording
- [x] **UI**: Settings › Passwords & keys (tab id kept `logins`): Logins, Keys, Cards, Bank accounts;
      add/edit/delete; Reveal behind a confirm, owner only; numbers masked to last 4; agent ticks on a key;
      Keys in the agent's drawer; in-chat secure form cards for key/card/bank; checkout approval card
      (merchant host, both amounts when they differ, last 4, CVC box when the page asks)
- [x] **Fixtures**: key request, key used in a command, card saved, checkout approval, Settings sections
- [x] **Tests**: core, server, browser, ui as listed in the brief; all existing green
- [x] **Screens**: dark + light of every card and section into /tmp/claude-0/secrets-vault/
- [x] **Commit + push** `claude/secrets-vault`

## Decisions worth knowing

- **No CVC is stored** (as asked). The checkout card shows a security code box only when the page has one;
  the code goes to the daemon (`secure.cvc`), is held in memory for that one fill (5 min max) and is gone.
  Left empty, the fill leaves the box for the person.
- **Approval kind stays `payment`**, target `checkout:<card|bank>:<id>`. The gate answers it before the
  wallet's spending rules, so no allowance can auto-approve a card. `decideApproval` refuses
  `approve_for_session` on every `payment`; phones already refuse money.
- **Card fields inside a processor's frame** (Stripe, Braintree, Adyen, a short list) are filled; any other
  frame never is. Bank details go into the top page only.
- **Keys are injected into every granted agent's commands, not only ones naming `$KEY`**, so scripts that
  read the env work. The card names the keys the command writes, plus each key's first use by that agent.
- **Copilot engine:** its built-in shell is the SDK's; keys reach our `shell` tool and stdio connectors only.
- **Screenshots paint over filled card boxes** (and any `cc-*` field): a number in a text box is pixels the
  model would otherwise read.

## Review

Typecheck clean; core 825, browser 215 (+ real-Chromium checkout fills), server 1659, store 129, runtime 243,
ui 1156 tests green. Screens in /tmp/claude-0/secrets-vault/.

---

# In-chat setup: apps and skills the agent asks for, done in the card (2026-10-27)

Branch `claude/in-chat-setup`. Brandon wants Grok-Bot seamlessness: when a job needs an app
(connector) or a skill, the agent says one short line and shows a card; the person finishes it
right there; the run carries on by itself. The agent only *requests* -- the person's click is
what connects or grants.

Shape: both are `setup` approvals (setupTools.ts pattern), so no new RPC. The card is the
approval rendered differently: connect flows reuse ConnectorSignIn / ConnectorFields /
`connector.add`; the yes is `approval.decide`; the handler ticks the connector (or installs and
binds the skill) and sets `toolsChanged`, so the orchestrator reopens the session and continues.

- [x] Server: `request_connector` (service, reason) in setupTools.ts
  - [x] grant: workspace has it, agent doesn't -> "Give <Agent> access to <App>"; yes ticks it
  - [x] connect: not in workspace -> card connects inline; yes ticks the new connector
  - [x] requested / not offered / unknown -> no card, plain reason back to the model
  - [x] one card per service per run; declined in this thread is not asked again; a no in
        this run stops further suggestions; unattended refused per call
  - [x] result carries names only (no token, no field value, no config)
- [x] `list_connectors`: point at request_connector instead of person steps (when it can ask)
- [x] Skills: `search` on list_skills; attach_skill joins the setup rules (once per run,
      decline remembered, unattended refused) and reopens the run with the skill loaded
- [x] Prompt: proactive rule (needed OR clearly saves steps; at most one per run; never after a
      no; one short line + the card; no menus); capabilities line; tool families
- [x] UI: SetupCards (connect / give access / skill) in the thread and the inbox, the
      SecureForm look; simple-mode words; dark + light; no red; gold only on approved
- [x] Fixtures: a scene with connect (waiting -> signed in -> continued), give access, skill
- [x] Tests: server (three outcomes, once per run, decline remembered, unattended, no secret
      in results); ui (cards, simple and advanced); all existing green
- [x] Screenshots dark + light of each state -> /tmp/claude-0/in-chat-setup/
- [x] Commit in logical commits, push claude/in-chat-setup

## Review (2026-10-27)

- No new RPC, no PROTOCOL_VERSION bump: the card is the setup approval (`approval.decide`), connecting is
  `connector.signIn` / `connector.add`, and the server's handler does the ticking.
- Tests: server +18 (inChatSetup.test.ts, including four end-to-end runs on the mock engine), ui +7
  (SetupCard.test.tsx); core 815, server 1656, ui 1153 all green; `pnpm -r typecheck` clean.
- Screenshots: /tmp/claude-0/in-chat-setup/ (advanced and simple, dark and light).

# Agents as plugins: connectors, skills, schedules (2026-10-20)

Branch `claude/agent-plugins`. Approved plan (Brandon, 2026-10-20): explain the pending
connectors, categorise the catalogue by what each connector is FOR and the most it can do, add
the connectors the site's agents need, and make every agent template a whole agent -- tools,
skills, schedule and what it asks -- ready to run from the create screen.

- [x] Probe and register the fifth batch (docs/connector-probe.md): 14 added, 3 waiting, Taplio left out
- [x] Catalogue fields: `useCases`, `risk`, `tier`, `blocker` (on every pending entry), `people` shelf
- [x] `publishes` enforced like money: asks on Never ask, no "always allow", never earned, refused unattended
- [x] Connectors screen: who a pending connector waits on; the two enforced risks on the card; filter by kind of work
- [x] Seven skills the site's agents promised: channel-adapt-post, utm-link-set, distribution-receipt,
      engagement-report, payout-reconciliation, playbook-redline-check, community-reply-draft
- [x] Every template: `moreConnectorKinds`, `department`, `schedule` (17), `startsOn`, `alwaysAsks`
- [x] Eight new agents: Launch Distributor, Growth analyst, Pipeline, Help Desk, Community, Ledger,
      People Ops, Counsel; a `team` group
- [x] Create screen builds the whole agent: installs the template's library skills, attaches the
      connected connectors it names, makes its schedule a routine
- [x] export-catalogs: connector use cases / risk / tier / blocker, and the agents, for the site
- [x] Verify: typecheck, tests, verify.mjs

## Decisions worth knowing

- **`publishes` is enforced, `messages` is a label.** Making every Slack or Telegram post ask would
  break routines people already run on Never ask; a public post is the one that cannot come back.
  This does tighten ClimbX, Webflow and Higgsfield for anyone on Never ask or running them on a
  schedule: their changes now always ask, and a scheduled run cannot make them.
- **Every template schedule runs as one step on ask-on-write, whatever the agent is set to.** On
  `ask_always` a scheduled run refuses even reads (Ops, On call and Collections could never run on
  their own); on `auto` it would reply, label and close with nobody watching. Ask-on-write unattended
  reads and posts its findings and refuses every change, which is what the box says. (Caught in
  review: the first cut only set the step policy for ask-always templates.)
- **A publish can be approved from a paired phone; money cannot.** Approving a launch post on the
  go is the point of phone approvals, and a person still decides each one. Earned-permission records
  read "publishes" from the catalogue, so an approval asked before this change cannot earn one.
- **Skill cap: three for Launch Distributor, two for everyone else** (templates.test.ts says why).
- **No new "Distribution ledger" connector.** The workspace tables (`create_table`, `upsert_rows`)
  already are one; `distribution-receipt` writes to a table called Distribution.

## Review

Typecheck clean on every package; core, server and ui tests green (counts in the PR). The probe is
real; a person's sign-in on each new connector is still the proof it works end to end. The create
screen was checked by tests, not clicked through: the app was not run here.

---

# Search providers and human checks (2026-10-20)

Branch `claude/search-and-human-checks`. Brandon: agents' searches and reads keep
hitting "verify you are human" walls (DuckDuckGo, Cloudflare on clutch.co).
Hard rule: no CAPTCHA solving, no bypass, no stealth or fingerprint or UA
spoofing, no solver services. Avoid triggering checks legitimately; hand real
ones to the person.

- [x] **1** `web_search` order: own Brave / Tavily key (vault `search:brave|tavily`,
  Settings › Engine › Web search) → Lobstack API search whenever signed in, any
  engine → the agent's browser (DuckDuckGo, Bing). 402/429/503/502/504/401 and
  every Gateway `error_code` fall through once, rest that provider (Retry-After
  honoured), never retry. Provider and cost on every result (text + `_meta`).
- [x] **2** `web_fetch` reads plainly first; renders in the agent's browser only
  when refused (401/403/429/503, challenge page) or script-built; public-only
  on every navigation of the fallback.
- [x] **3** Challenge detection (`browser/src/challenge.ts`, saved fixtures);
  pause the call, show the page (pane + real window where there is a screen),
  Needs You card with Continue / Take Over / Skip; unattended → error at once +
  note in Home › Needs you; a host not passed is left alone 10 min.
- [x] **4** Same per-agent profile (`default--<botId>`) for the check and after;
  headed relaunch on the same profile; `.lobstack-show-window` marker keeps it
  headed once a check was passed in a window.
- [x] **5** One search at a time per agent, jittered spacing per engine, 10-min
  cache, one reused reader tab.
- [x] Verify: `pnpm -r run typecheck`, `pnpm test`, `pnpm --filter @harness/ui build`,
  `node scripts/verify.mjs --phase=shell`, `node scripts/check-versions.mjs`.

## Review

- PROTOCOL_VERSION 3 → 4 (five new methods). A 0.11.17 window will refuse a
  new daemon and say restart, which is the designed behaviour.
- Not verifiable on Linux CI: the headed window for a check on Windows/macOS,
  and whether the Copilot CLI honours the per-server `timeout` for a long call.
- cf_clearance is tied to the browser that passed it; a headless agent may be
  asked again, which is why the profile stays headed after a pass.

# Security fixes (2026-10-17)

Branch `claude/sec-desktop`. From the independent review of the desktop app;
one commit per finding. D4 (wallet keys sharing the vault) is deferred to a
later redesign -- only D8's entry format touches wallets, and a test proves
they still decrypt.

- [x] **D1** daemon socket: per-launch 256-bit token from the shell, required on every connection
- [x] **D2** vault key off the environment; clean env for the Playwright installer; `--disable-sigusr1`
- [x] **D3** re-key the vault under a keychain-only key, delete `vault.key`, show the key source
- [x] **D5** `provider.set`: admin only, https (or loopback http), key bound to its host
- [x] **D6** "Open in its own app": extension allowlist, mark-of-the-web / quarantine
- [x] **D7** data dir 0700; Chromium on the OS keychain for new profiles
- [x] **D8** vault entries v2: version, AAD `v2|ref`, logged auth failures, atomic writes
- [x] Verify: `pnpm -r run typecheck`, `pnpm -r run test`, `node scripts/verify.mjs`, `cargo check` + `cargo test`

## Plan

**One channel for the shell's secrets (D1, D2).** The shell writes ONE line of
JSON -- `{"v":1,"token":"…","vaultKeys":[{"key":"…","from":"keychain"}]}` -- to
the daemon's stdin and closes it. It sets `HARNESS_SECRETS=stdin` (not a
secret) so the daemon knows to read it, with a timeout. Why stdin: it is the
one channel that works the same on Windows, macOS and Linux with
`std::process::Command`, is readable only by the child, appears in no
`/proc/<pid>/environ` or `ps e`, and is gone once read. An inherited fd is
POSIX-only; a 0600 file is a file on disk with a window. The daemon scrubs
`HARNESS_VAULT_KEY` and `HARNESS_TOKEN` from `process.env` before anything can
spawn.

**D1 detail.**
- `wsServer`: token required on every connection, loopback included, compared
  in constant time (`sameToken`). Origin stays as a second gate (a browser at an
  unknown origin is refused even with a token). The token may arrive as the
  subprotocol `auth.<token>` beside `lobstack.v1`; the server echoes only
  `lobstack.v1`. Query `?token=`, `X-Harness-Token` and `Bearer` still accepted
  (remote/shared-server and non-browser clients); the UI prefers the header.
- Dev mode (`--dev` or `HARNESS_DEV=1`; the server's `pnpm dev`/`pnpm daemon`
  script passes `--dev`, the debug-build shell sets `HARNESS_DEV=1`): the
  5173/4173 origins are allowed and, on loopback only, a known origin is still
  enough without a token -- today's behaviour, for development only. Never off
  loopback.
- Shell: `daemon_info` gains `token` (only for a daemon it spawned, or the
  stored remote token) instead of gluing `?token=` onto the URL.
- UI: `Connection` sends `['lobstack.v1', 'auth.<token>']`; a `?token=` in the
  page URL (docker/served UI) is moved to the header when it is header-safe.
  `probeDaemon` likewise.
- Scripts that serve the UI from a loopback daemon without a token
  (record-flows, record-film, shoot-controls, run-web.ps1, smoke) pass `--dev`;
  verify P3 / packaged pass a token and assert refusal without one.

**D2 detail.** Vault keys over stdin (above). `browserEngine.run` spawns with
`cleanEnv()` + `PLAYWRIGHT_BROWSERS_PATH`. Packaged node gets
`--disable-sigusr1`; `package-daemon.mjs` refuses a Node older than 22.14 (the
flag's floor) so a build can never ship a runtime that refuses to start.

**D3 + D8 detail (one vault design).**
- Entries become `{v:2, kid, iv, tag, data}`, AES-256-GCM with AAD `v2|<ref>`;
  `kid` = 16 hex of SHA-256 over a label and the key. The file's outer
  `version` stays 1 so an older build reading it does not discard the file.
- The daemon is given an ordered list of candidate keys (preferred first) and
  adds the `vault.key` file's key itself. At open, every entry not already v2
  under the preferred key is decrypted with whichever candidate opens it and
  re-encrypted under the preferred key; written via temp file + fsync + rename,
  0600. Undecryptable entries are left untouched and logged (ref only).
- Shell: a NEW keychain account `vault-key-v2`, minted once, kept only if the
  write reads back equal. Preferred = that key; the old `vault-key` account and
  any key file are passed as candidates so nothing is stranded.
- Once the vault is under a keychain key that differs from the file's, the file
  is overwritten and unlinked. Keychain failure still starts the app on the
  file key.
- `storage.vaultKeySource: 'keychain' | 'file'` in bootstrap; Settings says
  which, honestly. Connector/wallet/repo copy changes from "credential store"
  to "encrypted on this computer".
- Downgrade: an older build cannot read v2 entries; people re-enter keys. See
  release-notes draft below.

**D5.** `requireAdmin`; base URL must be https or http on
127.0.0.1/localhost/[::1] (Ollama/LM Studio keep working); a stored key is bound
to the origin it was saved for -- changing the origin without a new key in the
same call is refused.

**D6.** Rust allowlist (pdf, images minus svg, audio/video, csv, txt, md, json,
docx/xlsx/pptx); html/svg (scripts in a browser) and macro formats refused with
a sentence pointing at Save As. Windows-reserved characters stripped from the
name. Zone.Identifier ZoneId=3 on Windows; `com.apple.quarantine` on macOS. On
Linux the scratch dir is per-user 0700 (it was a shared `/tmp` directory).

**D7.** `mkdir` 0700 + `chmod` the data dir at startup (POSIX). NOT a global
`umask(0o077)` -- see review. Chromium: drop `--use-mock-keychain` /
`--password-store=basic` for NEW profiles on macOS and Linux (marker file in the
profile), and on Linux only with a session bus; existing profiles keep their
format so nobody is signed out.

### Release notes draft (next version)

- The desktop app's connection to its own background service now needs a
  secret that changes every launch. Other programs on your computer can no
  longer drive it.
- Saved keys are re-encrypted under a new key kept only in your system
  keychain, and the old key file is deleted. **If you install an older version
  afterwards, it cannot read them: sign in and re-enter connector keys.**
- Settings says whether your keys are protected by the system keychain or by a
  file.

## Review

All seven items landed, one commit each (D3 and D8 share one: they are one
vault rewrite), plus two Gateway items from the review. Proved by:
`pnpm -r run typecheck`; package suites (server 92 files, ui 103, core 51,
runtime 11, browser 11 -- all green); `cargo test --lib` (15 Rust tests) and
`cargo check --tests` on Linux with webkit2gtk installed; the
mark-of-the-web code compiled for windows-msvc and apple-darwin in isolation;
`node scripts/verify.mjs`: 149 passed, 18 failed -- all 18 are P2 lines gated on
`pnpm --filter @harness/server test --reporter=verbose`, which pnpm 10.28 rejects
(`--reporter` is pnpm's own flag); broken before this branch too. The same suite
run as `vitest run --reporter=verbose` passes (93 files, 1537 tests) with every
marker P2 greps for. Every new D1-D8 verify check passes.

Deviations from the brief, and why:
- **No global `umask(0o077)`** (D7): bots' commands inherit it; a 0700 data
  dir protects every file under it without that side effect.
- **Daemon dies with the shell via stdin EOF** (D1): a daemon outliving the
  shell would hold 8787 with a token no new window knows.
- **Keychain for Chromium only on new profiles** (D7): converting an existing
  profile signs the person out of every site.
- **Key bound to host is stored in provider.json** (D5), not the vault: it is
  not secret, and a vault entry's shape is read by older code.
- Not verified here: Windows/macOS runtime behaviour of the shell (keychain,
  Zone.Identifier, quarantine, stdin EOF on Windows job objects).

---

# Lob Bot — capability roadmap

**Written 2026-09-21.** Supersedes the multi-workspace plan, now at
`tasks/2026-09-multi-workspace.md` (complete, zero open items).

The goal: an AI teammate you message in a channel that can actually build
software, and that you can let run because you can see and stop it.

---

## Where we actually are

**Updated 2026-09-22 — Milestone 1 shipped (`f9910fd`, `377bfed`, this doc's own
reconciliation).** The table below is the 2026-09-21 snapshot, kept for
history; see "Where M1 leaves us" just under it for what is true today.

What exists is a well-built multi-agent chat harness. Slack shape, four engines,
15 connectors, an approval gate that is better thought through than anything
comparable, cron routines whose tool allowlists are distilled only from calls
that succeeded *with a human watching*, per-bot budget caps, crash-resume via
`runtimeSessionId`.

What did not exist yet, as of 2026-09-21, was the layer that makes it a teammate
rather than a chat app:

| Gap (2026-09-21) | Detail | Status |
|---|---|---|
| **No execution** | No shell, no sandbox, no container, no process spawn. Three of four engines physically cannot run a command. | **Closed** — `shellTool.ts`, M1.3 |
| **No repo** | No clone, no checkout, no worktree, no git anywhere in the codebase. `workingDirectory` is an empty scratch dir at `dataDir/work`. | **Closed** — `git.ts`, M1.1/M1.2 |
| **No feedback loop** | A bot can write a file and hope. It cannot run the tests, read the failure and try again. | **Closed** — shell + worktree + rendered output, M1.3/M1.6 |
| **Memory is a notepad** | `profileMd` plus append-only one-liners from `remember`. No retrieval, no codebase understanding. | Open — M2 |
| **Autonomy is cron-only** | Nothing can deliver an event. A bot cannot react to a failing CI run, a new issue, or a pushed commit. | **Closed** — `events.ts`, M3.1–M3.4 |

### Where M1 leaves us

A bot can be given a repository (Repositories screen or `repo.add`), gets a
private worktree per thread, runs shell commands in it with output rendered
like a terminal — not JSON — and opens the PR through the `github` connector,
which is read-only by default so the worktree-and-shell path is the one
supported way to change a repo. Unattended runs cannot shell unless a routine's
allowlist already names the exact command, distilled only from a call that
succeeded with a human watching. None of that is a sandbox: a command reaches
the network exactly as the signed-in user does, and the tool description says
so. The remaining coding-teammate gaps are M2 (self-improvement / repo
knowledge) and M3 (reacting to events instead of waiting to be messaged).

Today's nearest thing to a coding teammate, as of 2026-09-21: a bot with the
`github` connector that can triage issues, read files through the API, push a
single file blind and open a PR — all untested, because there was nowhere to
test. **As of M1, this is superseded**: a bot can clone a repo, branch, edit,
run the real test suite, read a real failure, retry, and only then open the PR.

---

## The competitive fact we have to design around

**Hermes Agent** (Nous Research, MIT, February 2026) already ships what this
roadmap would build: Local Terminal, Docker, SSH and cloud execution backends,
40+ built-in skills, parallel sub-agents, persistent memory, and bridges to five
chat platforms. It is free and open source.

**We will not win on capability count.** A solo hacker will use Hermes and should.

### The wedge

Hermes gives you an autonomous agent with terminal access and forty skills —
power without governance. Lob Bot's entire architecture *is* governance, and it
is already built:

- approval policies that understand unattended runs (the unattended check runs
  **before** the remembered-rules check — "a rule granted at 2pm with a human
  watching is not standing authority to act unreviewed at 6am");
- `readOnly` determined by the runtime, never guessed from a tool name;
- "always allow" is session-scoped in memory; the engine never receives standing
  approval;
- routine allowlists built only from `call.ok === true`;
- typed refusals with depth, cooldown and fan-out caps;
- per-bot monthly budget caps;
- `costBasis: 'metered' | 'estimated' | 'unpriced'` — it refuses to guess a price.

**The pitch, in one line:**

> **Every action a bot takes is attributable, approvable and priced.**

Nobody else has all three. That is the sentence the roadmap has to keep true as
capability grows — a coding agent with a shell is exactly where governance stops
being a nice-to-have.

---

## Milestone 1 — Close the loop · the whole product in one demo

**The demo that sells it:** give a bot a repo and an issue. It makes a branch,
edits code, runs the tests, sees them fail, fixes, sees them pass, opens a PR —
and every command it ran is in the thread with an approval card next to it.

Everything below exists to make that one demo real.

- [x] **M1.1 — Repo binding.** A bot (or a channel) can be pointed at a git repo.
      Clone to `dataDir/repos/<slug>`. Credentials from the existing vault.
      Shipped in `f9910fd` — `repo` table, `bot.repo_id`, token carried on the
      clone URL and stripped straight back out with `remote set-url`.
- [x] **M1.2 — Per-thread worktree.** `git worktree` per thread at
      `dataDir/repos/<slug>/wt/<threadId>`. A thread is already the unit of work;
      this makes two concurrent tasks impossible to collide. Reaped with the
      thread. Shipped in `f9910fd`, verified with two threads genuinely
      isolated in a real (not mocked) git repository.
- [x] **M1.3 — A first-class `shell` local tool.** Sixth entry in
      `localTools.ts`, alongside `remember`/`ask_teammate`/`handoff_to_bot`/
      `save_routine`/`ask_human`. Shipped in `f9910fd`.

      **The gate is already built.** `ApprovalKind` includes `'shell'`
      (`core/src/domain.ts:376`) and `copilot.ts:245` already maps and renders a
      shell approval — today only the Copilot CLI can trigger it, and only on
      one engine. A local `shell` tool makes it available on all four and needs
      no new approval UI.

      Non-negotiable constraints, and these are the product — **all shipped
      and covered by `shell.test.ts`**:
      - `cwd` **locked** to the thread's worktree — enforced, not requested.
      - Never `readOnly`, so `ask_on_write` (the default) always stops on it.
      - Under `unattended`, denied unless the routine's allowlist names it —
        which `distilRoutine` only grants for a command that already succeeded
        with a human watching.
      - Timeout and output cap per call, killed by process group so a
        grandchild cannot outlive the timeout (see `tasks/lessons.md`).
      - Network policy per repo, defaulting to deny. **This line was ticked for
        weeks and had not shipped.** `netjail.ts` was complete and well tested --
        including the `curl --noproxy '*'` bypass case -- and `orchestrator.ts`
        never passed `allowNetwork`, so there was no egress allowlist on any
        platform, Linux included. Wired up 2026-09-27, and NOT by reusing
        `DomainPolicy` as this said: it normalises the port away, which is right
        for a browser and wrong for a shell, where `github.com` alone would permit
        ssh and mail out of the same name.
- [x] **M1.4 — Let shell do git for now.** No typed git tool in v1: the approval
      card showing `git push origin feat/x` is more legible than a `git` tool
      with a `push` argument. Decided; revisit if the cards get noisy.
- [x] **M1.5 — PR via the existing `github` connector.** `create_pull_request`
      already works. The github recipe had **no read-only flag** unlike
      `gitlab` and `mongodb` — resolved 2026-09-22: GitHub now takes the same
      `writes` field (default read-only) and, since
      `@modelcontextprotocol/server-github` has no read-only mode of its own,
      the recipe restricts `spec.tools` to a hand-picked read-only allowlist
      instead. A bot's own worktree-and-shell path is now the one write path to
      a repo unless someone opts a connector back into writes explicitly.
      See `packages/server/src/connectors/manager.ts` and its tests.
- [x] **M1.6 — Render command output well.** A failing test run is the most
      important thing a bot will ever show a human. Collapsed by default,
      monospace, exit code visible, no truncation of the failure itself.
      Shipped in `377bfed`, plus the Repositories screen and a repo picker on
      the bot profile that M1.1–1.3 had left RPC-only.

**Done when:** the demo above runs end to end on a real repo, unattended runs
cannot shell without an explicit allowlist, and a worktree cannot be escaped.
**All three hold as of `377bfed`** — 797 tests passing, `verify.mjs --quick`
green. Milestone 1 is complete pending the still-open M5 (signing, a real
stranger's install) that gates anyone outside this machine running the demo.

---

## Milestone 2 — It gets better at things it has already done

Hermes' self-improvement is: when it solves something hard, it writes a reusable
skill document. **Lob Bot already has two thirds of that mechanism.**
`distilRoutine` turns a successful thread into a reusable routine — with no
model call, taking the human turns as the instruction and the succeeded calls as
the allowlist.

- [x] **M2.1 — `distilSkill`.** Same mechanism, different output: a thread
      becomes a `SKILL.md` the bot loads on future turns. Skills parsing and
      prompt-folding already exist (`composeSystemPrompt`).
- [x] **M2.2 — Suggest it.** After a run that took many steps and succeeded,
      offer "save this as a skill" in the thread. The user edits the markdown
      before it is saved — it stays a document a person can read, which is the
      reason `profileMd` is markdown and "deliberately not a hidden vector
      store."
      Shipped in `e850362`: `shouldSuggestSkill` in
      `packages/core/src/skill-hint.ts` holds the gate at four distinct tool
      steps, the card renders from `Thread.tsx`, and `thread.dismissSkillHint`
      and `skill.saveFromThread` are live RPC methods. One clause of the item
      above did not land, and is M2.4 rather than a tick: the person names the
      skill in the card, and the distilled body is stored unedited.
- [ ] **M2.3 — Repo knowledge.** A per-repo `knowledge.md` a bot appends to when
      it learns something durable about the codebase (how to run the tests, where
      the migrations live). Still a file a human can read and correct.
- [x] **M2.4 — Edit a skill's body in place.** The Skills screen renders
      `skill.body` as a read-only `<pre>`, and the only way to change one is to
      copy the SKILL.md out, edit it, and paste it back so `upsert` replaces it
      by slug. That round trip is what M2.2 meant by the user editing the
      markdown, and the reason it matters is the same one: a memory nobody can
      correct is a hidden vector store with extra steps.

Explicitly **not** doing: embeddings, a vector store, RAG. The product's memory
being legible and editable is a differentiator, not a limitation.

---

## Milestone 3 — It reacts to the world

This is the step that turns a chat app into a teammate: today a bot only moves
when a human messages it, another bot asks it, or cron fires.

- [x] **M3.1 — An inbound event route** on the daemon's HTTP server, which today
      serves only `/healthz`, `/readyz`, `/attachments/<sha256>`, `/voice/*` and
      the static UI.
- [x] **M3.2 — Events map to declared triggers, never to free-form prompts.**
      A GitHub webhook body is **untrusted input**. The existing rule — *"prose
      does not dispatch, whatever names are in it"* — is exactly the right
      instinct and must extend here: an event matches a trigger the user
      configured, which carries its own tool allowlist and its own unattended
      semantics. An inbound payload must never become a prompt that can ask for
      tools.
- [x] **M3.3 — First three triggers:** CI run failed, issue assigned to the bot,
      PR review requested. These are the ones that make it feel alive.
- [x] **M3.4 — Rate limit and budget-check the ingress** before anything runs.
      The per-bot `budgetUsd` cap already exists; an event storm must hit it.

---

## Milestone 4 — It scales out

- [ ] **M4.1 — Parallel workers.** A bot splits a task across N sub-bots.
      `handoff_to_bot`, depth caps and fan-out slots already exist; what is
      missing is a bot spawning several and waiting on all of them.
- [ ] **M4.2 — Surface the fan-out in the thread** so a human watching sees four
      workers and four results, not silence then an answer.

---

## Milestone 5 — It can be installed by a stranger

Unglamorous and blocking. None of the above matters if the installer warns.

- [ ] **M5.1 — Windows code signing certificate.** SmartScreen warns today. The
      release workflow already skips signing cleanly when the secret is absent.
- [ ] **M5.2 — macOS Developer ID + notarisation.**
- [ ] **M5.3 — One person who is not Brandon installs it and finishes the
      Milestone 1 demo.** Same gate as the Gateway: until a stranger uses it,
      nothing here is evidence.

---

## The strategic idea worth deciding on

**Lob Bot is the product; the Lobstack Gateway is its cost engine.**

The `lobstack` engine is already the only one that produces
`costBasis: 'metered'` with a real `savingsUsd` and `baselineModel`. That means
the genuinely good part of the Gateway — the meter, the baseline, the receipt —
becomes a *feature of Lob Bot* rather than a product competing against free
routing from Stripe/OpenRouter, Vercel, Cloudflare and Ramp.

That collapses two products into one coherent story:

> **Agents you can let run, because you can see what they did, approve what
> matters, and know what it cost.**

It also resolves the focus problem. See `lobstack/tasks/todo.md` for the
gateway-side plan; the tension between "sell the ledger to agencies" and "ship
the ledger inside Lob Bot" is a real decision, not a detail — the two are
compatible as a company but not as a single next quarter.

---

## Decisions needed from Brandon

1. **Which is the bet for the next quarter** — Lob Bot as the product with the
   Gateway inside it, or the Gateway ledger sold to agencies? Both are viable.
   Doing both at once is how six products happened.
2. **Execution model.** Worktree + scoped shell on the host (proposed: simplest,
   fastest, and the approval gate carries it) versus Docker (stronger isolation,
   heavy dependency on a desktop app, and Hermes already does it).
3. ~~**Does the `github` connector stay write-enabled** once a bot can also push
   from a worktree? Two write paths to the same repo is one more than needed.~~
   **Resolved 2026-09-22:** GitHub now defaults to read-only like GitLab and
   MongoDB (see M1.5). Writes are opt-in per connector for whoever still wants
   the API path (e.g. triaging issues without a bound repo at all).
4. **Signing budget.** ~$300–500/yr for the two certificates, and it gates
   M5.3 — the only milestone that produces evidence.

## Not decided here

Whether Lob Bot is open source. Hermes is MIT and free; competing on capability
against free is hard, and the governance wedge may be more defensible as source
people can audit than as a binary they cannot. Worth its own conversation.

---

# 2026-09-26 — UI cleanup, per-bot browsers, artifacts, update notice

Five asks in one pass. Each landed as its own commit; all six packages green at
951 tests when the last one went in.

## What shipped

- [x] **Settings decluttered.** Shared `<Collapsible>` extracted from five
      hand-rolled disclosures; Engine collapses behind an opt-in prop (the
      sign-in gate must stay open, and a test now holds that); the Models price
      table collapses closed. The Data section's 172 words of trailing prose cut
      to 14. Page height at rest 2510px → 1056px, measured in a browser.
- [x] **Top bar on one chip idiom.** Five controls at five heights (30/21/21/32/32,
      and 40-in-a-44px-bar on phone) are now one class at 28px, two type sizes
      instead of three, and the channel chip has the glyph its identical-looking
      sibling already had.
- [x] **Repo panel rebuilt.** Close button, Escape, loading and empty states;
      one state vocabulary instead of two that disagreed; `--repo-indent`
      replacing two magic numbers a space-step apart; `--measure` instead of an
      undefined `--centre-w`.
- [x] **Update notification.** Check on launch and every six hours, a dismissible
      banner, per-version dismissal so it cannot nag, and the app finally shows
      its own version. The lobstack update route now returns `notes`.
- [x] **Per-bot browsers.** Profile keyed per bot instead of per connector row,
      which also fixes two bots colliding on Chromium's singleton lock. `signin`
      now prints `--profile`. Tool-result images survive `flattenToolResult`, so
      a bot can see its own screenshots, and those land in the thread as files.
- [x] **Artifacts.** V14; `post_file`; a new `artifact` approval kind with an
      unattended carve-out; realpath containment; `ArtifactStrip`; and
      server-side PDF/docx extraction at intake so a bot can read a document
      without binary ever reaching a prompt.

### 2026-09-27: the UI/UX overhaul ("it doesn't actually work")

- [x] Repo binding persisted (bot.insert/updateAll never wrote repo_id); end-to-end test
- [x] Readiness: per-bot check with one fix per gap (profile, empty DM, failed run, rail ring)
- [x] New DM opens on what the bot can do and starter prompts from its real bindings
- [x] Layout centres at any width; 900/1280/1920 recorded; control heights and radii unified
- [x] Repository: one paste box, repo.probe (real default branch), borrow a GitHub connection's token
- [x] Dropdowns: rounded, filterable past 8, no native <select> left (test)
- [x] Settings in five parts with a side list
- [x] Connectors: editable (connector.update), toggles, plain states with a fix, test on add
- [x] Avatars: 24 stock characters + upload (V22, validated server-side)
- [x] Documents: shared Markdown tree, typeset viewer, Word (.docx) and PDF (print), post_document
- [x] In-app connector sign-in (OAuth / browser button) -- 2026-09-28 below
- [x] Diff + pull-request view for coding bots -- 2026-09-28 below
- [x] Home screen of live activity -- 2026-09-28 below

### 2026-09-28: the top five from the ideas list

Plan: `/root/.claude/plans/rustling-chasing-raccoon.md`. One commit per phase, `pnpm verify` clean at each.

- [x] **Home + guided first run** (`d365ffa`). Opens on Home. "Real task" = person-started, done, used a tool or made a file (break-tested).
- [x] **Library with versions** (`8360629`). Same name + same bot = one row; a same-run Word copy folds into its page.
- [x] **Changes panel + pull request** (`85ec0ae`). Commit, push (never forced, token never written), and open a PR (a 422 returns the existing PR). Private-clone refresh fixed.
- [x] **Charts + letterhead** (`91b85d3`). A ```chart fence renders as SVG on screen and in PDF, and as a native Word chart with an embedded workbook. Adds Workspace.logo (V23).
- [x] **In-app sign-in** (`d575064`). Relay client, GitHub CLI login, and a browser-connector Sign in window. Linear Bearer.
- [x] **OAuth relay** (lobstack branch `oauth-relay`, PR not opened from here; see Needs Brandon).

**Needs Brandon**
- [ ] Open the lobstack PR: https://github.com/Lobstack-ai/lobstack/compare/main...oauth-relay?expand=1 (this session's GitHub API access couldn't create it)
- [ ] `OAUTH_RELAY_KEY`, register the four apps, and set `<P>_OAUTH_CLIENT_ID/_SECRET` (`docs/oauth-relay-setup.md` in lobstack)
- [ ] Apply `20260928_oauth_relay_claims.sql`
- [ ] Decide whether to cut a Lob Bot release with these

**Open**
- [ ] Refresh tokens: passed through by the relay, not stored or used. This matters if Linear's app issues expiring tokens.
- [ ] The Changes panel has no recorder flow, because it needs a daemon repo with edits. It is screenshotted on fixtures instead.
- [ ] The thread header crowds at 900px: the title truncates before the chips do. This predates this work, and the Changes chip is compact there.

## Review

Three things worth keeping in view.

**The copy was wrong, not just long.** The 85-word vault paragraph at the bottom
of Settings ended "moving these into your operating system's own credential
store is real remaining work" — and `keyring::Entry` has been the happy path
since `lib.rs:559`. Separately, `docs/RELEASING.md` has described the update
manifest as optionally carrying `notes` since it was written, and the route did
not send any. Prose drifts away from code in both directions, and neither drift
was caught by anything.

**Two bugs were only findable by looking.** The repo panel's close button had
markup and no CSS, so it sat under the lede; and Settings grew a line saying
"This machine only" eight pixels under a table row that already said
`reachable: this machine only`. Both read fine in a diff.

**A guard is not a guard until it has gone red.** Break-tested: the per-bot
profile (2 tests fail without it) and the realpath containment (4 fail, including
two symlink escapes).

## Open, deliberately

- **Copilot does not get screenshot vision.** The Copilot SDK spawns and
  supervises MCP servers itself, bypassing `McpPool`, so the image work reaches
  the lobstack and BYOK engines only. Belongs in release notes.
- **A bot with no repo cannot produce a binary artifact.** `shell` is attached
  only when a repo is bound, so a repo-less bot can post text it writes inline
  and nothing else. Granting execution to repo-less bots is a security decision
  of its own, not a gap to close quietly.
- **A human's attached document is not kept as a downloadable artifact.**
  `artifact.run_id` is NOT NULL and an attachment is not a run; making it
  nullable is a table rebuild in SQLite.
- **The watchable browser pane.** Needs a Tauri webview capability, a CSP
  `frame-src` relaxation and new Rust. The headless session it would attach to
  is built.
- **Nothing sweeps orphaned blobs yet.** `store.blobReferences` sums both tables
  and exists now precisely because the person who writes that sweep will
  otherwise reach for a per-table count.

---

# 2026-10-01 — Menu bar and a quieter rail (BUILT on claude/app-menu)

Brandon: "In the top bar remove the Lobstack logo and wordmark and add buttons
with functions like Antigravity has … I currently feel like there is a lot
going on in the menu."

## What is there now (measured in fixture mode, 1280x820)
- The OS title bar says "Lobstack" with the icon; the rail head draws the mark
  again under it. Two rows spent on the name.
- The rail stacks: mark, workspace switcher, Home, Library, Bots (+ list),
  Channels (+ list), then a footer of Approvals + "More". Open, "More" adds
  eight rows (Routines, Triggers, Connectors, Tables, Skills, Runs, Spend,
  Settings) and the footer grows over the lists: at 820px tall the channel rows
  are pushed out of view entirely.
- Approvals, the one thing the product is about, sits at the bottom.
- A stuck bot's pip is `var(--danger)`: the only red in the rail.
- The "1" beside the workspace name means "waiting in another workspace", and
  only a tooltip says so.
- No app menu at all (Rust builds only the tray menu). Zoom, quit (close hides
  to tray), "check for updates" and "open Console" have no home outside
  Settings.

## Principles (ranked, for this and later UI decisions)
1. **The work is the interface.** Bots, channels and what needs you get the
   rail; setup and plumbing go to menus and Settings.
2. **Asking is the product.** Approvals is never more than one click and never
   below the fold.
3. **One name, one place.** A thing has the same name in the rail, the menu, the
   palette and the breadcrumb, and one primary home.
4. **Ink, not colour.** Emphasis is weight and contrast; status uses shape and
   words; no red fills.
5. **Platform-native chrome.** Each OS gets the window furniture its users
   expect; the content inside is identical.

## Plan
### A. Menu bar (Lobstack, File, Edit, View, Go, Window, Help)
- [ ] `lib/menu.ts`: one menu model (ids, labels, shortcuts, enabled/checked
      state) used by every surface below and by the palette.
- [ ] **Windows:** frameless window (`set_decorations(false)` at setup, shadow
      on), a 34px title bar: menus left, drag region centre, our own
      minimise/maximise/close right (close keeps today's hide-to-tray).
      Capabilities: start-dragging, minimize, toggle-maximize, is-maximized,
      close, set-webview-zoom. Trade-off: Windows 11 snap-layout flyout on the
      maximise button is lost (VS Code-style), double-click to maximise and
      Win+arrows still work.
- [ ] **macOS:** native menu bar built in Rust from the same ids (events emitted
      to the webview), title bar `Overlay` + hidden title so the traffic
      lights sit in our bar. Edit uses predefined items so copy/paste keep
      working.
- [ ] **Linux:** keep the native frame (undecorated GTK windows lose resize
      edges on several WMs); the same in-window menu row, without window
      buttons.
- [ ] Keyboard: Alt focuses the menu row (Windows/Linux), arrows move, Enter
      runs, Esc closes; ARIA menubar/menu/menuitem; shortcuts shown are the
      ones `shortcuts.ts` really dispatches.
- [ ] New actions with no home today: Quit (Rust `quit_app`), Zoom in/out/reset
      (persisted), Open Console, Documentation, What's new, Keyboard shortcuts
      sheet.
### B. Rail
- [ ] Remove the mark row; the workspace switcher is the first row.
- [ ] Approvals moves under Home: Home, Approvals, Library.
- [ ] "More" (8 rows) becomes three grouped pages plus Settings:
      **Automations** (Routines, Triggers), **Tools** (Connectors, Skills),
      **Activity** (Runs, Spend, Tables). Each is a tab bar over the existing
      views, not a rebuild; old view kinds stay valid so links, palette and
      breadcrumbs keep working.
- [ ] Bot row: one indicator (a waiting count wins over the pip). "Stuck" is a
      hollow ring with the words in the tooltip, not red.
- [ ] Workspace "1" reads "1 elsewhere" (or goes into the switcher list only).
### C. Copy
- Sentence case everywhere, including menus; "…" only when a dialog follows;
  verbs first ("New bot…", "Check for updates…", "Report a problem…").
### D. Verify
- [ ] UI tests: menu model ↔ shortcuts registry agree; every menu id has a
      handler; Alt/arrow navigation; rail order; one active row.
- [ ] `pnpm verify` (hygiene: no colour literals).
- [ ] Fixture screenshots, dark and light, old vs new, before any merge.
- [ ] Windows smoke test (Maaz, #73) covers the frameless window.

## Review (2026-10-01)
Brandon chose all three recommendations: three rooms + Settings, Approvals
under Home, per-system window chrome. Mid-build: "capitalize the menu items
… Check For Updates, Sign Out, Create Workspace" -- every word, done once in
`titleCase()` so a later label cannot forget; workspace names stay as typed.
- Built: lib/menu.ts (model), lib/menuCommands.ts (one switch), TitleBar.tsx
  (Windows title bar / Linux menu row; Alt and F10, arrows, sub-menus, Edit
  that keeps the caret), chrome.rs (frameless on Windows, `set_native_menu`
  for the Mac menu bar, quit, zoom), rooms (sections.ts, SectionTabs.tsx,
  breadcrumb "Workspace › Activity › Runs"), Help → Keyboard Shortcuts.
- Shortcuts: ⌘1 Home, ⌘2 Approvals, ⌘3 Library (follow the rail), ⌘, Settings,
  ⌘/ shortcuts, ⌘= ⌘- ⌘0 zoom in the desktop app.
- Rail: no mark row, Home/Approvals/Library, one indicator per bot row, stuck
  and not-ready are ink rings (no red), footer Automations/Tools/Activity/Settings.
- Checks: 616 UI tests (+menu, rail order, rooms crumbs), cargo test chrome
  (3), cargo check, pnpm typecheck, pnpm verify 132/132. Not yet run on a real
  Windows or Mac: the frameless window and the native menu need #73's smoke
  test (Windows) and one look on a Mac before release.
- Not done: the workspace "1" badge still reads only as a number.

---

# Agent workspace (2026-10-01): delegation, canvas, memory, hands

Spec: `docs/specs/agent-workspace.md`. Each task is an issue on project #3, assigned to Brandon; the epics link their tasks.

Built on `claude/agent-workspace` (draft PR #135); each epic is its own commit.

- [x] E1 Memory service (0.11): E1.1–E1.6 — 708bd2c
- [x] E2 Past-chat recall and per-bot history (0.11): E2.1–E2.4 — 909136a
- [x] E3 Thinking dial (0.11): E3.1–E3.3 — f8340be
- [x] E4 Delegation 2.0 (0.12): E4.1–E4.5 — 200b452
- [x] E5 Artifacts canvas (0.12): E5.1–E5.4 — f75bbd7 (not done: Mermaid live while streaming)
- [x] E6 Router (0.12): E6.1–E6.2 — de14280
- [x] E7 Taste profile (0.13): E7.1–E7.3 — 27f7bcb
- [ ] E8 Computer and browser use (0.13): E8.1–E8.3 — 0ce6d91 (E8.1 done; E8.2/E8.3 built, not yet run on macOS or Windows)

## Review

- Verified here: `pnpm verify` 132 passed; typecheck clean; `cargo check` of the shell (Linux); tests core 499, store 76, server 1080, UI 634, browser 89, runtime 126. The live browser view against real Chromium (5+ distinct fps, Take Over, the token). The app sandbox in Chromium. Screenshots of the canvas, the chip, taste, Labs and the live pane in fixture mode.
- Not verified, and why: desktop control on macOS and Windows (no such machine here); the global Ctrl+Alt+Esc there; the 20-task eval (`docs/evals/computer-use.md`), which needs both plus an image-capable model; the router on real messages (the eval set was written by the same hand as the rules).
- Needs Brandon: run E8.2/E8.3 on a Mac and a Windows PC and the eval; decide whether the whole-screen outline is needed before 0.13; migrations 29–36 on a copy of a real 0.10 workspace.

---

# Bots manage the workspace (2026-10-01, Brandon)

Brandon: "you need to create a Skill or tool so bots can manage and modify Tables and every other tool or artifact." His Prospecting bot could not add columns to a table it had been given.

## Gaps found (things a person can change in the app that a bot could not)

| Object | A bot could | It could not |
|---|---|---|
| Tables | list, describe, query, add/update/delete rows, create | add, rename or remove columns; rename the table or change its description; delete a table |
| Routines | create (`save_routine`) | list, change the instruction, schedule or on/off state, delete |
| Skills | nothing | list, read, write or edit a skill, attach or detach one, delete |
| Files | post new ones (a same-name re-post becomes the next version) | list the Library or read a file it or someone else made |
| Triggers | list, create, update, delete | — |
| Memory | remember, recall, forget | — |

## Rules

- Reads never ask.
- Adding columns is an ordinary write: it follows the bot's approval setting.
- Changing what a table, a routine or a skill IS, or deleting one, is a new approval kind, `setup`, which behaves like `trigger`:
  - it always asks, even on "Never ask";
  - "always allow" is never offered and never read;
  - a run with nobody watching cannot do it.
- A bot reaches only what it can already reach:
  - tables shared with it (change access for anything that changes);
  - its own routines;
  - skills in its workspace, attaching and detaching only on itself;
  - files it made or files in the thread it is in.
- Each tool runs the same code as the screen. Routine and skill changes move out of rpc.ts into small services that both rpc.ts and the tools call.

## Tasks

- [ ] core: approval kind `setup`, and its rule in `applyApprovalPolicy`
- [ ] server: `routines/service.ts` and `skills/service.ts` (extracted from rpc.ts, with rpc.ts calling them)
- [ ] tableTools: `add_columns`, `update_column`, `remove_column`, `update_table`, `delete_table`
- [ ] routineTools: `list_routines`, `update_routine`, `delete_routine`
- [ ] skillTools: `list_skills`, `read_skill`, `save_skill`, `attach_skill`, `detach_skill`, `delete_skill`
- [ ] libraryTools: `list_files`, `read_file`
- [ ] tests for each tool, and for the `setup` policy
- [ ] verify, typecheck, release notes

## Spend that matches the vendor (2026-10-01)

Report: BYOK through a reseller, app Spend $0.169 / 23k in / 4.3k out; provider $2.88 / 21 requests / 92.7k in / 665.9k cache read / 430.6k cache write / 4.3k out.

- [x] Anthropic cache writes (`cache_creation_input_tokens`, 5m/1h split) read and priced ($2.50 / $4 per M on Sonnet 5)
- [x] Usage read from `message_delta` too (cumulative; proxies put real input counts there)
- [x] Chat Completions: `cached_tokens` / `cache_write_tokens` split out of `prompt_tokens`
- [x] A call that fails or is stopped part-way still reports what it read (`incomplete`)
- [x] Usage after a run was cancelled charged to that run, not dropped
- [x] Router and taste side calls recorded and charged to their bot (budgets include them)
- [x] Request ledger `model_call` (migration 37, backfilled from steps); Spend shows requests, cache read/write per model
- [x] Dated / vendor-prefixed model ids priced (`canonicalModelId`)
- [x] Month window and label in local time (was UTC, read "September" on Oct 1)
- [x] Caveat from each request's cost basis, not the selected engine

### Review
All tests pass (core 502, store 81, runtime 133, ui 634, server 1095), typecheck, verify 132. Spend screen checked at 1440 and 390 in fixtures.
Not reconcilable from the app: a reseller's own rates. At Anthropic list price the reported tokens come to ~$1.44 (5m writes) to ~$2.08 (1h writes) vs the reseller's $2.88.

---

## 2026-10-11 — #166 "spawn git ENOENT" and #167 connectors that die at start

Plan from `claude/2026-10-11-git-and-connector-startup-handoff.md` (project doc).

- [x] **#166 one git-missing error.** `findGit()` (PATH, then where Git for
      Windows installs, so installing it needs no restart; only a hit is
      cached). `git()` throws `GitMissingError` (code `git_missing`) for every
      caller. The add-repository panel says "Git needed" with a link, never
      "Not found".
- [x] **#167 keep the reason.** The pool reads each stdio child's stderr for
      its whole life, records exit code / signal / spawn error, removes the
      spec's own secrets, and explains the failure (`startFailure.ts`):
      download blocked, security software, no Node, package gone, program
      missing, too slow, or "it stopped (exit code N). It said: …". The card
      shows the sentence with "Show details"; a report carries both.
- [x] **Root cause 1:** the bundled Node was never on a connector's PATH
      (lessons 52). `withBundledNode` puts it first.
- [x] **Root cause 2:** proxy and CA settings were stripped from children
      (lessons 53). `networkEnv` passes them through.
- [x] **First start is a download.** Until a connector has started once, a
      test waits 300 s and a run 120 s, and the card says it is downloading.
      Measured on windows-latest, one at a time: 30-105 s for most, MongoDB
      past 120 s. The old 20 s limit failed nearly every connector's first
      start on Windows -- likely the bulk of what Brandon saw.
- [x] **GitHub on GitHub's hosted server** (`https://api.githubcopilot.com/mcp/`,
      Bearer PAT, read-only via `X-MCP-Readonly: true`). Migration 41 moves
      existing rows; the token carries over. No stdio fallback: the old
      package is deprecated, and keeping it would keep the failure mode.
- [x] **Sweep.** `scripts/sweep-connectors.mjs --packaged`; a
      `windows-connectors` CI job runs it, plus the git-missing tests.
- [x] Stripe: dropped `--tools=all`, removed from `@stripe/mcp` 0.3.

### Review

All 23 local catalogue connectors start on the bundled Node alone (Linux;
Windows runs in CI). Every available hosted connector's server answers
(`probe-mcp-servers.mjs`). `pnpm verify`: 147 passed. Tests: core 557,
runtime 180, store 94, server 1354, ui 836, browser 102.
## Bots that learn — phase 1: outcomes and the scorecard (#87, #91), 2026-10-11

Spec: `docs/specs/bots-that-learn.md`. Derive first; store only what cannot be derived.

- [x] core `outcomes.ts`: `RunOutcome`, `classifyOutcome` (pure, tested), `buildScorecard` (pure, tested)
- [x] feedback kinds `deny`, `sent_unedited`; `feedback_event.run_id`
- [x] migration 42: `run.outcome`, `feedback_event.run_id`, `bot_score_day`, `workspace.labs_learning`
- [x] store `scores` repo: settle a run, roll a bot-day, rebuild (backfill on the open that applies 41)
- [x] orchestrator records `deny` / `deny_reason` / `sent_unedited` at the one decide path (window and phone)
- [x] server `LearningService`: settle on run end, on feedback, on a person's reply, and a sweep for abandoned
- [x] rpc `bot.scorecard`; UI Learning section on the bot profile; Labs switch
- [x] fixture workspace: scorecard equals a hand count; backfill covers the last 30 days
- [x] tests, typecheck, `pnpm verify`

### Review
All green: core 577, store 98, runtime 155, server 1345, client 837, browser 102, typecheck, `pnpm verify` 147.
Checked by hand on the real daemon (mock engine), 1440 and 390 wide: the scorecard matched a count of the thread's runs
(12 of 24 right first time, 6 corrections, 0 of 6 approvals as drafted, 18 finished). Thumbs were already on every reply.
Decisions for review are in the spec under "Decisions made while building".

---

## 2026-10-11 — bots that know what they can do

Plan from `claude/2026-10-11-bots-that-know-what-they-can-do-handoff.md`
(project doc). #166 and #167 were already fixed on main by the session above;
this builds on them.

- [x] **Step 0, root cause** (from the code; the PC's data folder was not
      readable from this session -- see the shipped report): Product Engineer
      had no repository bound, so `shell` was never offered; the GitHub
      connector was read-only; desktop control (Labs) was offered by default;
      nothing in the prompt said any of that. The bot guessed, claimed "I can
      use the terminal", and drove the screen. Separately, `spawn git ENOENT`
      the same day meant no repo on that PC could have cloned (#166).
- [x] **Fix 1 — a capability self-model.** `capabilitySummary()` (core,
      pure) → "## What you can do here", from the tools actually offered and
      the reason for each gap; regenerated per session. Base-prompt rule: never
      claim an access or blocker the list does not show; one fix, no menu.
      `selfCheckFor()` extends the 0.11.7 check: claimed terminal/clone/screen
      access it lacks, and "terminal blocked" while it has `shell`.
      The offered tools are now logged per session.
- [x] **Fix 2 — setup cards.** `request_repo_binding` (bind + clone with the
      connected GitHub account's token; `.git/config` checked to hold no
      token), `request_connector_writes`. One card per need per run; never
      unattended; a yes reopens the session with the new tools and the run
      continues by itself (`continueNote`).
- [x] **Fix 3 — desktop control last.** Not offered by default even with
      Labs on: only after `request_computer_control` (router refuses code,
      git, files, web, connectors) or when the person's own message asks.
      Clicks outside the front window are refused (window rect from
      `GetWindowRect` / System Events), Lobstack's own window is never a
      target, and the Windows click now adds the virtual-screen origin.
- [x] **Fix 4 — style.** No "You're right!" / filler openers, no emoji
      headings, one fix when blocked; eval on canned transcripts
      (`capabilities.test.ts`).

### Review

Tests: core 592, store 99, runtime 181, server 1381, client 840, browser 102; typecheck; `pnpm verify` 147 passed (on main with bots-that-learn phase 1).
Not done here: the recorded Windows acceptance run (needs Brandon's PC).

---

## Bots that learn — step 3: skill versions and the replay test (#90)

Handoff: `claude/2026-10-12-bots-that-learn-step-3-handoff.md` (project). Runs in
parallel with step 2; this task owns `skill_version`, skillService saves,
`core/src/replay.ts`, `server/src/replay.ts`, `server/src/rpcReplay.ts`.

- [x] Migration 44: `skill_version`, `skill.current_version`, `replay_report`;
      backfill v1 (`source='import'`). Runner applies any unrecorded version
      (not only `> max`), so 43/44 land in either merge order.
- [x] `skillService.saveVersion / restoreVersion / listVersions / diffVersions`;
      every body write goes through `saveVersion` (editor, `save_skill`,
      distil, `skill.add`, starter install, pack import / sync). History is local.
- [x] `core/src/replay.ts`: types, case picking order, correction targets,
      edit distance, `scoreCase`, `summarize`. Pure, tested.
- [x] Orchestrator `replay` override on `StartRunInput`: candidate skill body /
      memory line in the system prompt only; no memory use recorded; usage
      ledgered as `source='replay'` (side call on Spend).
- [x] `server/src/replay.ts`: pick cases, two Dry Runs per case in scratch
      threads (deleted after), Light-model judge, budget estimate + early stop,
      store `replay_report`. `rpcReplay.ts`: `replay.run/get/list`,
      `skill.versions/diff/restore`.
- [x] UI: skill History (list, diff, Restore with confirm), Test an edit
      (scratch editor → report), replay report view. 1440 and 390.
- [x] Tests: versions (n+1, no-op, restore, backfill, concurrent), safety (no
      connector call, no file, row counts), budget (refuse, early stop),
      replay quality eval (5 fixtures, ≥ 4). `docs/evals/learning.md` step 3.
- [x] `pnpm verify`, real daemon with mock engine, PR, report.
- [x] The join (step 2 merged first as #178): review proposes one-line
      `skill_edit`s, replayed on insert; Keep → `saveVersion`, Undo →
      `restoreVersion`; Test this change; shared learning budget; scorecard marks.

### Review

Tests: core 666, store 116, runtime 181, server 1436, client 854; typecheck;
`pnpm verify` green (see the PR). Checked on the real daemon with the mock
engine at 1440 and 390: History, Restore, Test an edit, the report. That pass
found three bugs the tests had missed (a correction's own run replayed as a
job; "Owner" instead of "You"; a no-newline diff glitch), fixed with tests.
Also fixed on the way: compiled tests in dist ran in every tsc-built package
(vitest 4 no longer skips dist), and a midnight flake in the step 1 backfill test.

---

## Bots that learn — step 4: earned autonomy

Handoff: `claude/2026-10-13-bots-that-learn-step-4-handoff.md` (project). Spec copied
to `docs/specs/earned-autonomy.md`.

- [ ] core `autonomy.ts`: `shapeOfApproval` (the "Always allow" key, `ruleFor`),
      `actionClass`, `NEVER_EARNABLE` + `earnable()`, `trustRecord()` (pure),
      `proposeAutonomy()` (pure), thresholds in one place, labels.
- [ ] Migration 45: `trust_record`, `autonomy_grant`, `workspace.labs_learning_autonomy`,
      `bot.autonomy_enabled`; backfill trust records.
- [ ] Gate: `applyApprovalPolicy` takes an `earned` lookup, checked after every hard
      stop and before the generic unattended refusal; row decided by `policy` with
      `decidedByName: grant:<id>`; uses++; never in dry runs' counts.
- [ ] Revoke: deny/correction on the shape, a granted call that fails, expiry, Undo,
      Revoke button; one plain line in the thread.
- [ ] `autonomy_grant` improvement kind: Keep / Keep for 7 days / Reject; never Keep all;
      not proposable by the model review.
- [ ] UI: "Does without asking" in Learning (live + history, Revoke), approval chip
      "8 of 10 toward asking less", "Asks per run" metric + grant ticks, Labs
      sub-toggle + per-bot switch. 1440 / 390.
- [ ] Evals (step 4 section), `pnpm verify`, real daemon, PR, report.

# Outside agents: own-account label and Forget in Settings (approved 2026-11-27)

Branch `claude/outside-agent-ui-tweaks`.
- [x] Picker: "Runs on your own <Vendor> account" (vendor from `OUTSIDE_AGENTS` → `ModelDescriptor.ownAccountVendor`),
      "installs on first use" when Lobstack installs it; never a tier or $ for an outside agent (Drawer, preset picker,
      AI & Usage table; Spend and run receipts say "Your own account" where its usage has no figure).
- [x] Settings › Permissions › Outside agents: each remembered yes in plain words with Forget; Forget all past three;
      empty state. RPC `outsideAgents.consents.list`/`.forget` (display fields only; exact revoke), PROTOCOL_VERSION 12.
- [x] Tests: runtime (list, parse, exact revoke, forget seen by the engine at once, picker data), server RPC (words, no
      key/hash on the wire, signed only, admin only), UI (note, list, empty state, fixtures). Screenshots light and dark.

**Review.** An install isn't a stored consent (the program is on disk), so "Codex is installed" isn't a row: forgetting
it would mean uninstalling, which isn't "not destructive". Spend's caveat still counts an outside agent's unpriced
requests as "no published rate here"; worded fine, left as it is.
