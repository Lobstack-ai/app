# Lob Bot as the Gateway's flagship consumer

Brandon's sequence, step 1: *"one product, one sentence: a metered gateway that
hands back a receipt. API, CLI, proxy, Console, with Lob Bot as its flagship
consumer."*

Today Lob Bot is not a consumer of it at all. There is no gateway client in this
repository — no OpenAI-compatible request, no SSE parser, no `x_lobstack`
anywhere. It runs on `@github/copilot-sdk` and calls no Lobstack service. The
website was drawing it as a Gateway consumer on the homepage; that picture is
corrected in lobstack PR `claude/one-product`. This is the work that would make
it true.

## The shape

A third engine, not a replacement. `RuntimeEngine` is `'copilot' | 'mock'`;
this adds `'gateway'` and the user picks. `packages/core/src/runtime.ts` was
written for exactly this — *"Swapping the engine ... is then an adapter, not a
rewrite"* — and no vendor type crosses that line.

## The one hard part

The Gateway is stateless HTTP. Copilot sessions live on Copilot's servers, and
`resumeSession` is the method the P0 spike existed to prove: **a thread
interrupted by an approval must finish after the process restarts.** A gateway
adapter has to own that itself — keep the message history locally and replay it
on resume. That is the real cost of this work, and it is not optional, because
the approval gate is the product.

## Plan

### A. The adapter
- [x] `RuntimeEngine` gains `'gateway'`; `packages/server/src/config.ts:214` validator accepts it.
- [x] `packages/runtime/src/gateway.ts` — `createGatewayRuntime()`. Zero SDK; `fetch` + a hand-written SSE reader.
- [x] Send `stream: true` **and** `stream_options: {include_usage: true}`. Without the second, the frame carrying the receipt never arrives.
- [x] The SSE loop must keep reading past `finish_reason: "stop"`. That frame is not the last one — the receipt is.
- [x] `redirect: 'manual'`, and fail loudly on a 3xx. A redirect that changes host makes every HTTP client drop `Authorization`, and the Gateway then answers a good key with "missing credentials". Same bug the CLI guards against.
- [x] `x-lobstack-client: lob-bot`.
- [x] Tool calls: map OpenAI `tool_calls` onto the existing `tool_start`/`tool_end` events so the approval gate works unchanged.
- [x] Session state in SQLite, replayed on `resumeSession`.

### B. The receipt, end to end — the actual point
- [x] `UsageDelta.costUsd` becomes `number | null`. **Null means unpriced.** Today `pricing.ts:87` returns `0` for any model outside six hardcoded ids, `rows.ts` coerces `NULL` and `NaN` to `0`, and `RunCard.tsx:74` then hides zero — so an unpriced call is currently invisible rather than merely wrong.
- [x] New fields: `servedModel`, `requestedModel`, `savingsUsd`, `priced`, `requestId`.
- [x] Migration: `cost_usd` nullable; add `served_model`, `savings_usd`, `priced`, `request_id` to `step`.
- [x] `formatUsd` gets an unpriced branch. Never `$0.00` for a null.

### C. What the user sees
- [x] `RunCard` shows the receipt per step: served model, cost, and the saving against the model that was asked for.
- [x] `Spend.tsx` "By model" is charted on the wrong axis once routing is real — it shows what was requested while the money went somewhere else. Needs both.
- [x] Delete `Spend.tsx:232` — *"Every figure here is an estimate ... It is not a bill."* **Only for gateway-sourced rows.** Copilot rows are still estimates and must keep saying so.
- [x] Settings: gateway base URL + key, key in the OS credential store like every other secret here.

### D. Two pre-existing bugs this surfaces
- [x] `pricing.ts:86` — `if (!m) return 0` writes off any model outside the six catalogue ids, silently, forever. `toModelDescriptor` already derives real prices from the SDK and `estimateCostUsd` never consults them.
- [x] `routeModel` (`pricing.ts:134`) has **zero importers**. `orchestrator.ts:546` always sends `bot.modelPolicy.primary`, so the `light`/`heavy` policy is collected in the UI, stored, tested and documented — and never consulted. The Drawer promises tenfold routing savings that do not happen. The Gateway is what makes that promise true.

## Not doing
- Replacing Copilot. Both engines stay; the user picks.
- Operator-as-a-Lob-Bot-mode. That is step 2, explicitly *after* real usage says what it is for.


---

## Review

Built on `claude/gateway-engine-plan`. Everything below is in the working tree,
uncommitted.

### What exists now

