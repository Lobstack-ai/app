# Agents written in Astac

[Astac](https://github.com/Lobstack-ai/astac) is Lobstack's own language for agents that do one job the same way every time. An Astac agent is a program. No model decides what it does next, though it can ask one a question.

## Getting one

Ask any agent for one, or paste a program. The agent reads the guide, writes the program, checks it and runs its tests. Then you see one card with everything the program could do and all of its code. If you say yes, it's an agent in your workspace, and if the program says when it runs, it starts then.

Installing always asks a person. "Never ask" and "always allow" don't apply to it, and a scheduled run can't do it.

## What it runs on

| In the program | In the app |
|---|---|
| `mail` | The agent's email app. Resend works today |
| `slack`, `github`, `stripe`, `notion`, `linear`, and any other connected app | That connection, on this agent. See below |
| `web.read` | The built-in browser's page reader, on the sites the program names |
| `web.send!` | A post to one of its sites, over https, always asked about |
| `pay` | The agent's own wallet and its rules. Names are matched to the wallet addresses given at install |
| `code` | Commands in the agent's repository |
| `files` | The agent's repository, or a folder of its own |
| `model` | One question to the workspace's AI account, with no tools |
| `notify`, `print` | The agent's message in the conversation |
| `runs "every day at 9:00"` | A schedule, in your time zone |
| `runs "when a file is added to in"`, `"when a row is added to Leads"`, `"when mail arrives"`, `"when https://… changes"` | An event, listed with your others. A file starts it within seconds, mail within a minute or so, and a page is looked at every 15 minutes |

Not yet: `calendar`. A program that uses one is told so in plain words, and can handle it.

## Connected apps

A program lists the actions it uses. At install each one is matched with the real app: it has to exist, take what the program gives it, and be marked `!` unless it only reads. An app counts as only reading when its own server says so, or when we've read its code (`REVIEWED_READS` in `connectors/catalog.ts`). If an app changes what an action takes afterwards, the program stops using it until you install it again.

`describe_app` shows an agent what a connected app offers, written as Astac.

## Events

Each thing that happens starts one run. If they come faster than an agent's limit, the rest wait their turn. Files added while the app was closed are picked up when it opens. Mail that was there before is left alone, and so is mail from the agent's own address.

## Approvals

When a program asks, the card you see is the action itself, such as the real email or the real payment plan, with the program's question at the top. If a yes covers more than one action, each further one has its own card. Your rules apply, as for any agent, and one that says no is a no. A change in a connected app always asks, even if the agent is set to never ask. With nobody there, the question waits in Approvals with the run behind it, for as long as it takes. If the app closes meanwhile, the run carries on when it opens again. Installing something with nobody there is always refused.

## In the code

- `packages/runtime/src/astac/` runs programs. `language.ts` wraps the language's WebAssembly build, `hands.ts` maps each action to the app's tools, and `apps.ts` matches connected apps, `runFile.ts` keeps a run on disk while it goes, and `engine.ts` is the loop.
- `packages/server/src/astacTools.ts` is the guide, the checker, installing, and setting up what starts it. `astacRuns.ts` carries runs on after a restart.
- To bring in a new version of the language: `node scripts/sync-astac.mjs ../astac`.
