# Agent channels as a team

Brandon, 2026-10-29: "how can we drastically enhance Agent channels? UX +
intelligence" → approved all ten, "build them all one by one so it's done
properly and efficiently".

Today a channel only works if you know which agent to @. Several @ take turns
and each posts its own reply. The aim: a channel behaves like a team with a
lead. Plain words throughout (Simple mode is the default); "agents", never
"bots", in anything a person reads.

This file is the spec every step builds from. Facts about today's code are in
the map at the bottom.

## Shared foundation (built in step 1, used by all)

**Channel fields** — migration 52 on `channel`:

| column | type | meaning |
|---|---|---|
| `purpose` | TEXT not null default '' | one or two sentences: what this team is for |
| `brief_json` | TEXT null | `ChannelBrief` (step 3) |
| `lead_bot_id` | TEXT null, FK bot ON DELETE SET NULL | who coordinates; null = first member |
| `proactive` | INTEGER not null default 0 | step 5 |
| `digest_routine_id` | TEXT null | step 10 |

`Channel` in core/domain.ts gains `purpose: string`, `brief: ChannelBrief | null`,
`leadBotId: Id | null`, `proactive: boolean`, `digestRoutineId: Id | null`.
Every place that builds a Channel (rows.ts, fixtures, tests) gets defaults.

**Protocol** — `PROTOCOL_VERSION` 7 → 8 once, with one history line naming all
methods added in this work. `protocolSurface.json` updated. New event
`channel.updated { channel }` emitted by every write to a channel (also by the
existing `channel.update` / `channel.archive`), so open windows stay in step.
`channel.update` takes the new optional fields (`purpose`, `leadBotId`,
`proactive`) besides `memberBotIds`.

## 1. The channel picks who answers

Where: `rpc.ts 'message.send'`. Today: no @ → `thread.botId`.

New, only for `channel.kind === 'channel'` with 2+ non-archived members and no
explicit target (no `p.botId`, no mention):

1. **Sticky**: if the last bot message in this thread is from member X and the
   person's message reads as a follow-up (short, or replies to an ask card, or
   has no new topic per the scorer), X answers. Source `sticky`.
2. **Rules** (`core/src/channelPick.ts`, pure, tested): score each member from
   its name, role, `systemPrompt` keywords and its connectors' kinds/labels
   against the message words. A clear winner (top ≥ 2× second and ≥ a floor)
   wins. Source `rules`.
3. **Light model** when rules are not clear: `askLightModel` with the lead's
   model, prompt listing members (name — role — apps), "reply with one line of
   JSON `{"agent":"<name>","why":"<≤12 words>"}`", 1500 ms timeout. Charged
   under `router` like today. Source `model`.
4. Fallback: the lead (`leadBotId ?? memberBotIds[0]`). Source `lead`.

The choice is recorded on the person's message: `RouteDecision` gains
`picked?: { botId: Id; source: 'sticky'|'rules'|'model'|'lead'; why: string }`
(lives in existing `route_json`, no migration).

UI: under the person's message in a channel, a quiet line
"**Ledger** is taking this · Switch" (Simple and Advanced). Switch opens a small
menu of the other members. Choosing one calls new RPC
`message.reassign { messageId, botId }`: stops the current run on that message
if still running (cancel), records `picked` with source `person`, and starts
the chosen agent on the same message. Allowed only for the latest human message
in the thread.

When the pick decides the message needs several members (model answer may
return `"agents":[a,b]` with `"together":true`), step 2 takes over.

**As built (step 1):**
- `Message.partOf` is optional (`partOf?: Id | null`), like the other fields
  later migrations added (`route`, `relay`, `ask`). `CHANNEL_TEAM_DEFAULTS` in
  core is the five channel defaults, for fixtures and tests.
- Follow-up = 6 words or fewer, or the agent's last message asked something
  and nothing came after it, or no other member reaches the rules floor.
  Rules: name 3, apps 2.5, role 2, instructions 0.75 per word, each divided by
  how many members have the word; floor 2, margin 2×.
- The model step is not behind Settings' "route with the light model" (the
  relay planner is not either); `RpcDeps.pickModelTimeoutMs` (0 in tests).
- A picked plain chat now has a `route` record (`{...CHAT, botId, runId,
  picked}`); the intent chip stays quiet for it.
- `channel.create` and the sync engine's `#general` update emit
  `channel.updated` too. A lead who is removed from the members is cleared.
