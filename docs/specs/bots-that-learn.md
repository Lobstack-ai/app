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

## Phase 2: review after work, the Improvements list, memory that holds up (#88, #89)

- `improvement` table (migration 42) replacing `taste_proposal`:
  `kind` memory_add | memory_edit | memory_forget | lesson | taste | skill_edit;
  `source` detector | review; `status` proposed | kept | edited | rejected | expired.
  Applied through the memory and skill repos (`MemoryEvent` source `improvement`).
- Review engine (`server/src/review.ts`): after 30 quiet minutes or nightly; a pure,
  capped (~12k tokens) input; the Light tier; $0.05/bot/day default; up to five
  proposals as strict JSON, each with evidence ids.
- Validation drops: no or unknown evidence; duplicates; over 300 characters;
  evidence only from **untrusted content** (`tool_call.trust = 'external'`); and
  instruction-override or policy patterns. Approvals and payment rules are never learnable.
- Improvements list: Home › Needs you, and the bot's Learning section. Keep, Edit
  and keep, Reject; batch keep only for memory_add and lesson; skill edits always
  individually; 7-day undo; proposals expire after 14 days.
- Memory: `episode` kind (written directly, 90-day expiry unless used); `client` and
  `repo` scopes (closes #63); `confidence` and `evidence_json` on items; one tested
  recall-ranking function; hygiene only by proposal.

## Phase 3: skills that improve, and the proof (#90)

- `skill_version` and `skill.current_version` (migration 43); history, diff, Restore.
- `skill_edit` proposals as minimal diffs of SKILL.md, with evidence.
- Replay (`server/src/replay.ts`): up to 3 past runs, each re-run in Dry Run with and
  without the change; mechanical checks plus a Light-model rubric; "Better in 2 of
  3 · cost $0.03". Never touches real systems (asserted).
- Kept improvements marked on the scorecard's trend lines.

## Settings, cost and safety

- Labs › Bots that learn: on in phase 1 (it only measures); review and proposals off
  by default until phase 2 ships.
- Per bot: learning on/off, a daily learning budget, which kinds it may propose.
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
