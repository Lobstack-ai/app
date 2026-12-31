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
| `helper` | Another agent here, such as Claude, Codex or Copilot. See below |
| `notify`, `print` | The agent's message in the conversation |
| `runs "every day at 9:00"` | A schedule, in your time zone |
| `runs "when a file is added to in"`, `"when a row is added to Leads"`, `"when mail arrives"`, `"when https://… changes"` | An event, listed with your others. A file starts it within seconds, mail within a minute or so, and a page is looked at every 15 minutes |

Not yet: `calendar`. A program that uses one is told so in plain words, and can handle it.

## Connected apps

A program lists the actions it uses. At install each one is matched with the real app: it has to exist, take what the program gives it, and be marked `!` unless it only reads. An app counts as only reading when its own server says so, or when we've read its code (`REVIEWED_READS` in `connectors/catalog.ts`). If an app changes what an action takes afterwards, the program stops using it until you install it again.

`describe_app` shows an agent what a connected app offers, written as Astac.

A package can use a connected app too. The card lists every action it declares next to the program's own, and each one is matched the same way.

## Helpers

A program can give a job to an agent that isn't a program: `helpers "Codex"`, then `helper.ask("Codex", "…")`. The card names each helper, and says it works with its own permissions. That card is the yes, so handing over a job doesn't ask again, unless the agent is set to always ask or a rule says otherwise.

- The helper works in a conversation of its own, where you can follow it. In a channel it answers there, and only agents in that channel can be asked.
- Its approvals are its own. It counts as having read another agent's words, so anything it sends or deletes asks you.
- With nobody watching the program, nobody is watching the helper either.
- The program waits up to 30 minutes. After that it's told the helper is still working, and the answer stays in the helper's conversation.
- A program is held to the agent it was installed with. Another agent that later takes the same name isn't asked.
- A program can't be a helper.

## Events

Each thing that happens starts one run. If they come faster than an agent's limit, the rest wait their turn. Files added while the app was closed are picked up when it opens. Mail that was there before is left alone, and so is mail from the agent's own address.

## Past runs

Runs that end are kept for 30 days, so a new version of an agent can be tried on work it has already done. Settings › System › Conversations › Keep past runs changes that: not at all, 30 days, 90 days, a year, or until you clear them. A shorter time clears older ones at once. They are never kept longer than conversations are. The same place clears them all, and an agent's own page lists its runs and clears just those. Receipts stay.

A kept run holds what the agent read, such as emails. It stays on this computer, in the workspace's own folder. Agents can't open one.

When a version replaces another, its card says how it would have done: how many runs would go the same way, better, worse or differently, and what would change. Nothing real happens while it's worked out. "Better" has a narrow meaning: it no longer asks for something you turned down, or it finishes where it used to stop. What the record can't answer is counted as "can't be told", never guessed.

A run that breaks off is noted on the agent's record with the line it stopped at, so an agent like Coach can fix it. What it was reading stays with you.

### What you said no to

Coach is in the Store. When you keep saying no to an agent, Coach asks to read those requests, so it can learn why. You can let it once, on the card, or ahead of time on Coach's own page, for the agents you pick. It is off until you turn it on.

- Only requests you declined yourself, from runs that are kept, never the newest third: a new version is judged on those.
- Passwords and card and account numbers are taken out wherever Lobstack can spot them. One that isn't labelled, or is written in words, can be missed.
- They go to the model Coach uses. An agent that reads them can't use mail, websites, files, payments, apps or other agents, and can't write notes after it has looked. That run isn't kept.
- A new version still can't do anything new, still has to do better on past runs, and still needs your yes.

### Teams

Smith can write a small team as one program. The install card says what each member can do alone, and which tests tried them together. In Agents it is one agent, and its page lists the members.

An agent that improves others can try a version with `workshop.rehearse`. It hears how many runs went better or worse and in what kind of way, never what was in them. The newest third is held back from it, and the card shows you how the version did on those.

## Approvals

When a program asks, the card leads with exactly what a yes does, worked out from its code: "Pay Ben Oak $40.00". Under each part it says where that part came from, and the program's own question comes last, as its own words. If you say no, you can say why, and the program gets those words. If a yes covers more than one action, each further one has its own card. Your rules apply, as for any agent, and one that says no is a no. A change in a connected app always asks, even if the agent is set to never ask. With nobody there, the question waits in Approvals with the run behind it, for as long as it takes. If the app closes meanwhile, the run carries on when it opens again. Installing something with nobody there is always refused.