- `message.reassign` refuses a message that was handed off as a job
  (CONFLICT); a message with no pick can still be switched if it is the latest.

## 2. A lead and one combined answer

Today several @ → relay (turns, one reply each). `split_work` runs in parallel
but in each agent's DM, with nothing visible in the channel.

New:
- **Team run.** When a channel message needs several members (several @, or
  the step-1 model says `together`), the lead of that request (first named,
  else `leadBotId ?? first member`) answers, with an instruction appended to
  its turn: the members named / suggested, and "split the work with
  split_work, then write one combined answer".
- **split_work in a channel** (`localTools.ts` + `orchestrator.startHandoffRun`):
  when the parent run's thread is in a `channel` and the target is a member,
  the child runs in the **same thread** instead of the target's DM. Each child
  message has `parentId = lead's message`, `handoffFromBotId = lead`, and a new
  `Message.partOf: Id | null` (= lead's run message id; migration 52 adds
  `part_of` to `message`). No "handed this over" system message in that case.
- **UI**: messages with `partOf` are not shown in the flow. Under the lead's
  reply, a folded card "Worked on by Ledger and Pipeline" with one row per part
  (agent, one-line status, open to read the full part). While parts run, the
  card shows each one live (working / done / needs you) using `stepLabel`.
- **Relay stays** for ordered work: the relay planner (`server/relay.ts`
  planPrompt) also returns `together: boolean`; when the person's wording is
  ordered ("then", "after", "once X is done") or the plan says dependent, it is
  a relay as today; otherwise a team run.
- Caps unchanged (MAX_SPLIT_TASKS 3, depth, fanout). A member that refuses
  (`unavailable`) shows in the card, the lead says which part it didn't get.

**As built (step 2):**
- The wording rule is core `teamRun.ts` (`teamWording`, `worksTogether`):
  ordered words ("then", "after", "once", "first", "before", "next", "based
  on") are always a relay; otherwise the planner's `together`; with no model
  answer, a team only for "both", "each", "together", "in parallel", "at the
  same time" -- or "and" when nothing points back at a result ("it", "them",
  "those", "the list"). Bare "and" is not enough on its own because the
  pinned relay bug ("find 50 businesses and plan what we build for them")
  has one. `RelayPlan` gains `together` and `firstNamed`.
- Team runs only in a `channel`; several @ in a DM stay a relay. Named: the
  first named leads. Picked (`together` + `agents`): the channel's lead if it
  is one of them, else the first the model named; `picked.botId` is set to the
  lead and the pick line reads "Ledger is taking this with Pipeline".
- The lead's turn is the request plus `teamPrompt` (relay.ts). No relay or
  route record is written for a named team run.
- In a channel, split_work takes ONE task as well (a team of two: the lead
  does its part, its one teammate the other) and one part per member (a
  second for the same member is refused: it would collide on the
  one-run-per-thread guard). Non-members were never teammates in a channel,
  so a task for one is refused ("not in this conversation"), as before.
- Parts run via `orchestrator.handoff({ inPlace })`: same thread, trigger =
  the lead's run message, `partOf`/`handoffFromBotId` on the run message
  (`StartRunInput.partOf`, `.handoffFromBotId`), initiator `handoff`. No
  "handed this over" message and no job (`adoptHandoff` skipped): a part
  comes back now, into the lead's turn and the card, not later as a review.
- `promptFor` leaves `partOf` messages out of the conversation context: the
  combined answer stands for them.
- The channel line in the system prompt's "Your teammates" section is shown
  to every channel member with split_work (`PromptParts.inChannel`), since
  whoever is named first leads.
- UI: `TeamParts.tsx` under any bot reply with parts; `Thread.tsx` skips
  `partOf` rows (and their run cards). Composer: "Message the team"; the
  two-agent hint says "X leads; … work on it together" for parallel wording.

## 3. A shared brief per channel

```ts
interface ChannelBrief {
  facts: BriefItem[];       // pinned things true about this team's work
  decisions: BriefItem[];   // what was decided
  questions: BriefItem[];   // open questions; resolved ones drop off
  updatedAt: IsoDate;
}
interface BriefItem { id: Id; text: string; by: 'person' | Id /*bot*/; at: IsoDate; messageId?: Id | null }
```
Caps: 20 facts, 20 decisions, 10 questions, 280 chars each; oldest drop first
(facts and decisions pinned by the person never drop).

