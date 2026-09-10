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
- [ ] `RuntimeEngine` gains `'gateway'`; `packages/server/src/config.ts:214` validator accepts it.
- [ ] `packages/runtime/src/gateway.ts` — `createGatewayRuntime()`. Zero SDK; `fetch` + a hand-written SSE reader.
- [ ] Send `stream: true` **and** `stream_options: {include_usage: true}`. Without the second, the frame carrying the receipt never arrives.
- [ ] The SSE loop must keep reading past `finish_reason: "stop"`. That frame is not the last one — the receipt is.
- [ ] `redirect: 'manual'`, and fail loudly on a 3xx. A redirect that changes host makes every HTTP client drop `Authorization`, and the Gateway then answers a good key with "missing credentials". Same bug the CLI guards against.
- [ ] `x-lobstack-client: lob-bot`.
- [ ] Tool calls: map OpenAI `tool_calls` onto the existing `tool_start`/`tool_end` events so the approval gate works unchanged.
- [ ] Session state in SQLite, replayed on `resumeSession`.

### B. The receipt, end to end — the actual point
- [ ] `UsageDelta.costUsd` becomes `number | null`. **Null means unpriced.** Today `pricing.ts:87` returns `0` for any model outside six hardcoded ids, `rows.ts` coerces `NULL` and `NaN` to `0`, and `RunCard.tsx:74` then hides zero — so an unpriced call is currently invisible rather than merely wrong.
- [ ] New fields: `servedModel`, `requestedModel`, `savingsUsd`, `priced`, `requestId`.
- [ ] Migration: `cost_usd` nullable; add `served_model`, `savings_usd`, `priced`, `request_id` to `step`.
- [ ] `formatUsd` gets an unpriced branch. Never `$0.00` for a null.

### C. What the user sees
- [ ] `RunCard` shows the receipt per step: served model, cost, and the saving against the model that was asked for.
- [ ] `Spend.tsx` "By model" is charted on the wrong axis once routing is real — it shows what was requested while the money went somewhere else. Needs both.
- [ ] Delete `Spend.tsx:232` — *"Every figure here is an estimate ... It is not a bill."* **Only for gateway-sourced rows.** Copilot rows are still estimates and must keep saying so.
- [ ] Settings: gateway base URL + key, key in the OS credential store like every other secret here.

### D. Two pre-existing bugs this surfaces
- [ ] `pricing.ts:86` — `if (!m) return 0` writes off any model outside the six catalogue ids, silently, forever. `toModelDescriptor` already derives real prices from the SDK and `estimateCostUsd` never consults them.
- [ ] `routeModel` (`pricing.ts:134`) has **zero importers**. `orchestrator.ts:546` always sends `bot.modelPolicy.primary`, so the `light`/`heavy` policy is collected in the UI, stored, tested and documented — and never consulted. The Drawer promises tenfold routing savings that do not happen. The Gateway is what makes that promise true.

## Not doing
- Replacing Copilot. Both engines stay; the user picks.
- Operator-as-a-Lob-Bot-mode. That is step 2, explicitly *after* real usage says what it is for.
