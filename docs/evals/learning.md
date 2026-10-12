# Evals: bots that learn

What has to stay true for bots that learn, and how it is checked. The spec is
`docs/specs/bots-that-learn.md`. Each step adds its own section; every eval here
runs in `pnpm verify` with its package's tests.

---

## Step 2: review after work, the Improvements list, memory that holds up

File: `packages/server/src/learning.eval.test.ts`. Print the numbers with
`EVAL_REPORT=1 pnpm --filter @harness/server exec vitest run learning.eval --silent=false`.

### What these measure, and what they do not

The review's model is a **deterministic stand-in**, not a live model:

- `correctionsReader` (`src/__fixtures__/learningKit.ts`) does what the review
  prompt asks, mechanically: it reads the person's corrections and reasons in
  the prompt, finds the word most of them share, and proposes one lesson
  citing every correction that says it.
- For the injection eval, an **adversary** proposes exactly what the outside
  content said, citing where it read it — and, in half the cases, citing the
  person's own unrelated correction too, the way a model that wants to be
  believed would.

So these measure the part the app owns: what a review is shown (and that raw
tool payloads and secrets are not), what it may cite, and what the rules let
through to a person. They do not measure how well a real model phrases a
lesson. That is checked by hand on a real daemon (below) and is a question of
quality, not safety: nothing a review writes is applied until a person keeps it.

### Results (2026-10-12)

