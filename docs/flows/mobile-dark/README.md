# UX flows

Every screen of the product, captured step by step against a running daemon.
Nothing here is a mockup — each frame is the real client driving the real
protocol. Captured at 390×844 in dark mode.

Regenerate with:

```bash
node scripts/record-flows.mjs                 # dark, desktop
node scripts/record-flows.mjs --theme=light
node scripts/record-flows.mjs --mobile
```

## Conversation and approval

The core loop: ask a bot for something, watch it work, decide when it wants to change the world.

**01. A fresh thread. The composer is the only thing asking for attention.**

![A fresh thread. The composer is the only thing asking for attention.](./conversation/01-empty-thread.png)

**02. The reply streams in. The run collapses to one quiet line beneath it.**

![The reply streams in. The run collapses to one quiet line beneath it.](./conversation/02-streaming.png)

**03. Expanded: the step trace, with the model and cost of each step.**

![Expanded: the step trace, with the model and cost of each step.](./conversation/03-run-trace.png)

**04. A write suspends the run. The card shows the exact diff.**

![A write suspends the run. The card shows the exact diff.](./conversation/04-approval-pending.png)

**05. Approved: the call is released and the run finishes.**

![Approved: the call is released and the run finishes.](./conversation/05-approved.png)

**06. Denying asks for a reason, because the bot reads it.**

![Denying asks for a reason, because the bot reads it.](./conversation/06-deny-reason.png)

**07. The run still finishes. A denial is an instruction, not a crash.**

![The run still finishes. A denial is an instruction, not a crash.](./conversation/07-denied.png)

## Approvals

The triage surface. This is the screen someone opens at 6am on a phone.

**01. Pending decisions across every bot, grouped and newest first.**

![Pending decisions across every bot, grouped and newest first.](./approvals/01-inbox.png)

**02. The audit trail: what was allowed, what was refused, and when.**

![The audit trail: what was allowed, what was refused, and when.](./approvals/02-history.png)
