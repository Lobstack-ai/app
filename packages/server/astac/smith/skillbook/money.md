---
name: astac-money
description: "Read, add, split and pay amounts exactly, and hold the payments that should not happen."
metadata:
  title: "Money, to the cent"
  category: engineering
  tags: [astac]
---

## When to use this
There's a `$` anywhere in the job.

## How
1. `parse_money` reads text that is only the amount. Cut it out first with `field`.
2. Multiply before you divide. A part of a cent is dropped, so split with a function that gives the odd cents to someone (the Exact Money package has one).
3. A model never does the sums, and never picks a price. It may pick what and how many; your own list has the prices.
4. Before a payment, check: do I know them, is it the same account, have I paid this before, is it much more than usual? Any doubt means hold it.
5. Set `limit spend`. Then write the test that goes over it, with `expect stop`.
