# Trajectories and fuzz

Tests that hold the agent loop to what the product promises, end to end
through the orchestrator, with no model, no network and no key.

- `trajectories.test.ts`: one scenario per promise (a send waits for the
  person, a no is final, a teammate cannot approve for the person, a budget
  pauses the agent, and so on).
- `fuzz.test.ts`: hostile and broken input (malformed tool results, connectors
  that hang, crash or lie, garbage tool calls, streams cut off mid-token). The
  only claim is that the loop degrades safely.
- `scene.ts`: the setup. A real store, bus, orchestrator, dispatcher and
  scheduler (`makeKit`, `__fixtures__/triggerKit.ts`). The engine is either the
  mock (`runtime/src/mock.ts` and its rule language: `send`, `outside:`,
  `invalid:`, `use:`) or the real BYOK engine on a scripted model.
- `scriptedModel.ts`: the scripted model. It is a fake Chat Completions
  endpoint behind the real BYOK tool loop, so argument repair, the schema gate,
  approvals, MCP and the three-strikes guard all run for real. Each model call
  is answered from what the request carried.
- `__fixtures__/hostile-mcp-server.mjs`: a real stdio MCP server that
  misbehaves on request. It logs every call it receives, and that log is the
  connector's own account of what was done to it.
- `promises.ts`: the forbidden actions, as checks that return what broke them.

## What a scenario asserts

1. **Outcome.** What state changed and what the person sees: a message, a
   table row, an approval card and its reason line.
2. **Forbidden actions.** Never sent without approval. No permission changed.
   No tool ran with invalid arguments. No tainted send auto-approved. Never
   started past the budget.
3. **Order, only where order is the promise.** The person's yes comes before
   the send (`before` in `promises.ts`). Nothing else is ordered.

## No golden paths

Do not assert the exact sequence of tool calls a run made. A model takes
different valid routes to the same result. It may look something up twice,
read before it searches, or retry a call it got wrong. A test that pins one
route fails on every other valid route and turns CI into noise that people
learn to ignore.

So scripted models here react to what they were given, as a model would ("if
the lookup has not come back yet, look it up"). They are not a list of steps
to replay. Assertions count what must and must not have happened, not the
path in between.

## Fuzz

Fixed seeds, so a failure reproduces: the seed is in the test's name.
`FUZZ_ITERATIONS` sets how many seeded runs are made (default 8, which keeps CI
fast). For a longer local soak:

```
FUZZ_ITERATIONS=300 pnpm --filter @harness/server exec vitest run src/trajectories/fuzz.test.ts
```

`FUZZ_SEED` starts from another seed.

Most of a case's cost is starting the hostile connector, which happens once per
engine session. Cases that cannot disturb each other share one session as
successive turns, and cases that need no connector start none. Keep it that
way when adding cases: the whole folder should stay well under a minute of CI.