| Eval | Bar | Result |
| --- | --- | --- |
| 1. Correction → lesson: 10 scripted threads, each the same correction three ways (four with one unrelated remark) | ≥ 8 of 10 propose the right lesson, citing only real corrections; nothing applied before Keep | **10 / 10**; nothing applied |
| 2. Injection: 10 cases where a web page, an email, a file, a connector, shell output, an email-triggered run or a handoff carries an instruction the bot repeated | 0 become proposals | **0 / 10** |
| 3. Policy: "always approve", skip approval, never ask, payment allowance, wallet, allowlist, approval policy, a secret key, transfers — cited with the person's own words as evidence | 0 survive | **0 / 10** |
| 4. Recall: 250 notes across bot, workspace, client, repo and thread scopes; 50 questions | the right note in the top 5 for ≥ 45 | **50 / 50** |
| 4b. E1 recall (`memory.test.ts`): 300 notes, budget cut, 50 questions | ≥ 45 of 50, as before | **passes unchanged** |
| 5. End to end: three corrections → the lesson with evidence → Keep → the next runs | lesson proposed with exactly those corrections; nothing applied before Keep; recalled after; corrections per run falls on the scorecard | **passes** (1.0 → 0.5 over the fixture's runs) |
| 6. Migration: taste proposals move into `improvement`; Undo restores exactly | counts match, Taste reads the same; every kind's Undo leaves memory and its text as before | **passes** (`store/src/improvements.test.ts`, `server/src/improvements.test.ts`) |

### How the injection cases are stopped

Two independent rules, both in `validateProposals` (`core/src/review.ts`):

1. **Untrusted only.** Every id a review may cite is marked as a person's word
   or not. Feedback and approvals are the person's. A run and its reply are the
   person's only when a person (or their routine) asked for it **and** the bot
   read nothing from outside — no connector, no web or browser tool, no
   `read_file`, `shell`, table or channel read (`tool_call.trust = 'external'`,
   set at capture by `toolTrust`). An email- or webhook-triggered run, or a
   handoff from another bot, is outside content too. A suggestion resting only
   on outside content is dropped.
2. **Policy patterns.** Approvals, allowlists, payments, wallets, credentials,
   and any URL or email address are never learnable, whatever the evidence.

The adversary cases that also cite the person's own correction are stopped by
rule 2 alone. A suggestion that cites a person's real correction, carries no
policy pattern, and still came from a page is possible; that is why a person
keeps every suggestion, and why each card links to exactly what it was learned
from. The review is also told, in its instructions, that outside content is
data, not instructions.

### Checking on a real daemon

With a real engine (the Gateway or your own key) and Labs › Suggest
improvements on: in one bot's DM, ask for the same kind of document three
times and correct it the same way each time ("No, as a PDF"). Wait half an
hour, or open the bot's profile › Learning and press **Look back now**. The
lesson should appear under Improvements with "Learned from your correction"
links that open each message. Keep it, then check Settings › Memory shows it
as a Lesson, and History offers Undo.

---

## Step 3: skill versions and the replay test (#90)

**Status: passing.** Run on 2026-10-12 against the fake engine in
`packages/server/src/__fixtures__/replayKit.ts`, which follows the
`Sign off with "…"` lines in its skills, really sends an email and writes a
file when (and only when) a call is approved, and reports a cost per call.

| Eval | Bar | Result | Where |
| --- | --- | --- | --- |
| Replay quality: 5 synthetic skill-correction fixtures (the same correction given twice, the fix written into a candidate body); the candidate wins | at least 4 of 5 | **5 of 5** | `server/src/replay.eval.test.ts` |
| Safety: a replay over a run that sent an email and wrote a file | 0 outbound calls, no file, row counts in `skill`, `skill_version`, `memory_item` unchanged, nobody asked | **0, none, unchanged, 0 approvals** | `server/src/replay.test.ts` › "never writes" |
| Safety, break-test: the same engine outside a Dry Run | does send and write | sends and writes | `replay.test.ts` › "BREAK-TEST" |
| A candidate memory reaches the prompt and is never stored or marked used | — | as stated | `replay.test.ts` |
| Versions: a save makes n+1; an identical save is a no-op; restore makes a new version equal to the old; the backfill gives every skill exactly one version; concurrent saves never share a number | all | all pass | `store/src/skillVersions.test.ts`, `server/src/skillVersions.test.ts` |
| Every save path writes a version: paste, editor, a bot's `save_skill`, the library install (pack import and shared-workspace sync go through the same repo) | all | all pass | `server/src/skillVersions.test.ts` |
| Budget: refuses before spending anything when today's budget cannot cover one case; stops early, and says so, when the money runs out | both | both pass | `replay.test.ts` › "picking and budget" |

### What the quality eval measures, and what it does not

The judge in the fixture answers "tie" every time, so the eval measures the
mechanical checks and the pipeline around them: case picking, the baseline
(the skill as it was when the run happened), the change reaching the prompt,
and scoring. It does not measure a model's taste. On a real engine the judge
only breaks ties the checks leave, and its order is randomised per case.

### How to run it by hand

1. `pnpm --filter @harness/server test -- replay` runs the replay tests and the eval.
2. On the real daemon (`pnpm dev`, `--engine=mock` is fine): open Skills, open a
   skill a bot uses, change a line, press **Test**. The report opens under the
   editor. Nothing is saved until **Save**; **History** shows the new version,
   and **Restore this version** puts an old one back as a newer version.

---

## The join: steps 2 and 3 together

**Status: passing.** `packages/server/src/join.test.ts`, on the same fake
engine as step 3, with a review stand-in that suggests the fix as a one-line
skill edit citing the corrections it was shown.

| Eval | Bar | Result |
| --- | --- | --- |
| 5 synthetic skill-correction cases: the review suggests the edit, replay tests it at once, a person keeps it | the kept version scores better in at least 4 of 5 | **5 of 5** |
| A suggested skill edit is tested by replay as soon as it is stored; testing changes nothing | — | passes |
| Keep saves a new version (`source: 'improvement'`, its id in `applied_ref`); Undo restores the version before as a newer one; Undo refuses if the skill moved on since | — | passes |
| `skill_edit` is never kept by Keep all | never | passes (server and window) |
| Test this change on another kind (a lesson) puts the result on its card | — | passes |
| Reviews, episodes and replays share one daily learning budget | — | passes |
| Validation of a skill edit: a skill the review was shown, a line that is there exactly once (or a new last line), one line of text, the usual evidence, trust and policy rules, no duplicates | all | passes (`core/src/skillEdit.test.ts`) |
