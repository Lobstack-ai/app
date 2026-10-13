# Earned autonomy (bots that learn, step 4)

"AI coworkers that earn trust like a new hire." A bot that keeps asking for the
same thing, and keeps getting a clean yes, offers to stop asking. A person keeps
or rejects the offer. One mistake on that thing and the bot asks again. Some
things can never be earned.

Builds on steps 1–3 (`docs/specs/bots-that-learn.md`). Evals:
`docs/evals/learning.md`, step 4.

## The one rule, still

A bot never changes itself on its own. Earned autonomy is an `improvement` like any
other (`kind: 'autonomy_grant'`): proposed with evidence, kept by a person,
undoable. Taking a permission back is the only automatic change, and it always
makes the bot ask more, never less.

## The unit of trust

The "Always allow" key, `ruleFor(ask)`: kind, server, target and, for a connector
call, a fingerprint of the exact arguments and the tool's schema
(`runtime/src/wire.ts callFingerprint`). `core/src/autonomy.ts shapeOf` reads the
same key back from an approval row. There is no second, looser notion of "the
same action": `pnpm test --filter core` is not `pnpm test --filter server`.

## Track record (`trust_record`, migration 45)

`trustRecord(observations)` in core, pure. One observation per decision on the
shape: a person's yes or no, or an earned permission's own use, joined with what
happened after (a correction, edit or send-back on the run; the run failing).

- **Evidence** is a person's yes in a run a person or their routine started,
  before the run read anything from a connector, the web or a page. A yes that
  is not evidence neither counts nor breaks a streak.
- **Streak:** clean yeses in a row, newest first; a deny, correction or failure
  ends it. `streakDays`: distinct days within it.
- Stored per (bot, shape) as a cache, worked out again from the source rows on
  every approval, correction and run end (`repos/trust.ts rebuild`), and in full
  by the open that applies migration 45.

## Never earnable (`NEVER_EARNABLE`, hard-coded, one test each)

Payments (and any money connector), deletes (shell `rm`/`git branch -D`/…, a
write that deletes, any tool named delete/remove/…), settings and credentials
(setup, triggers, memory, tools named for settings/keys/permissions/connectors),
desktop control, `git push` to the default branch or forced or without a
destination, and a connector call with no fingerprint (the Copilot engine reports
no arguments, so its shape would be every call to the tool). A message to a
recipient needs at least 5 approved sends to them (the fingerprint pins the
recipient). Shell grants are attended-only, and the unattended shell hard stop is
untouched. Checked when an offer would be made, when it is kept, and on every
use.

## The offer

`proposeAutonomy` (pure), run when a person's yes is recorded (no model call; it
costs nothing). All of: 10 clean yeses in a row over at least 3 days; no deny,
correction or failure in 30 days; earnable; no live grant or waiting offer; not
rejected in the last 30 days. Thresholds: `AUTONOMY` in `core/src/autonomy.ts`.

The card: "Repo Watcher has asked 12 times to run `pnpm test --filter core`. You
said yes every time, with no changes. Let it do this without asking?" Evidence
links to the approvals; "12 clean yeses over 4 days"; **Keep**, **Keep for 7
days** (a trial that ends on its own), **Reject**. Never edited, never kept by
Keep all. The model review can never propose this kind (`DETECTED_ONLY_KINDS`).

## Grants and the gate (`autonomy_grant`, migration 45)

`applyApprovalPolicy` takes `earned` from the orchestrator (`store.grants.live`
for exactly this shape, re-checked against `NEVER_EARNABLE`). It sits **below
every hard stop** (triggers, the computer, setup, memory, money, unattended shell
and browser clicks) and above the generic "nobody is here" refusal. A call whose
target had to be redacted never matches. The approval row is decided by `policy`
with `decidedByName: grant:<id>`: the run trail, the card and the approval history
say "Approved by an earned permission". Uses are counted.

**Taken back automatically** when a person says no to the shape, corrects or sends
back a run a grant acted in, a granted call fails (or its run does), or a trial
ends; and by Undo of the improvement or **Revoke**. One plain line in the thread:
"Repo Watcher will ask again before it does this: run `pnpm test --filter core`,
because you corrected it."

Grants are local to the machine that kept them and never sync, like proposals.

## Where people see it

- Bot profile › Learning: **Does without asking** (live permissions with uses, a
  trial's end, "only while you're here" for commands, Revoke; History with reasons),
  and a per-bot switch.
- Approval cards: "8 of 10 toward asking less" when a clean yes or two away.
- Scorecard: a sixth number, **Asks per run** (approvals a person answered ÷
  runs), and ticks where permissions were kept or taken back.
- Settings › Labs › Bots that learn › **Let bots earn autonomy**: on. Off: no new
  offers; kept permissions keep working until revoked.

## Decisions for Brandon

1. Thresholds: 10 clean yeses over at least 3 days; nothing wrong in 30 days.
2. Shell grants are attended-only; the unattended hard stop stays.
3. A new recipient is never earnable until 5 approved sends.
4. "Keep for 7 days" trial grants.
5. The daily learning budget: see the evals doc (estimated $0.15 for a full
   three-case replay on the default models; $0.05 today).
