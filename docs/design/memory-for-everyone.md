# Memory for everyone

How agent memory and training should feel to somebody who has never heard
the words "scope", "episode" or "prompt". Part of it ships in the pull request
that adds this file; the rest is listed at the end as next steps.

## Who this is for

A shop owner, an office manager, a freelancer. They have three or four agents
doing real work. They will open Settings › Memory when something went wrong
("why did it say that?") or when they want an agent to do better. They do not
read docs, they skim, and they stop as soon as a page asks them to understand
how it works inside.

## The five jobs

1. **Tell my agents about my business.** Once, in my own words, and have every
   agent know it.
2. **Fix something an agent got wrong.** Find the line, change it or forget it.
3. **See what an agent knows.** Without scrolling through a hundred cards.
4. **Make an agent better at a task.** This is training: "do it like that
   again" or "never do that again".
5. **Back up or move my memory.** Get a file I can read, and a file I can
   bring back.

## The model: three buckets

The store has six scopes and six kinds. A person needs three questions
answered, so the page and the export are built around three buckets:

| Bucket | What it is | Stored as |
| --- | --- | --- |
| **About your business** | What every agent reads before every request. | Workspace knowledge |
| **What _Agent_ knows** | Facts, preferences, decisions and lessons for one agent. | That agent's notes (fact, preference, decision, lesson, taste) |
| **What _Agent_ has done** | Short records of finished jobs, newest first. They fade after 90 days unless they keep being useful. | Episodes |

Two more appear only when they apply: **About you** (the person, kept on this
computer, read in every workspace) and notes **for a client, a repository or a
single conversation**.

Words we use: _agent_ (never "bot"), _pin_ ("always give this to the agent"),
_forget_, _past job_, _not yet confirmed_ (a note picked up while reading
outside content, which used to show as `[unverified]`). Amber for "not yet
confirmed", because it is a warning; no red, no gold.

## The flows

**Tell my agents about my business.** The "About your business" box sits near
the top of Settings › Memory. When empty, it shows an example as a real
placeholder (never saved, never sent, never exported). Under it, a live line
says in plain words what it costs: "Added to every request every agent makes,
so it adds to the cost of each one: 84 words, about 110 tokens each time."
New workspaces start with this box empty. The old starter text, which every
agent was paying for on every request, is taken out of existing workspaces
once, leaving the person's own lines untouched.

**See what an agent knows.** One search box and four chips: All, Pinned,
Facts, History, each with a count. Below: About you, About your business,
then one folded row per agent with its answer showing while closed ("knows 6
things · 5 past jobs"). Agents with nothing yet share one line instead of a
row each. With more than 15 lines the agent rows start folded; a search or a
chip opens every group with a match. Inside a group, pinned lines come first
and only the newest three past jobs show, with "Show all".

**Fix something.** Every line is shown whole, clamped to three lines with
"Show more". It is never cut in the data. Under each line is one quiet line:
what it is, when it was added, who added it, how often it is used. Edit, Why?
and Forget appear on hover and whenever the keyboard is in the row, so they
are always reachable with Tab. A forgotten line can be restored with "Show
forgotten" ticked.

**Back up or move.** Export asks one question: "Readable copy (.md)" or
"Backup to import later (.json)". Each click saves one file with the right
extension. Before, two save dialogs opened one after the other, which is how
a Markdown file ended up saved with a .json name. The readable copy has a
title, the date, the workspace, a "how to read this" line, contents, and a
section per bucket and per agent, each line whole with its kind, date and pin
shown. Import takes the .json and skips what is already there.

**Make an agent better: Teach** (designed here, not built yet). Training is
two buttons on any finished run, next to the thumbs that are already there:

- **"That was great, remember how"**
- **"That was wrong, here's the right way"**, which asks one question: "What
  should it do next time?"

Either one opens a small card that turns the run and the answer into **one
rule in plain words**, shown before anything is saved:

> When **writing a client quote**, **show VAT on its own line**.
> _Ledger will follow this from now on. You can change or remove it in
> Settings › Memory._ **Save rule** · Edit · Cancel

The rule is saved as a pinned **lesson** in that agent's "What it knows", so
it is always given to the agent and shows up where the person already looks.
Editing a rule is editing that line. Nothing changes until the person presses
Save rule. That is the same promise as today's suggestions ("Nothing changes
until you press Keep").

What stays behind **Show advanced** (or out of the simple mode): the memory
budget, the kind of each line (fact, preference, decision, lesson), scope
names, confidence and evidence on kept suggestions, and the full trail of
every use.

## What ships in this pull request

- Export: one file per click with the right extension; a structured,
  readable Markdown copy (no placeholder text, no internal markers, no
  half-words); a .json backup that round-trips through import. Imported past
  jobs keep their 90-day lifetime.
- Past jobs are no longer cut mid-word when they are written, and the ones
  earlier builds cut are shown ending on a whole sentence or a word with "…".
- Settings › Memory: the buckets above, folding groups with counts, search,
  the four chips, pinned first, a quiet meta line, actions on hover and focus,
  plain empty states, a sticky search bar.
- The knowledge editor: a real placeholder with an example, the live cost
  line, "agents" not "bot". New workspaces start empty, and the old starter
  text is removed once from existing ones.
- Phone: the phone app shows no memory today, so nothing changes there.

## Next steps (not in this pull request)

1. **Teach card** on a finished run, built from what exists: `memory.create`
   (scope bot, kind lesson, pinned) and `feedback.thumb` with a note. Turning
   the run and the answer into one clear rule needs a light-model call, like
   the episode writer's (`askLightModel`), and a preview. That is new backend
   work.
2. **Rules a person wrote are protected** from being edited or forgotten by an
   improvement without asking (a kept lesson from Teach should only change
   when the person changes it).
3. **Phone**: a read-only "What _Agent_ knows" on an agent's page, then Teach
   from the phone's run view.
4. **An agent's profile** gets the same three-bucket view for that one agent,
   instead of the raw Notes text.
5. **Past jobs read better**: write them as "Asked … · Did … · Result …" and
   drop the repeated "Asked to" in the list.
6. **The desktop save dialog** passes a file-type filter from the extension, so
   the system dialog cannot swap it.
