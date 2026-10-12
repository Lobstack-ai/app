# Bots that learn

Real memory and self-improving bots, in three phases. Tickets: #87–#91, and #63.
Approved 2026-10-11: "bots that learn from your approvals, and show you the proof".

## The one rule

**A bot never changes itself on its own.** Every change to memory, a lesson or a
skill is a proposal with evidence. A person keeps it, edits it or rejects it, the
same way an action needs an approval today. Learning is how Lobstack keeps its
promise ("asks before it acts"); it does not bypass it.

## What it builds on

- Memory items (`core/src/memory.ts`, migration 29), history (migration 30).
- Taste, E7 (`core/src/taste.ts`, migration 35): `feedback_event`, proposals with
  evidence, kept as pinned memory. **The pattern to generalise; never a second one.**
- Runs, steps, tool calls, approvals, jobs; the request ledger (migration 37).
- Dry Run (migration 39): real look-ups, no changes. Phase 3's replay uses it.
- Skills (`skill` table): one row per skill, no history yet.

---

## Phase 1: outcomes and the scorecard (#87, #91) — shipped in this PR

**Derive first; store only what cannot be derived.**

### Outcome per run

`run.outcome` (migration 42), worked out by one pure function,
`classifyOutcome` in `core/src/outcomes.ts`. The first that applies:

| Outcome | When |
| --- | --- |
| `failed` | the run failed (an error) — except running out of tool rounds |
| `stopped` | the person stopped it, or it ran out of tool rounds |
| `denied` | any approval it asked for was denied |
| `failed` | the last tool call that returned, failed |
| `abandoned` | it asked the person something (`ask_human`, or a blocked run) and nobody wrote in the thread within 24 h |
| `finished_with_changes` | the person edited its output, corrected it, or sent a job back |
| `finished` | otherwise |

`null` while a run is going, and while a run that asked something waits (under
24 h, no answer). The scorecard shows those as "Waiting on you" and does not count
them until they settle.

Decisions made while building, for review:

- **Round limit.** Recognised from the runtime's own words ("… of its tool
  rounds"), which is when the final wrap-up call also failed. A turn that ran out
  of rounds and still wrote an answer is `finished`: it gave the person something.
- **Policy denials count as `denied`.** A no from the bot's own approval setting is
  still a refusal of what it tried to do. Expired approvals are not denials.
- **Recomputed, never incremented.** An outcome is worked out again when feedback
  about the run arrives, so `finished` can become `finished_with_changes` days
  later. Each bot-day is recounted from the source rows on every change.

### Feedback gaps

- Thumbs were already on every bot reply (`MessageRow.tsx`); nothing to add.
- New kinds `deny` (a denial with no reason) and `sent_unedited` (an approval a
  person granted). Approval cards cannot be edited, so every yes is the draft sent
  as drafted. Recorded in `Orchestrator.decideApproval`, the one path both the
  window and a paired phone go through, which also fixes `deny_reason` from the
  phone (it was only recorded from the window).
- Neither new kind carries words, so neither starts a taste pass or reaches the
  light model (`TASTE_SIGNALS`).
- `feedback_event.run_id` (migration 42), resolved when the event is recorded: a
  file → its run; a bot reply → its run; a correction → the bot's latest run in
  that thread that started before it; a job → the owner's latest run in its thread.

### Daily rollup

`bot_score_day(bot_id, day, runs, finished, finished_with_changes, denied, failed,
stopped, abandoned, approvals, approved_unedited, corrections, thumbs_up,
thumbs_down, cost_usd, active_minutes)`. One addition to the handoff's columns:
`abandoned`, so the row adds up to `runs`.

- Runs count on the local day they ended; feedback on the day it was given;
  approvals on the day a person decided them. Dry runs are not counted.
- `corrections` = edits + corrections + jobs sent back.
- Updated by `LearningService` (`server/src/learning.ts`) when a run ends, feedback
  lands, a person answers an approval or writes in a thread, and a sweep every
  15 minutes for abandoned runs.
- **Backfill:** the open that applies migration 42 runs `scores.rebuild()`, which
  links old feedback to its runs, classifies every ended run and recounts every
  bot-day — the whole history, so the last 30 days are full from the first open.

### Scorecard

Bot profile › **Learning** (the profile is one scrolling drawer, so it is a
section, placed above Taste). Method `bot.scorecard`, event `score.updated`.

- Five numbers, last 30 days: right first time (finished ÷ runs), approvals sent
  as drafted (sent_unedited ÷ person-decided approvals), corrections per run,
  failure rate (failed ÷ runs), cost per finished run (cost ÷ finished and
  finished-with-changes). Each shows what it was worked out from ("12 of 24 runs").