When a part was taken from something the program read, the card says from what: "From an email from ana@oak.example". The language follows every value for this, so it is about that request and not about the run. Somebody no agent here has paid before is marked, too.

A program that uses `ask each` shows its whole list on one card, such as "Pay 4 people, $1,072.50 in all". You choose which, and the button always says how many and how much. Somebody you haven't paid before isn't chosen for you. Underneath, each is a request of its own, with its own rules, PIN and receipt, and nothing is done until all of them are answered. A list counts as asking once.

When a new version of an agent checks less than the one you have, its card says which check is gone. If the check is about who or how much, one press keeps it as a rule, and then it holds for every agent.

Before you see a program's install card, Astac tries to fool it. It runs the program's tests again with one thing changed at a time, the way a stranger would change it: another sender, an address that only looks right, an amount a cent past a line in the program, the same bill twice, an empty email, an AI model talked into the opposite answer. For an update, the card says where it's easier to fool than the version you have. For a new agent, it says what somebody you don't know could get it to ask you for. Runs you keep are tried this way too. Coach drops a version that is easier to fool, and Builder fixes what it finds before you see it. It tries these and nothing else, and only what the tests or the kept runs read.

An agent that has done the same job the same way three times offers, once, to make it a program. Trying it uses that agent's own model to write it and runs it against what those past runs really got back, where nothing real happens. It is offered only for jobs done with connected apps and web pages, because a program has a folder of its own and can't reach the agent's files.

An address with something private in it, such as words from a file or an email, asks before it's opened, because opening it tells the website. It doesn't ask when the program's `sites` line says what goes there, which you saw when you installed it.

What you type with a no goes back to the program as words. A program can ask 20 times in a run unless it says otherwise, and after three noes to the same thing for the same person it isn't asked again in that run.

## Receipts

Each receipt ends in a fingerprint of itself and the one before it, so one that is changed or taken out shows. The `astac` command checks them: `astac receipts Ledger --folder <the workspace's astac folder>`. Somebody who can change the file could make all the fingerprints again, so keep the last one somewhere else and give it with `--since`.

## Rules for every agent

A person can set rules for the whole workspace, in Settings, What Agents Can Do. They are written in Astac and kept in `rules.astc`. A rule can stop something or have the person asked first. It can't allow anything.

They hold every agent, not only the ones written in Astac:

- **A program** is held where it acts, before its question is put to anybody.
- **Any other agent**, Claude and Codex included, is held at the approval gate. `packages/server/src/agentActs.ts` says what it asks for in the rules' words: an app's action, a file, a command, a page, a payment or a job for another agent.

A rule outranks "Never ask", "Always allow" and anything the agent has earned. It is looked at again when a person says yes, because a card can wait for days and its words can be changed. If the rules can't be read, whatever they might be about is stopped.

What a rule can't see:

- **Inside a command.** A rule about email doesn't know that a command sends one. A rule about `code.run` can stop or ask about the command itself.
- **What an outside agent only reads** with its own tools, and what an agent on the Copilot engine only reads with the app's.
- **Clicks and typing** on a web page or the person's screen. Those have their own approvals.
- **Money moved inside an app**, such as a refund in PayPal, when the rule is about `pay`. A rule about that app sees it, and it always asks.

## Jobs an agent keeps repeating

`packages/server/src/repeats.ts` finds jobs that an ordinary agent has done three times or more with the same steps, from the app's own record. It asks no model. A program written for one can be tried on what those runs really got back, with nothing real happening: the same, different, or it can't be told. There is no screen for it yet.

## In the code

- `packages/runtime/src/astac/` runs programs. `language.ts` wraps the language's WebAssembly build, `hands.ts` maps each action to the app's tools, and `apps.ts` matches connected apps, `runFile.ts` keeps a run on disk while it goes, and `engine.ts` is the loop.
- `packages/server/src/astacTools.ts` is the guide, the checker, installing, and setting up what starts it. `astacRuns.ts` carries runs on after a restart, and `astacHelper.ts` hands a job to a helper.
- To bring in a new version of the language: `node scripts/sync-astac.mjs ../astac`.
