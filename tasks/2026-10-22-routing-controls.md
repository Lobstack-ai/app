# Clearer and deeper model routing (2026-10-22)

Branch `claude/routing-controls`. Owner-approved, from a G2 review asking for "clearer controls
for model routing" and "deeper routing". Each step complete and tested before the next.

- [x] 1. "Why this model" under every finished reply: the model that answered, the Gateway's
      routing reason in plain words, and the request's receipt in the Console
- [ ] 2. Routing presets per agent: Cheapest that can do it / Best quality / A specific model,
      with Main / Fast / Thorough kept under "Advanced"; options an engine cannot honour are
      disabled with the reason
- [ ] 3. Constraints per agent and per workspace: allowed model companies (US only) and models,
      a fallback order, and a price limit per call (downgrade or refuse). The workspace sets
      defaults; an agent can only tighten them
- [x] Migration 49 (48 is taken by another branch): `bot.routing_json`, `workspace.routing_json`,
      `run.route_json`. Absent = today's behaviour
- [ ] Verify: unit tests, `pnpm -r typecheck`, fixture screenshots light and dark

## What the Gateway does and does not take (read from Lobstack-ai/lobstack)

- It reports, per call: `x-lobstack-request-id`, `-model`, `-tier`, `-complexity`, `-routed`,
  `-fallback` as headers (sent on the streamed response too), and `x_lobstack.request_id`,
  `served_model`, `requested_model`, `routed`, `fallback` on the trailing usage frame.
  `selectModel`'s `reason` string is not sent; the app words it from tier + complexity + tools.
- It takes `model` (a named model or `auto`) and nothing else that steers routing. A named model
  is a **ceiling**, not a pin (`intelligence.ts selectModel`): a simple request can still be
  served by a smaller model, from any listed company, on Lobstack's keys.
- No allowed-models, max-tier or max-cost request field exists.

So, client-side and said so in the UI: the price limit (estimated before each call; the reply's
`max_tokens` is lowered to fit, else a cheaper model is named as the ceiling, else the call is
refused), the fallback order (on a failure before the reply starts), and the allowed list (exact
on your own key and Copilot; on Lobstack checked after the call and flagged).