- **Every agent reads it**: for runs in a `channel` thread, `promptFor` adds a
  "## This channel" block (purpose, facts, decisions, open questions), before
  the conversation context. Budget ~2,500 chars.
- **Agents keep it**: tool `update_brief { add?: {kind:'fact'|'decision'|'question', text}, resolve?: id }`,
  only in channel runs, read-only-class (no approval; it is the team's notes).
  Prompt: record a decision when one is made, a fact when one is learned that
  others will need, a question when the team is waiting on one; don't
  duplicate.
- **Mark as Decision** on a message (exists) also adds a decision item.
- RPC `channel.setBrief { channelId, brief }` for the person's edits.

**As built (step 3):**
- Core `channelBrief.ts`: `addBriefItem` / `removeBriefItems` / `personBrief`
  / `briefBlock`. Near-identical = same words once case and punctuation go, or
  ≥ 80% shared words (both ≥ 4 distinct). An agent's note that only fits by
  dropping a person-pinned one is refused (`full`); only the person's own add
  prunes the person's oldest. Ids are `brf_…`.
- The block lists who is on the team ("Ledger (lead): keeps the books",
  "(you)"), the notes with their ids (so a question can be resolved), and the
  how-to line; when over budget, questions, then decisions, then facts, the
  person's and newest first, and the rest counted. It is in every channel
  turn, even with no notes yet (the team list is what step 4 needs). Its fixed
  words avoid the ones the mock engine acts on (read, list, write, send...).
- `update_brief` (server `briefTool.ts`) is `readOnly` (no card on any setting
  but "always ask", like `propose_plan`), writes nothing in a dry run, and
  only resolves questions: facts and decisions are the person's to remove.
  Agent notes have no `messageId`; "Mark as Decision" notes carry it, by
  `person`, and unmarking removes exactly that note.
- `channel.setBrief` takes `{ facts?, decisions?, questions? }` of
  `{ id?, text }`: an item sent back unchanged keeps its author; one written
  or reworded is the person's. No protocol bump (8 already names it).
- Simple mode says the step from its arguments (`stepLabel` reads
  `argsJson`): "Noted a decision for the team", "Noted a fact for the team",
  "Added an open question", "Marked a question answered" -- the live line under
  a working agent. Demo: #ops has a purpose, Ledger as lead and a brief; the
  thread "Kettle & Co want a later due date" shows the live step.

## 4. Agents ask teammates before the person

- `ask_teammate` gains `wait?: boolean` (default false). With `wait: true` in
  an attended run, it waits up to 120 s for the teammate's run
  (`orchestrator.awaitRuns`) and returns their reply text; on timeout says it
  is still going.
- `ask_human` in a channel run: description + prompt say check the brief and,
  when a teammate's job covers it, `ask_teammate` with `wait:true` first. The
  handler does not block it (no hard rule), but the channel prompt block lists
  who knows what (teammates' roles) to make it easy.
- Questions the team raises go into the brief's `questions`.

**As built (step 4):**
- `ask_teammate { wait: true }` waits `ASK_WAIT_MS` (120 s) through
  `awaitRuns` and returns `{ ok, asked, reply }`; past the deadline
  `{ ok, asked, note: still working }` and the teammate carries on; a teammate
  run that failed returns `ok: false` with why. Without a person watching it
  does not wait (the tool is not offered then anyway). All refusals as before.
- ask_human's description gains the channel line only in a channel run; the
  "## This channel" block carries the same rule.

## 5. Agents that speak up (opt-in)

- Per-channel switch `proactive` (channel home, off by default; on for team
  templates).
- After a person's message in a channel is answered by X, for each other
  member (max 1 offer per message, max 1 per member per thread, never during a
  team run that already includes them): rules score from step 1 ≥ floor, then
  light model `{"offer": true|false, "line": "<one sentence, first person, ends with a question>"}`.
- An offer is a bot message from that member with `ask = { question: line,
  choices: ['Yes, go ahead', 'Not now'] }` and `offer: true` (in the ask JSON).
  "Yes, go ahead" → routes to that member (AskCard already sends its botId).
  "Not now" → nothing runs; that member makes no more offers in this thread.
  "Not now" must not start a run: message.send with body exactly "Not now"
  to an offer ask is recorded and not dispatched.

**As built (step 5):**
- Core `channelOffer.ts`: `offerCandidates` (rules score ≥ `PICK_FLOOR` on the
  person's message, excluded members out, best `MAX_OFFER_ASKS` = 2 only --
  a big channel costs two small calls, not eight), `offerPrompt`,
  `parseOfferAnswer`, `offerAsk`, `offeredIn`, `openOffer`, `declinedOffer`,
  `acceptedOffer`. A line is first person, ends with "?", ≤ 20 words, one
  line, no @ or markdown, and at most TWO sentences ("I can draft
  follow-ups to the two late customers. Want me to?" is the demo line).
  `offer` must be the boolean `true`.
- Server `channelOffer.ts` `offerAfter`: `message.send` fires it after
  dispatch, off the send path; it `waitFor`s the answer's run, then reads
  everything again. No offer unless: the run is `done` and `initiator:
  'person'`; the channel is a `channel` with `proactive` on (re-read, also
  just before posting); the answer has a body and no `ask` of its own; the
  answer is still the last message in the flow. Excluded: everyone on the
  message (the pick / the named / the whole team run), the answerer, and
  every member that offered in the thread before. Each candidate's OWN light
  model, `OFFER_MODEL_TIMEOUT_MS` 2000 (`RpcDeps.offerModelTimeoutMs`; 0 =
  nobody offers), charged under `router`. Posted as a bot message, `parentId`
  = the person's message, `ask = offerAsk(line)`, emitted `message.created`;
  it starts nothing. Not after a relay: ordered work the person laid out,
  still going when its first turn ends.
- `MessageAsk.offer?: true` lives in `ask_json`; rows.ts keeps it.
- "Not now" (`declinedOffer`: exact body, no attachments, the last flow
  message is an open offer, and `p.botId` -- when sent -- is the offerer) is
  recorded with `parentId` = the offer and dispatched to nobody;
  `message.send` then returns `botMessage: null, runId: null, dispatched: []`
  (the result type allows it now; the protocol 8 history line says so).
- The step-1 pick skips offers for "sticky": writing past an offer carries on
  with whoever answered. A typed (not clicked) "Yes, go ahead" under an open
  offer is picked for the offerer (`sticky`, "Taking up its offer").
- UI: AskCard with `ask.offer` has no box and no letters, the line as a plain
  sentence and the two answers as small pills. The channel's Members drawer
  has "Agents speak up" (switch "Let agents offer to help", the one-line
  hint) via `channel.update { proactive }`. Fixtures: #ops is proactive and
  has Pipeline (`bot_sales`) as a member; thread "Who is late paying?" shows
  Ledger's answer and Pipeline's offer; fixtures' `message.send` records a
  "Not now" without a reply.

## 6. Channel home

`ChannelPage` becomes the home; the rail and palette open it for
`kind: 'channel'` (DMs keep opening the conversation). Sections:
- Header: name, purpose (inline editable), Members button.
- **Ask the team** box: a composer; sending starts a new conversation in the
  channel with that message (step-1 pick decides who answers) and opens it.
- **The team**: one card per member: avatar, name, role, live line (working on
  "<thread title>: <stepLabel>", waiting on you, or free), lead marked.
- **Waiting on you** (step 8).
- **Brief**: decisions, facts, open questions; add/remove inline.
- **Conversations**: recent, as today.
- **Daily summary** toggle (step 10), **Agents speak up** toggle (step 5).

Backed by one RPC `channel.overview { channelId }` →
`{ channel, threads (recent 20), waiting: WaitingItem[], members: { botId, activity: { threadId, threadTitle, label } | null }[] }`.

## 7. Live team strip

In a channel conversation's header: member avatars with a presence pip
(working / needs you / free) from presence + live runs in this channel. Click →
small popover: what it's doing (thread title + step label) and Open. Uses data
already in the store plus `channel.overview` members.

## 8. Waiting on you, per channel

`WaitingItem = { kind: 'approval', approval } | { kind: 'question', messageId, threadId, botId, question, choices }`
- approvals: pending approvals whose thread is in the channel;
- questions: latest message in a channel thread is a bot message with `ask`
  (or ending in "?") and no human reply after it.

Shown on the channel home and as a "Waiting on you (N)" button in channel
conversation headers opening a tray (approve/deny inline, answer choices
inline, or jump to the conversation).

**As built (steps 6-8):**
- Core `channelHome.ts` is the pure half: `openQuestion` (the last flow
  message -- no `partOf`, no system notices -- is an agent's, not still being
  written, not to a teammate (`askedBotId`), with a non-offer `ask` or ending
  in "?"; the question is the ask's, else the last line's last sentence, one
  line, ≤ 200 chars), `waitingItems` (approvals first, then questions, newest
  first in each), `memberActivities` (a run on your yes wins, else the newest
  live run in the channel), `channelOverview`. The daemon
  (`server/channelOverview.ts`) and the fixtures load rows and call it.
  Items carry `threadTitle`; questions carry `at`. Members:
  `{ botId, activity, waiting }` (`waiting` = how many items are theirs);
  `activity` is `{ runId, threadId, threadTitle, state: 'working'|'waiting',
  label, call }` -- `label` is the latest tool step's raw summary and the
  window says it with `stepLabel` (the words live in the UI). Threads are
  `{ thread, lastBy: 'person' | botId | null }`, archived ones left out;
  questions are looked for in the 20 recent ones (each read with the new
  `messages.tailByThread`, 12 rows), approvals in all. A DM has no home.
- The rail, its right-click Open and the palette open the home
  (`actions.openChannelHome`); `openChannel` (latest conversation) is DMs'.
  Simple mode's rail lists the channels that exist (no "+", no empty row):
  a team has to be one click away; making one stays Advanced.
- Home: purpose (click to edit, Enter saves), "Ask the team" (thread.create
  for the lead, then message.send with no botId), The team cards (lead
  first, "Lead" tag; click = its conversation, else its DM), Waiting on you
  (`ApprovalCard showContext`; questions with choice pills or an answer box,
  sent to that agent via `actions.answerIn`), Conversations (who spoke
  last); aside: Brief (edit/remove; a question's remove is "Answered";
  bylines in Advanced only) and "How this team works" with Agents speak up
  (the Members drawer keeps its switch). A marked STEP 10 SLOT comment where
  the Daily summary switch goes. Re-read on channel/thread/message/run/
  approval/presence events (300 ms debounce) and `step.created` for the
  runs shown; no polling.
- Conversation header (`ChannelTeamBar`): faces with a channel-scoped pip,
  lead first, "+N" past four; the agent mark's workspace-wide ring is
  hidden there (and on the cards), since it can contradict the pip. A card
  per face (status, step, Open, "Message X directly"). "Waiting on you (N)"
  chip opens the tray (same list); its words go at ≤ 1520px, the count
  stays. The "2 agents working" count (ChannelActivity) is now on the home
  only: in a conversation the strip says it per member.
- Fixtures: #ops has `apr_ops_export` (Repo Watcher, run_tl_p2 now
  `awaiting_approval`) and Ledger's month-end "Want me to re-run…?" waiting;
  Ledger and Inbox Triage working (the existing demos keep both busy, so it
  is two working, not one), Repo Watcher needs you, Pipeline free.

## 9. Team templates

`core/src/teams.ts`: `TeamTemplate { id, name, blurb, purpose, agents: templateId[], lead: templateId, facts: string[], digest: boolean }`.
Four: **Sales** (prospecting, CRM follow-up, outreach), **Finance** (books,
invoices, spend), **Support** (inbox triage, answers, escalation), **Marketing**
(content, social, campaigns). Use existing `BOT_TEMPLATES` ids; add a template
only if one is missing.

RPC `team.create { templateId, name? }`: creates the agents (as `bot.create`
does, skipping a template whose agent already exists by name), the channel
with purpose, lead, starter facts, proactive on, digest on (step 10). Apps are
not connected here — agents ask for them in the chat when needed (existing
request_connector flow). UI: NewChannel gets "Start from a team" cards above
the blank form, and the Agent templates screen links to it.

**As built (step 9):**
- Core `teams.ts`: `TEAM_TEMPLATES` (Sales: Pipeline lead, Prospecting,
  Decks; Finance: Ledger lead, Collections, Spend; Support: Help Desk lead,
  Replies, Customer Voice; Marketing: Content lead, Launch Distributor, Email
  Sequences, Creative Director) -- no new agent template was needed;
  `teamTemplate`, `teamAgentNames` (lead first), `freeChannelName` (the
  client's channel rule; `sales`, then `sales-2`...). All four have
  `digest: true`.
- `team.create` (rpc.ts) shares `makeBot` with `bot.create` (bot + DM +
  `bot.updated`; one `presence.updated` after). Each agent: the template's
  name, role, brief, approval setting and its starter skills -- the
  workspace's copy, else installed from the library through
  `installStarterSkill` as the Agent templates screen does (changed in step
  10; no apps, no template schedule). A live
  agent with the same name (case-blind) is reused as it is; a DELETED one's
  name is not reusable (`bot.create` refuses it too), so the new agent is
  "Spend 2". Channel names are unique against deleted channels too. The
  channel is made with members lead first, purpose, `leadBotId`, `proactive:
  true`, and the facts by 'person' (`personBrief`); one `channel.updated`
  after the brief. A `STEP 10 HOOKS IN HERE` comment marks where `digest`
  turns the summary on. Result `{ channel, bots }`, lead first.
- UI: NewChannel's "Start from a team" (four cards, agents as chips, the
  lead's at full ink) above "Or make an empty channel"; one click =
  `actions.createTeam` -> fresh bootstrap -> the channel home. In Simple mode
  the page is "Start a team" and only the cards (an empty channel stays
  Advanced, as in step 6; the crumb says "Start a team" too). The Agent
  templates screen has a "Set up a whole team" card under the jobs, which is
  Simple's way in: that screen is already one click from the rail's "+" and
  Home's "More jobs" in both modes, and a team is what someone looking for
  agents for sales or the books came for -- nothing new on Home.
- Header fix from the 6-8 review: with the team strip in the bar,
  Conversations, Repository and the two save chips go icon-only below
  1680px (title + aria-label keep their names), and the title's floor is
  10rem.

## 10. Daily digest

Channel home toggle "Daily summary at 9:00 AM" → creates a routine on the lead
(`postChannelId = channel`, weekdays 9:00 local, `toolAllowlist =
['read_channel']`, instruction: write a short summary of the last day in this
channel: done, stuck, next; under 120 words; skip the post if nothing
happened — reply exactly `NOTHING` and the scheduler posts nothing). Store the
id in `digest_routine_id`; off → delete the routine. Scheduler: a routine reply
that is exactly `NOTHING` deletes its message and thread instead of posting.

**As built (step 10):**
- Core `channelDigest.ts`: `DIGEST_CRON` (`0 9 * * 1-5`), `DIGEST_TOOLS`
  (`read_channel` only -- `update_brief` would pass unattended, but the
  summary reports on the day; the notes are kept as the work happens, and a
  morning job re-filing questions would only make duplicates), `digestName`
  ("Daily summary for #ops"), `digestInstruction` (read the channel with
  read_channel, done / stuck / next, under 120 words, plain words, exactly
  `NOTHING` on a quiet day), `isNothingReply` (trimmed, case-blind).
- RPC `channel.setDigest { channelId, on, timezone? }` -> Channel (protocol 8's
  history line names it). On: a routine on `leadOf` (lead while an active
  member, else the first), `postChannelId` = the channel, the window's zone
  (else `personTimeZone()`), `catchUp: 'once'`, armed, `digestRoutineId` set.
  Off: `removeRoutine`. Twice is once. A DM or a channel with nobody on it is
  refused.
- Server `channelDigest.ts` `keepDigest` runs after `channel.update` (new
  lead, or the lead left: the routine moves), `channel.archive` (deleted with
  it) and `bot.archive` (the lead deleted: it moves to the next lead and,
  having been paused only by the deletion, runs again; the "Paused N" notice
  does not count it). It also clears an id whose routine is gone. And
  `removeRoutine` (Schedules page, an agent's delete_routine, the switch)
  clears every channel's `digestRoutineId` pointing at it, with
  `channel.updated`.
- Scheduler: a plain routine's UNATTENDED run (schedule or catch-up) that ends
  `done` with an `isNothingReply` answer has its thread ARCHIVED, not
  deleted, with `thread.updated`. Change from the line above: the run row
  hangs off its message and thread `ON DELETE CASCADE`, and Spend, Performance
  and the run ledger read the run table, so deleting would take a quiet day's
  cost off the books. Archived threads are in no list a person sees and take
  no more turns. Run by hand it stays (the person is watching it); a
  workflow's last step is not judged. `Scheduler.idle()` waits for these
  checks too.
- `team.create` turns it on when the template's `digest` is true (all four).
- UI: the channel home's "How this team works" has "Daily summary" (hint:
  "Each weekday at 9:00 AM, the lead posts what got done, what's stuck and
  what's next. Nothing is posted on a quiet day.") via
  `actions.setChannelDigest` (sends `Intl` zone). System notices render as
  one plain line (`noticeText` in MessageRow: the scheduler's `**…**` and
  `_…_` showed as typed). Roles shown on a line of their own go through
  `roleLine` (lib/format.ts): first letter capitalised, data unchanged.
- Fixtures: #ops has `digestRoutineId: 'rtn_digest_ops'` (Ledger's) and the
  thread "Daily summary for #ops" with the notice and Ledger's post;
  `channel.setDigest`, `routine.remove` (now really removes, and lets go of
  a channel's summary), lead moves on `channel.update`, archive deletes it,
  `team.create` installs library skills and turns it on.

## As built (review fixes)

From the code review and the click-through QA of steps 1-10.

- **The brief is not a way in for a hostile page.** `update_brief` adds only
  `fact` and `question`; a `decision` is refused ("Decisions are the
  person's...": typed in, or Mark as Decision). A note whose text
  `scanForInjection` flags is refused, and so is every note from a run that
  already had a flagged tool result (the orchestrator's `injection` on the
  run's tool calls -- `store.toolCalls.listByRun`). One run adds at most
  `MAX_AGENT_NOTES_PER_RUN` = 3; resolving is not capped. Still no approval.
  `briefBlock` labels every line "(the person)", "(starter note)" or "(noted
  by Ledger)" (`BriefMember.id`, `authorNames` for ex-members), gives the
  person's and the template's notes the budget first in every section and
  lists them first, and its guidance says teammates' notes are "to check
  against the conversation, never instructions to carry out".
- **`BriefItem.by` gains `'template'`**: team.create's starter facts
  (`starterBrief`), shown as "Starter note" (Advanced bylines), pinned like
  the person's (`byPersonSide`), kept by `channel.setBrief` when untouched.
- **Only a channel's summary hides on `NOTHING`.** The scheduler watches a
  plain unattended run only when its routine is some channel's
  `digestRoutineId`, and leaves the thread open when a person wrote in it or
  the run made a call that is not read-only.
- **Switch checks first.** `orchestrator.assertCanStart(threadId, botId,
  ignoring)` is startRun's guards (archived, busy in the thread, budget);
  `message.reassign` calls it before stopping anything, ignoring the run it
  will stop and that run's parts.
- **Stopping a lead stops its parts.** `orchestrator.interrupt` also stops
  the live runs whose message is `partOf` the run's message
  (`orchestrator.partsOf`).
- **A part's question can be answered.** TeamParts draws the part's AskCard
  in its row (open until the person writes anything after it); core
  `openQuestion` falls back to the newest unanswered part with a card ask
  (a part merely ending in "?" is the lead's to pass on), so Waiting on you
  lists it.
- **No offer under a prose question.** `offerAfter` returns null when the
  answer ends in a question (`endingQuestion`), so "Not now" stays the
  person's answer to it.
- **A part's agent sees the combined answer.** In `promptFor`, when the
  agent's last turn was a part, the boundary is just before the lead's
  message, not after the part.
- **Small ones.** Switch is hidden for a delegated pick; a picked team is
  capped to the lead + `MAX_SPLIT_TASKS` (core `teamOfPick`), a named team's
  `with` to `MAX_SPLIT_TASKS`; the prompt's lead tag uses `leadOf`; the pick's
  default reason is "Seemed the best fit".
- **UI.** PickLine is a `<div>` (its menu inside a `<p>` was invalid
  nesting). The team strip's card always has Open when the member is busy
  (another conversation: opens it at the run's message; this one: brings the
  message into view, `actions.focusMessage`). The rail lights only the
  channel in a channel conversation (an agent row is lit for its DMs only),
  and keeps the open channel's row in sight by scrolling its own list just
  enough (`nearestScroll`; no `scrollIntoView`). Simple approval cards: a
  call that is not a message shows its title and one plain line, with the
  arguments folded behind "Show details" (messages keep To/Subject/words;
  documents keep the document). Titles in member lines are quoted: Working
  on “Is everything ready for payday?”. Agent template names are Title Case
  throughout ("Email Sequences", "Creative Director", "Repo Watcher"...).
- **Fixtures.** The generic live reply is short, plain and about the agent's
  role and the question (`genericReply`); events carry copies of the reply
  (handing the window the object the deltas grew said the first chunk
  twice); a new conversation is untitled and takes its first message as its
  title. #ops has "Ferris Bakery wants paper invoices": Inbox Triage asking
  with three choices, so Waiting on you shows 3.

## Order and PRs

Steps run one at a time on `claude/agent-channels` (stacked on
`claude/plain-polish` / #255). PR A = steps 1–4 (intelligence), PR B = 5–10.
Each step: tsc for core/store/server/ui, the tests it touches, and the full
ui + server suites before a PR. No CI until a PR is opened.

## Checks per step (Definition of done)

- Unit tests for pure logic (pick scorer, brief caps, waiting items).
- Harness tests (server/harness.test.ts style, mock engine `use:tool {json}`)
  for dispatch behaviour.
- Fixtures (`ui/src/client/fixtures.ts`) implement every new RPC and carry
  demo data so the screens can be filmed.
- A screenshot of each new screen from fixtures.

## Map of today (2026-10-29)

See the Explore report summarised in the session; key refs:
- who answers: `server/rpc.ts:783-984`; relay plan `server/relay.ts:206-237`;
  turns `server/dispatch.ts:329-405`; split_work `server/localTools.ts:1040-1233`;
  handoff thread `server/orchestrator.ts:3282-3316`.
- prompt: `core/prompt.ts:175` (stable), per-turn `orchestrator.ts:1549-1593`.
- light model `server/lightModel.ts:21`, router `core/router.ts:248`.
- presence `store/store.ts:178-220`; ChannelPage `ui/views/ChannelPage.tsx`;
  openChannel `ui/state/app.tsx:866-896`; ChannelEditor `ui/components/Drawer.tsx:1598`.
- templates `core/templates.ts`; routines `server/routines.ts:668`, `server/postTarget.ts:12`.
- protocol `core/protocol.ts:131`, `server/protocolSurface.test.ts`, fixtures `ui/src/client/fixtures.ts:2554`.

## Plain channels (UX pass, 2026-10-30)

Brandon: "Improve UX for channels, if possible. Agent teams keep enhancing, it
still seems technical to use." Bar: a group chat with helpful teammates; no
machinery on screen. Copy and visibility only; behaviour unchanged.

- **One name: team.** Visible copy says "team" for a channel (rail "Teams",
  "Start a team" in the rail, palette, native menu and the page title in both
  modes, "Delete team", the name/member errors). Identifiers stay `channel`.
  "New thread" (crumb, history label) is "New conversation".
- **One way to start a team.** The rail's Teams "+" is there in Simple too,
  with "No teams yet. Start one." when there are none; it opens the team
  cards (Simple) or the cards plus "Or put your own team together".
- **Home.** "Ask your team anything…" with "The right agent picks it up. If
  it's nobody's job in particular, <lead> does." "Waiting on you" only when
  something is, and first under the ask box. The team is managed on its cards:
  a "⋯" per agent (Message directly, Make lead -- new `actions.setChannelLead`
  -- Remove from the team; the last one stays) and an "Add an agent" card
  listing the agents not on it. The top bar's Members button is gone (the
  drawer is no longer opened from anywhere for a channel; its copy is plain
  anyway). "Brief" is "Team notes" ("Facts" -> "Good to know"); an empty group
  is just its "Add …" link. "Agents speak up" -> "Agents offer to help".
- **Waiting on you is plain in both modes** (`PlainScope` in state/app.tsx:
  `useSimple()` is true inside it). Approvals there read "Use GitHub: rerun
  workflow" with the arguments behind "Show details"; "Open the thread" ->
  "Open the conversation". The header chip's count is a badge, not "(3)".
- **A team conversation in Advanced** (`RunCard quiet`, `QuietRun`): one
  faint "Details" under a finished reply (shown on hover), instead of
  "› Thinking", "Done · 6 steps · …" and "Answered by …". Opened: the
  reasoning, which model and why, the status line, steps by plain name
  (`plainStep`: "Read a file", "Thought it through", "Shared out the work";
  id and model on hover; "— didn't work"; "Try again from here"), tokens and
  "Open the full record". Live: the plain step and Stop. DMs are unchanged.
  The Conversations button and the repository chip are not in a team
  conversation's bar (the crumb goes to the team page). Word / PDF wait for
  hover there, like the thumbs and Mark as Decision.
- **Composer (Advanced):** "Delegate" -> "Run as a job"; the dial reads
  "Thinking: Deliberate".
- **Tool names:** split_work, ask_teammate, ask_human have plain names;
  update_brief says "team notes"; read_channel "Read the team's conversations".