`packages/runtime/src/gateway.ts` — `createGatewayRuntime()`, an `AgentRuntime`
over one OpenAI-compatible HTTP endpoint. No SDK: `fetch`, and an SSE reader
that buffers across chunk boundaries. `stream: true` with
`stream_options: { include_usage: true }`, `redirect: 'manual'` with a loud
failure on any 3xx, `x-lobstack-client: lob-bot`, and a base URL that defaults
to `https://www.lobstack.ai/api/gateway/v1` and rewrites the apex out loud.

**The SSE termination condition**, which is the thing most clients get wrong:

> the read ends when the server sends `[DONE]` or the transport closes. It does
> NOT end on `finish_reason`.

`finish_reason: "stop"` is recorded and never acted on. The receipt is in the
frame after it.

**Session state.** The Gateway is stateless, so the adapter owns the
conversation: an OpenAI-shaped message list plus any suspended approval, written
to `<persistDir>/<sessionId>.json` synchronously *before* the `permission` event
is emitted. `resumeSession` reads it back, replays `tool_start` with the original
call id, re-offers the ask with the original request id, and puts the whole
history in front of the next request. The system prompt is composed fresh from
the spec rather than stored, so an edited bot profile takes effect next turn. A
tool result is always written against its call id: a `tool` message with no
matching call is a 400, and a 400 on replay is a thread that can never take
another turn.

**Tool calls** map onto `tool_start` / `permission` / `tool_end`. There is no
second approval path.

### The receipt

`UsageDelta.costUsd` is `number | null`; null means unpriced and is never
rendered as `$0.00`. Added `basis`, `servedModel`, `requestedModel`,
`savingsUsd`, `baselineReason`, `baselineModel`, `priced`, `requestId`. All
optional, so `copilot.ts` and `mock.ts` are untouched.

`estimateCostUsd` returns `null` for a model it cannot price rather than `0`,
and `registerModels` lets an engine's own catalogue reach the estimator — which
is what closes the six-models-out-of-thirty hole. `formatUsd(null)` is
`"unpriced"`.

Schema v4 makes `step.cost_usd` nullable and adds the receipt columns. It is a
table rebuild, so it runs **outside** the migration runner's transaction: with
foreign keys on, the `DROP TABLE` cascades through `tool_call.step_id` and
deletes every tool call in the workspace, and `PRAGMA foreign_keys` is a no-op
inside a transaction. `Migration.standalone` exists for that one case, and
`migrate.test.ts` demonstrates the destruction the naive version causes. v5 adds
`run.unpriced_calls` and `run.savings_usd`; v6 adds a `setting` table for the
engine choice and the gateway base URL.

### baseline_reason

`describeSaving()` in `pricing.ts` is the single place that decides. `named`
gets "saved"; anything else gets "vs ceiling" plus the ceiling model by name. A
missing reason is treated as unnamed, not as the flattering case. Pinned by
tests in `pricing.test.ts`, `gateway.test.ts` and `server/gateway.test.ts`.

### Routing

`resolveModel(intent, policy, { engineRoutes })` — `routeModel` finally has an
importer. The local policy classifies the work; a gateway that can see live
prices across its whole catalogue picks the model for `work`. `triage` and
`summarize` stay named, because a named request is what produces a `named`
baseline rather than a plan-ceiling one, and `plan` honours an explicit `heavy`.
The adapter substitutes `auto` for any model the gateway does not list, so a bot
configured under another engine does not 400 mid-sentence.

The model is now a property of the turn: `ensureSession` reopens the session
(via `resumeSession`, so the conversation survives) when the resolved model
changes.

### Not done, and why

- **MCP over the gateway.** A chat-completions endpoint cannot run MCP servers.
  The adapter says so once at session start, naming the connectors, rather than
  failing per call. Local tools (`handoff_to_bot`, `save_routine`, `remember`,
  `ask_human`) work, which is what the approval gate needs.
- **Switching engine without a restart.** The choice persists immediately; it
  takes effect on the next start, and the UI says so. A live engine holds
  sessions and a thread's `runtimeSessionId` belongs to whichever engine minted
  it — swapping underneath one would silently start a new conversation inside an
  old thread.
- **Deleting the Spend disclaimer outright.** It is now conditional per source
  rather than deleted: receipts, estimate and unpriced are three separate
  sentences, each shown only when it applies.

### Tests

49 new, 304 passing overall. `pnpm typecheck`, `pnpm test`, `pnpm build` and
`pnpm spike` all pass; `node scripts/verify.mjs --quick` has one failure
(self-hosted fonts) that is present on `HEAD` without these changes.
