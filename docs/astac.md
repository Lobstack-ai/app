# Agents written in Astac

[Astac](https://github.com/Lobstack-ai/astac) is Lobstack's own language for agents that do one job the same way every time. An Astac agent is a program. No model decides what it does next, though it can ask one a question.

## Getting one

Ask any agent for one, or paste a program. The agent reads the guide, writes the program, checks it and runs its tests. Then you see one card with everything the program could do and all of its code. If you say yes, it's an agent in your workspace, and if the program says when it runs, it starts then.

Installing always asks a person. "Never ask" and "always allow" don't apply to it, and a scheduled run can't do it.

## What it runs on

| In the program | In the app |
|---|---|
| `mail` | The agent's email app. Resend works today |
| `web.read` | The built-in browser's page reader, on the sites the program names |
| `pay` | The agent's own wallet and its rules. Names are matched to the wallet addresses given at install |
| `code` | Commands in the agent's repository |
| `files` | The agent's repository, or a folder of its own |
| `model` | One question to the workspace's AI account, with no tools |
| `notify`, `print` | The agent's message in the conversation |
| `runs "every day at 9:00"` | A schedule, in your time zone |

Not yet: `calendar`, `web.send`, and starting when mail arrives. A program that uses one is told so in plain words, and can handle it.

## Approvals

When a program asks, the card you see is the action itself, such as the real email or the real payment plan, with the program's question at the top. If a yes covers more than one action, each further one has its own card. The agent's own approval settings and rules apply, as for any agent. On a schedule with nobody there to answer, the answer is no, unless your rules or the agent's wallet already allow it.

## In the code

- `packages/runtime/src/astac/` runs programs. `language.ts` wraps the language's WebAssembly build, `hands.ts` maps each action to the app's tools, and `engine.ts` is the loop.
- `packages/server/src/astacTools.ts` is the guide, the checker and installing.
- To bring in a new version of the language: `node scripts/sync-astac.mjs ../astac`.
