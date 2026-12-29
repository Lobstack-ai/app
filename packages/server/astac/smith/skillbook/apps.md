---
name: astac-apps
description: "Declare and call the actions of apps like Slack, GitHub, Stripe or your own robots from Astac."
metadata:
  title: "Working with connected apps"
  category: engineering
  tags: [astac]
---

## When to use this
The job needs something that lives in another app.

## How
1. Look the action up first: `describe_app` in Lobstack writes the declaration for you. Copy the names exactly.
2. Declare only what you use. Everything that isn't only reading has a `!`.
3. An action takes everything you declare, so leave out what's optional.
4. What comes back is `Data`. Go to the part you want in one step, with an `else`: `issue.text("user.login") else "someone"`.
5. When something in `Data` decides whether it's safe, a part that's missing means no. Robot Cell treats a robot that doesn't say "nobody is near" as if somebody is.
6. Test with a small piece of the app's real answer, including one with parts missing.
