---
name: astac-misses
description: "Handle files that are not there, websites that are down and models that do not answer, without hiding real problems."
metadata:
  title: "When things do not work out"
  category: engineering
  tags: [astac]
---

## When to use this
Your agent stopped in the middle, or did the wrong thing because something was empty.

## How
1. Put `else` on every read: `files.read(path) else ""`. Then check for the empty value straight away.
2. Choose the `else` that does the least. For money it's `$0`, for "is it safe" it's the answer that means no.
3. Don't tell the person about one miss. Count them in `memory` and speak up at the third (Watchtower does this).
4. Let a broken rule stop the program. An `else` can't catch it, and shouldn't: a refused site or a passed limit is a bug.
5. Say what you skipped. A silent skip looks like success.
