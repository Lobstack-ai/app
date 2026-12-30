---
name: astac-powers
description: "Pick the uses, sites, limit and team lines for an Astac agent so people will trust it."
metadata:
  title: "Choosing what an agent may touch"
  category: engineering
  tags: [astac]
---

## When to use this
You know the job and are about to write the first line of the agent.

## How
1. Write what the agent reads, and what it changes, as two lists. Only then pick capabilities.
2. Reading and sending in one agent is a risk when the reading is from strangers. Split it: one agent reads and hands over plain values, another asks and sends (cookbook 7 and 9).
3. `sites` names whole hosts you need. A list of twenty is a sign the job is too wide.
4. `limit spend` is the most one run could ever cost if every question got a yes. Set it to a number you'd be fine losing.
5. `limit model` stops a loop from running up a bill. Count the calls in the longest path and add two.
6. Leave `workshop` out unless the agent's job is other agents.

## Signs it's wrong
The agent has a capability no line uses. The `uses` line grew while you were fixing something else.
