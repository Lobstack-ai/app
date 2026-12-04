Triggers from anywhere, a bot that can set one up for you, and routines that keep time.

## Triggers

**Triggers** now has a **New trigger** button that walks you through it: what starts it, an optional filter, which bot, what the bot is told, where it posts, and how often it may run. You see the finished prompt filled in from a sample before you save.

A trigger can start from:
- **A webhook.** The app makes you a private address on lobstack.ai. Paste it into the Lobstack Console, Stripe, GitHub or anything that sends webhooks. It can check Stripe, GitHub and Lobstack Console signatures.
- **GitHub.** Your existing GitHub triggers keep working.
- **A folder.** A file is added or changed.
- **A table.** A row is added or changed.
- **The app itself.** A run fails, an approval has waited too long, or today's spend passes an amount.
- **A connector check.** A read-only connector result changes, for example new issues.
- **A web page.** The page changes.

Every trigger has a **Test** button and a log of its last 50 events, with the run each one started. Whatever the event contains is treated as untrusted, like a web page.

## Ask a bot to set one up

Say "tell me when a new Stripe order comes in", and the bot can set the trigger up. It always asks first, even on Never ask, with a card showing exactly what it would set up. Choose **Approve, leave it off** or **Approve and turn it on**. Webhook addresses are shown to you, never to the bot.

## Routines keep time

- Schedules follow your time zone, including when the clocks change.
- A routine fires at the right minute after your computer wakes. If it's more than 10 minutes late, it shows as missed with **Catch up** instead of firing late.
- A routine never runs twice at once, and never fires twice for the same time.
- A routine whose bot was deleted pauses once and tells you, instead of failing every time.
- Turning a routine back on no longer fires last week's time straight away.
- Routines post to channels correctly, and you're told about missed routines and failures nobody saw.

## Upgrading

Your bots, threads, keys and settings are untouched. The app updates its own database the first time it starts.
