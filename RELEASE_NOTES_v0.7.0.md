Lob Bot now runs on the Lobstack Gateway out of the box, with one button to sign in and $5 of credit to start with. It also gains a Home screen, a library of everything your bots have written, a way to review a coding bot's changes and open the pull request, charts in documents, and one-click sign-in for GitHub, Slack, Notion and Linear.

## Sign in with Lobstack

A new install opens on **Sign in with Lobstack**:
1. Press the button, and your browser opens lobstack.ai.
2. Check that the six-character code matches the one in the app, then press **Connect Lob Bot**.
3. The app is signed in. Your bots now run on the Gateway, which picks a model for each task and gives you a receipt for every call.

**Your first sign-in comes with $5 of credit for 30 days.** It is used only after the Free plan's monthly allowance runs out. Every call shows up in the Lobstack Console under Usage, and the key shows up under API Keys as "Lob Bot — <your computer>". You can revoke it there at any time.

**How the sign-in stays safe:**
- The app keeps a secret, and only a fingerprint of it goes into the link, so a link someone sees in your browser history is not enough to collect your key.
- The code on both screens protects against a link someone else sent you. If the codes differ, stop.
- The key is created at the moment the app collects it, and handed over once.

**Already running on Copilot? Nothing changes.** An install that has been running before keeps the engine it was on, even if it never chose one. GitHub Copilot, your own provider key and the other engines are still under **Other ways to run your bots**, and in **Settings › AI engine**.

## Home

The app now opens on **Home**, with four sections:
- **Needs you:** approvals waiting on you, and bots that can't run yet.
- **Working now:** runs in progress.
- **Since you were away:** routines that ran, and anything that failed.
- **Recent documents.**

A new workspace also gets a short **Getting started** card. It counts as done when a bot has finished a real piece of work, not just answered a message.

## Library

Every document any bot has written, in one place. You can search it, filter it by bot, and open any document. A document a routine rewrites every week keeps its history, so you can open last month's version.

## A coding bot's changes, and a pull request

When a bot has changed a repository, a **Changes** chip appears next to it with the number of files and lines changed. It opens the full diff with three buttons: **Commit**, **Push** and **Open pull request**. Pushing a cloned repository uses the repository's own credential for that one command and never writes the token into the clone.

## Documents: charts, and your logo

- **Charts:** bots can put bar, line and pie charts in documents. In Word they are real charts, so **Edit Data** works.
- **Your logo:** add it in **Settings › General** and it goes at the top of every Word and PDF export.

## Connectors: sign in instead of pasting tokens

- **One-click sign-in:** GitHub, Slack, Notion and Linear connect with a sign-in through lobstack.ai. The same code check protects it.
- **GitHub CLI:** if you already use the GitHub CLI, **Use my GitHub CLI login** reuses its login.
- **Browser connector:** it has a **Sign in** button of its own.
- **Clearer problems:** a connector with a problem now says what is wrong in plain words, and you can fix it where you see it.

## Smaller

- **Bot avatars:** 24 characters to choose from, or your own picture.
- **Adding a repository:** paste anything that names it, such as a URL, an `owner/name` or a clone command.
- **Settings:** split into five sections.
- **Dropdowns:** you can type to filter them.
- **Layout:** pages are centred at every window size.

## Upgrading

**Two database migrations run on first launch, and they are forward-only.** They add bot pictures and the workspace logo. Once 0.7.0 has opened a workspace, an older version cannot open it again. Nothing already in it is rewritten.

Settings › Updates says whether this build is code-signed, and what that means.
