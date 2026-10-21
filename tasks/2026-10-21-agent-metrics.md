# Per-agent metrics ("Performance")

Approved by Brandon. Hard rule: no telemetry. Everything is worked out on this
computer; the only new thing sent to lobstack.ai is the run id header on calls
that already go to the Lobstack Gateway, and one finish call per run.

## Plan

- [x] Run identity: `StartSessionSpec.runId` (read per call), `x-lobstack-run-id`
      on Gateway chat completions only; `AgentRuntime.finishRun?` (Lobstack
      engine only) -> `POST /api/gateway/v1/runs/{id}/finish {status}`,
      fire-and-forget, 5s timeout, once per run, never retried, 404/405 stops
      it for the runtime's life (runtime/src/runFinish.ts).
- [x] Orchestrator: passes `runId`, calls `runtime.finishRun` from `finishRun`.
- [x] Job decisions recorded (migration 47 `job_decision`, reviews backfilled
      from feedback; plans start now).
- [x] core/src/metrics.ts: median/p90 (interpolated), weekly buckets (7 local
      days ending today, 8 weeks), cost/approval/decision/interruption stats,
      plain notes (deny >= 30% this week with >= 5 answers; discard >= 30% of
      >= 3 reviews; failed >= 30% of >= 5 runs).
- [x] RPC `metrics.agent`, `metrics.workspace`; PROTOCOL_VERSION 4.
- [x] UI: Performance section in the agent drawer; Activity > Performance page;
      weekly bars with table view; light and dark; empty states.
- [x] Tests in every package.

## Not counted, and why

- Human checks: PR #220's events are not on main; nothing to count yet.
- Context overflow: not recorded anywhere today.
- Budget pauses: a budget stops a run before it starts, so they are counted as
  "not started" from trigger refusals (`trigger_event.outcome = 'paused'`).
  A person's message refused for budget leaves no row and is not counted.
- Plan decisions before migration 47 left no record.

## Review

See the PR description.
