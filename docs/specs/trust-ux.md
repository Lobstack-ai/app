# One clear place for trust (learning UX pass)

Steps 1–4 of bots that learn each added a surface. This pass makes them read as
one thing to someone who has never seen them. No new behaviour; words, order
and placement only.

## What was confusing, and the change

1. **Keep looked like it needed saving.** In the bot profile, Keep and Reject act
   at once, but a pinned "Save changes / Revert" bar sat under them, greyed out.
   → The bar appears only when the profile has unsaved edits, and says so:
   "Unsaved changes". Learning cards say "Takes effect when you press it".
2. **Two ideas of trust on one approval card.** "Always allow" lasts only for this
   conversation; "9 of 10 toward asking less" is the earned kind.
   → The button reads **Allow in this conversation**, with a title that says it
   ends with the conversation and that a bot earns "without asking" by itself.
3. **Three Labs switches and odd words.**
   → Labs › **Bots that learn** is one switch (it sets the three stored flags
   together); per-bot control stays in the profile.
   → Words: "Improvements" → **Suggestions**; "Asking less" → **Stop asking?**;
   "Look back now" → **Check for suggestions now**; "Spent on learning today:
   $0.000" → **Learning cost today: $0.00 of $0.05**; empty state "Nothing to look
   at" → "No suggestions right now."
4. **The Learning section was one long scroll.** → Three plain parts, in the order
   a person acts on them: **Suggestions** (decide), **Does without asking**
   (what it may do), **How it's doing** (numbers and last runs), then a small
   **Settings** group (the two switches and the budget). A one-time explainer at
   the top, dismissible, remembered per browser.
5. **Home › Needs you mixed urgent and not.** → Approvals, blocked bots, paused
   budgets and missed routines stay under **Needs you** and drive its count.
   Suggestions move to a quieter **When you have a minute** list below it and do
   not light the count.

## Checks
Unit tests updated for the new words; screens at 1440 and 390 on the real
daemon with the mock engine; no red added.
