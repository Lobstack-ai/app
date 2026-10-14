# UX flows

Every screen of the product, captured step by step against a running daemon.
Nothing here is a mockup — each frame is the real client driving the real
protocol. Captured at 1440×900 in dark mode.

Regenerate with:

```bash
node scripts/record-flows.mjs                 # dark, desktop
node scripts/record-flows.mjs --theme=light
node scripts/record-flows.mjs --mobile
```

## Conversation and approval

The core loop: ask an agent for something, watch it work, decide when it wants to change the world.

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

**06. Denying asks for a reason, because the agent reads it.**

![Denying asks for a reason, because the agent reads it.](./conversation/06-deny-reason.png)

**07. The run still finishes. A denial is an instruction, not a crash.**

![The run still finishes. A denial is an instruction, not a crash.](./conversation/07-denied.png)

## Approvals

The triage surface. This is the screen someone opens at 6am on a phone.

**01. Pending decisions across every agent, grouped and newest first.**

![Pending decisions across every agent, grouped and newest first.](./approvals/01-inbox.png)

**02. The audit trail: what was allowed, what was refused, and when.**

![The audit trail: what was allowed, what was refused, and when.](./approvals/02-history.png)

## Routines

Turning something that worked once into something that runs on a schedule.

**01. Routines, each with its agent, its schedule in plain English, and its next run.**

![Routines, each with its agent, its schedule in plain English, and its next run.](./routines/01-list.png)

**02. The editor: name, agent, instruction, schedule, tools.**

![The editor: name, agent, instruction, schedule, tools.](./routines/02-editor-empty.png)

**03. Filled in. The schedule builder writes the cron for you.**

![Filled in. The schedule builder writes the cron for you.](./routines/03-editor-filled.png)

**04. A preset writes the expression, and the next run is spelled out.**

![A preset writes the expression, and the next run is spelled out.](./routines/04-schedule.png)

**05. Created and armed. The row shows when it will next fire.**

![Created and armed. The row shows when it will next fire.](./routines/05-created.png)

## Connectors

How an agent reaches the world. Every one is an MCP server; secrets never touch the database.

**01. What is installed, and everything available to add.**

![What is installed, and everything available to add.](./connectors/01-catalogue.png)

**02. The form is generated from the connector definition.**

![The form is generated from the connector definition.](./connectors/02-add-form.png)

**03. A folder chosen. The agent can see nothing outside it.**

![A folder chosen. The agent can see nothing outside it.](./connectors/03-add-filled.png)

**04. Added, tested automatically, and the verdict shown inline.**

![Added, tested automatically, and the verdict shown inline.](./connectors/04-added.png)

**05. A secret field says where the value goes: the OS credential store.**

![A secret field says where the value goes: the OS credential store.](./connectors/05-secret-field.png)

## Spend

You are paying for the tokens, so the product tells you what it is costing.

**01. Month to date, by agent and by model, with per-agent budgets.**

![Month to date, by agent and by model, with per-agent budgets.](./spend/01-spend.png)

## Settings

The workspace, the engine, the prices and where the data lives.

**01. Workspace knowledge is prepended to every request, so it costs on every turn.**

![Workspace knowledge is prepended to every request, so it costs on every turn.](./settings/01-settings.png)

**02. The model catalogue: the exact rates the cost estimates come from.**

![The model catalogue: the exact rates the cost estimates come from.](./settings/02-models.png)

**03. Where the database is, and where the credentials are not.**

![Where the database is, and where the credentials are not.](./settings/03-data.png)
