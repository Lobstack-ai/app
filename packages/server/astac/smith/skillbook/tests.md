---
name: astac-tests
description: "Write Astac tests that fail when the agent is wrong, not only ones that pass when it is right."
metadata:
  title: "Tests that catch something"
  category: engineering
  tags: [astac]
---

## When to use this
The program works once and you're about to call it done.

## The five every agent needs
1. The good day: everything's there, the person says yes. Check what was sent, to whom and how much.
2. The no: the same day, `trial.no()`. Check with `expect not trial.did(...)`.
3. The empty day: no files, no mail. It shouldn't stop or send anything.
4. The bad input: a file that isn't what you expect, in the middle of good ones.
5. Twice in a row: run it again. Nobody should get two.

## How to know a test is worth having
Break the agent on purpose. If the test still passes, it isn't testing anything.

## Good to know
- An `ask` with no answer set up is a no. A model with no answer set up doesn't answer.
- `trial.did` matches the start, so `"pay.send"` means any payment.
- The day is 2026-01-05 unless you set it.
