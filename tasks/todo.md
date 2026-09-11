# The receipt's baseline, and the word for it

## Where this starts

Two gateway adapters were written. `packages/runtime/src/lobstack.ts` (PR #8)
is merged and is the one that stands: it has a real MCP client, it keeps the
credential across the apex redirect instead of rewriting the URL, and it reports
`CostBasis = 'metered' | 'estimated' | 'unpriced'` — which separates "we
estimated this" from "the Gateway could not price it" and is a better design
than a bare `costUsd: number | null`.

The other, `gateway.ts` on `claude/gateway-engine-plan` (PR #10), is a second
implementation of the same thing. PR #10 is closed. Nothing is ported from it.

What main genuinely cannot know is newer than main: the Gateway's receipt now
carries `baseline_model`, `baseline_reason` and `baseline_cost_usd` beside
`cost_usd` and `savings_usd`.

## Why the reason is the whole point

`savings_usd` is a subtraction and the reason is the only thing that says what it
was subtracted from.

- `named` — the caller asked for a model and the router served a cheaper one.
  Like for like. A saving in the ordinary sense.
- `plan_ceiling` — the caller sent `auto`, which names no model, so the Gateway
  measured against the priciest model the plan allows. A real comparison, and
  **not one the customer asked for.**

Main carried `savings_usd` with no reason beside it, so the two would have
rendered identically. That is the overstatement this codebase has spent days
removing.

## Plan

- [x] `LobstackUsageExtension` gains the three baseline fields, parsed off
      `x_lobstack`, rejecting any reason it does not recognise
- [x] `UsageDelta` carries them; `CostBasis` untouched
- [x] `Step` carries them; SQLite migration v4 adds four nullable columns
- [x] One helper decides the word — `describeSaving` in `pricing.ts`
- [x] Every render site calls it: step row, run footer, Spend
- [x] Tests: named renders as saved, plan_ceiling does not, a missing reason is
      unnamed, and the fields survive a round trip through the store

## Review

**The decision lives in `packages/core/src/pricing.ts`.** `describeSaving` takes
anything carrying a baseline and returns `{ label, usd, note }`, where `label` is
`saved` only for `named` and `vs ceiling` for everything else — `plan_ceiling`,
and a reason the receipt did not give. A missing reason resolving to the
flattering case is the bug, so it resolves to the other one. `combineSavings`
rolls several up and delegates the word back to `describeSaving`: the reason
survives a sum only when every contributing part is `named`, and the baseline
model is named in the note only when every part shares it.

Three render sites, all through the helper:

1. `RunCard.tsx` — under each model step
2. `RunCard.tsx` — the run's total, in the expanded footer
3. `Spend.tsx` — a `Savings` block, grouped by baseline and never added together

Null is kept distinct from zero the whole way down: a REAL column with no
default, `nullableNum` on read, and `COALESCE` rather than `+` on write, because
a saving of nothing and an engine that reports none are different facts.

`pnpm typecheck`, `pnpm test` (292 tests), `pnpm build` and `pnpm spike` all
pass. Copilot, mock and the existing `lobstack.ts` behaviour are untouched.

## Still open, and not done here

`CostBasis` reaches the orchestrator and stops. It names the step summary and is
then dropped: the `step` table has no basis column, so the Spend view adds
`unpriced` zeros into a total it presents as money. Worth its own change.