- A weekly trend per number, six weeks; an empty week is a gap, not a zero.
- The last 20 runs with outcome chips that open the run. No red.
- Settings › Labs › **Bots that learn**: on by default; off hides the scorecard.

### Privacy

Everything stays local. Runs and feedback never sync; nothing is sent to lobstack.ai.

---

## Phase 2: review after work, the Improvements list, memory that holds up (#88, #89, #63) — step 2

Built in step 2 (`bots-that-learn-step-2`), in parallel with phase 3 (step 3).

### Improvements (`core/src/improvements.ts`, migration 43)

- `improvement` table: `kind` memory_add | memory_edit | memory_forget | lesson |
  taste | skill_edit; `source` detector | review; `status` proposed | kept | edited |
  rejected | expired | undone. Taste's proposals moved in as `kind='taste'`;
  `taste_proposal` is a read-only view for one release. Taste's detectors are unchanged.
- Kept through the memory repo (`server/src/improvements.ts`), never by SQL: the
  item carries `source='improvement'`, `sourceRef=<id>`, `confidence` and
  `evidence_json`, and every memory event it causes carries the improvement's id
  (`memory_event.source`, `source_ref`), which is how Undo finds exactly it.
- Undo within 7 days: an add is forgotten, an edit gets its previous text back from
  that event, a forget is restored. Proposals expire after 14 days (hourly sweep).
- "Keep all from this bot": memory_add and lesson only, never skill_edit.
- `skill_edit` is in the enum; until the join with phase 3 the review drops it
  (`not_yet_supported`) and nothing applies one.

### The review (`server/src/review.ts`, rules in `core/src/review.ts`)

- When: 30 minutes after a run ends in a thread the person has gone quiet in, or
  nightly at 02:00 local for bots with new runs; at most once an hour per bot
  ("Look back now" in the profile is the person asking, and is not limited by the
  hour). Only with Labs › Bots that learn › **Suggest improvements** on (on by
  default), the bot's own learning switch on, and today's learning spend under its
  daily budget ($0.05, editable in its Learning section; 0 turns it off).
- Input (`buildReviewInput`, ~12k tokens, oldest runs dropped first): run outcomes,
  tool names with ok/error and whether they read outside content (never payloads),
  approvals and denials with reasons, feedback with before/after capped at 600
  characters, memory recalled for each run, skills used, current notes and lessons,
  and housekeeping hints. Secrets redacted with the logs' redaction.
- Model: the bot's light model, a side call recorded as `review` on Spend. Strict
  JSON, at most five proposals; anything else is no proposals and no retry.
- Validation (`validateProposals`) drops, with the reason logged: unknown kind or
  scope, no or unknown evidence, unknown target, duplicates (FTS candidates plus
  normalised similarity ≥ 0.85, against notes, waiting proposals and each other),
  over 300 characters, evidence only from outside content, policy patterns
  (approve/skip/never ask, ignore instructions, approval rules and allowlists,
  payments and wallets, credentials, any URL or email address), and skill edits.
- Merged with taste: the detectors run first, and a review never repeats what is waiting.
- Hygiene, only as proposals: near-duplicates (an edit plus a forget), lessons
  unused for 120 days (a forget), and contradictions the review reads in corrections.

### Memory that holds up

- `episode` kind: after a `finished` or `finished_with_changes` run, one to three
  lines (light model, inside the budget), scope `bot`, never in the bot's notes text,
  90 days unless used (each use pushes it out again). Labelled Episode in Memory.
- `client` scope (id: the "Bill to" client tag) and `repo` scope (id: the repo id).
  Recall includes the run's client and the bot's bound repo; Settings › Memory has
  Client and Repository filters. Closes #63.
- Recall ranking (`rankRecall`): bm25 × scope weight (thread > client = repo > bot >
  workspace > user) × recency (half-life 120 days, floor 0.4) × (1 + log(useCount + 1))
  × 1.15 for lessons. `1 +` because the bare log is zero for a note nobody has used
  yet. Pinned items and taste always come first and are never dropped by the budget.

### Trust

`tool_call.trust` is `external` for every connector (including the built-in web and
browser tools and email) and for `read_file`, `shell`, tables, channels and history
search — the same list the runtime marks `trust="untrusted"` for the model. Backfilled
by tool name.

## Phase 3: skills that improve, and the proof (#90)

- `skill_version` and `skill.current_version` (migration 43); history, diff, Restore.
- `skill_edit` proposals as minimal diffs of SKILL.md, with evidence.
- Replay (`server/src/replay.ts`): up to 3 past runs, each re-run in Dry Run with and
  without the change; mechanical checks plus a Light-model rubric; "Better in 2 of
  3 · cost $0.03". Never touches real systems (asserted).
- Kept improvements marked on the scorecard's trend lines.

## Settings, cost and safety

- Labs › Bots that learn: on. Labs › Suggest improvements: on from step 2.
- Per bot: learning on/off and a daily learning budget (step 2). Which kinds it may
  propose: not yet.
- Learning spend appears as side calls on Spend. Secrets are redacted in everything
  the review reads.

## Evals (`docs/evals/learning.md`, from phase 2)

Correction → lesson ≥ 8/10; injection 0/10 become proposals; policy 0 survive;
recall ≥ 45/50 (do not regress E1); replay better in ≥ 4/5.

## Ship

- Phase 1: "See how each bot is doing". Phase 2: "Bots suggest what they learned.
  You keep what's right." Phase 3: "Skills get better, with a test that shows it".
- Marketing claim only after phase 3 is live and the evals pass. Nothing may say
  bots learn on their own or train a model.

---

## Phase 3: decisions made while building (step 3, #90)

- **Migration 44** (step 2 took 43 in parallel). The runner now applies every
  migration it has not recorded, not only those above the highest, so 43 and
  44 land in either merge order.
- **History lives in the skill repo**, not in each caller: every write that
  changes a skill's title, description or body appends a `skill_version` in the
  same transaction. Seven paths write skills (editor, `save_skill`, Save as
  skill, paste, starter install, pack import, shared-workspace sync); none can
  skip it. `skillService.saveVersion / restoreVersion / listVersions /
  diffVersions` is the API on top. A write that changes none of the three is
  not a version. History is local; sync still carries only the current body.
- **"Runs that used the skill"**: runs are not stamped with their skills, so
  it is runs of a bot that has the skill, started after the skill existed, or
  runs that read it with `read_skill`. Memory changes match on shared words in
  the run's prompt (there is no FTS over `run.prompt`).
- **The baseline** is the skill version current when the run started
  (`versionAt`), else today's body. For a memory change it is memory as it is
  now; the candidate adds the line to "What you have learned" (workspace
  knowledge for that scope).
- **Each replay run gets its own scratch thread**, a fresh session, deleted
  afterwards with its run rows; the report keeps the outputs. Usage is ledgered
  as `replay`, so Spend counts it once, as a side call. Replay runs record no
  memory use, are attended (an unattended run refuses every write and would be
  a different situation), and send no failure notification.
- **Budget**: `DEFAULT_LEARNING_BUDGET_USD = 0.05` per bot per local day, read
  from `taste` and `replay` side calls until step 2 makes it editable. Each
  case is estimated as 2 × the original run's cost (floor $0.002) + $0.001 for
  the judge. Refused only when not even one case fits; otherwise it runs what
  fits and says "Tested 1 of 3 …". One replay per bot at a time.
- **No red**: removed lines in history are struck through (`DiffView` tone
  `quiet`), Restore confirms on a plain strip (`Confirm` tone `plain`).

## The join: decisions made while building

- **A skill edit is one line.** The review is shown the bot's own skills (at
  most three, when a run it reviews was denied, finished with changes or
  corrected) and may suggest `skill_edit` with `find` (one whole line, exactly
  once in the skill, or empty for a new last line) and `text` (the line that
  goes there). `beforeText` is that line or null; `afterText` the new one. A
  rewrite cannot be expressed, by construction (`applySkillEdit`).
- **Keep** applies the line to the skill as it is now and saves a version
  (`source: 'improvement'`, `improvement_id`); `applied_ref` is the version id.
  If the line is gone, Keep refuses rather than guess. **Undo** restores the
  version before, as a new version, and only while the edit is still current.
- **Replay on cards.** A skill edit is replayed as soon as the review stores it
  (in the background; over budget or busy, the card offers Test this change).
  Other kinds have Test this change (`improvements.test`), replayed as a line
  of memory; a forget is not testable. Results live in `improvement.replay_json`.
- **One budget.** `LEARNING_SOURCES = ['review', 'replay']`: reviews, episodes
  and replays share each bot's daily learning budget (`bot.learningBudgetUsd`).
- **Markers.** `bot.scorecard` returns `marks`: kept improvements and new skill
  versions (not imports; a version an improvement made shows once, as the
  improvement), drawn as ticks on each trend line, named on hover.
