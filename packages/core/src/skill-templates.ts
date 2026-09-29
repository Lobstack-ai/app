/**
 * The starter skill catalogue: the SKILL.md files a fresh workspace installs.
 *
 * WHY THESE ARE TEXT AND NOT OBJECTS
 *
 * Every entry below is a literal SKILL.md, frontmatter and all, and the seeder
 * puts it through `parseSkillFile` exactly as `skill.add` puts a paste through
 * it. That is the point. A second way to get a skill into the database would be
 * a second reader of the format, and the two would disagree the first time the
 * parser learned a field -- a starter skill with no `description` where a pasted
 * one has it, say, which is the field the model matches on and the one nobody
 * would notice missing. There is one reader. These files go through it.
 *
 * It also means the starter set is the format's own regression test: if these
 * parse to the wrong slug or lose their body, so does every skill a user pastes.
 *
 * WHY THE LIST IS HERE AND NOT IN `seed.ts`
 *
 * Same reason `SEED_TEMPLATE_IDS` is here. `seed.ts` used to carry its own list
 * of bots while the create screen carried a different one, and they drifted
 * until a fresh workspace showed four bots that read as one list with two
 * entries duplicated. The rule that came out of that is that the daemon may not
 * declare a starting point of its own: the content lives in `core`, next to the
 * argument for it, and the seeder iterates a named export.
 *
 * WHY NOTHING IS BOUND TO A BOT
 *
 * `Bot.skillIds` is per-bot deliberately -- a bound skill is folded into that
 * bot's system prompt on every single turn, so binding one is a standing cost
 * the user pays until they unbind it. Installing four is free; binding four to
 * three seeded bots is twelve prompt insertions a turn that nobody asked for.
 * So these arrive installed and unbound, and the Skills screen's own "used by"
 * affordance is how they get attached. The seeder must not pass `skillIds`.
 *
 * WHY FOUR, AND WHY THESE FOUR
 *
 * The Skills screen shipped empty while Connectors shipped a fifteen-entry
 * catalogue, so the surface that teaches "a skill is a method, not a
 * credential" was the one surface with nothing on it to read. An empty screen
 * does not make that argument; four short procedures do.
 *
 * They are procedures a bot can actually follow to a result, not descriptions of
 * a topic. Each one names the mistake it exists to prevent, because a skill that
 * only says what to do reads as advice and gets ignored -- the step that earns
 * its place in a prompt is the one that says what goes wrong without it.
 *
 * Three of the four are about a codebase, which is where a written-down method
 * pays most and where this product's own bot templates concentrate. The fourth
 * is not, so the set does not read as a catalogue for one kind of work.
 *
 * AND THEN SIXTEEN, AS A LIBRARY
 *
 * 0.9 added twelve for the work most people hire a bot for first -- a status
 * report, meeting actions, an inbox, a brief, a reply, a memo. They are the
 * same kind of thing: a procedure with an occasion, steps, what the output
 * looks like, and the point at which to stop and ask. Only `SEED_SKILL_SLUGS`
 * arrive in a new workspace; the rest wait in the library (`skillLibrary`,
 * served as `skill.library`), which is also the only way a workspace created
 * before 0.9 gets them, because seeding runs once.
 *
 * WHY THEY CARRY NO AUTHOR, LICENCE OR VERSION
 *
 * Those fields exist for a skill that came from somewhere. These came with the
 * app, and writing a product name into `core` would put branding in a second
 * file when `product.config.json` is the one file that is allowed to hold it.
 * An empty field is omitted by `renderSkillFile`, so exporting one of these
 * produces a SKILL.md that claims nothing it cannot support.
 *
 * WHY THEY ARE SHORT
 *
 * A skill bound to a bot is in the prompt on every turn of every run, forever.
 * `MAX_SKILL_CHARS` is 64,000 and that is a ceiling on abuse, not a budget:
 * each of these is roughly a kilobyte, and `skill-templates.test.ts` holds them
 * to that so a later edit has to argue for the length rather than drift into it.
 */

import { parseSkillFile } from './skills.js';

/**
 * One starter skill, as the file it is.
 *
 * The slug is repeated outside the text so the catalogue can be indexed and
 * checked without parsing every entry first. `skill-templates.test.ts` asserts
 * the two agree, because a slug that disagreed with its own frontmatter would
 * seed under one name and be looked up under another.
 */
export interface StarterSkill {
  /** Must equal the `name` in the file's own frontmatter. */
  slug: string;
  /** A literal SKILL.md, read by `parseSkillFile` like any other. */
  file: string;
}

export const STARTER_SKILLS: StarterSkill[] = [
  {
    slug: 'commit-message',
    file: `---
name: commit-message
description: "Write a commit message from a diff: a subject line that states what was found, then prose explaining why the change was made."
metadata:
  title: "Commit message from a diff"
  category: engineering
  tags: [git, writing]
---

## When to use this

A change is ready and needs a message. Also when rewriting one that says only
what the diff already says.

## How

1. Read the whole diff before writing anything. A message written from the
   branch name describes an intention, not a change.
2. Make the subject the finding rather than the activity: "the tray icon was a
   black square, not a missing file" beats "fix tray icon". Under 72 characters,
   no trailing full stop.
3. Then the body, in prose and in paragraphs, answering WHY -- the diff already
   answers what. Name the cause you found, the symptom somebody saw, and the
   fix you considered and rejected.
4. Attach every claim to something checkable: a file and line, a quoted error, a
   measured number. "This is faster" is an opinion. "2.1s to 0.3s" is a finding.
5. Say what the change does not fix, when it leaves something standing.

Leave out a walk through the hunks and a list of the files touched. A reader
gets both from \`git show\`, and a body that can be deleted without losing an
argument was a restatement of the diff.
`,
  },

  {
    slug: 'failing-build',
    file: `---
name: failing-build
description: "Triage a red CI run: find the first real failure, attribute it to a change, and say whether the code is wrong or the runner was."
metadata:
  title: "Triage a failing build"
  category: engineering
  tags: [ci, debugging]
---

## When to use this

A build went red and somebody has to decide whether to fix code, fix a test, or
fix the pipeline.

## How

1. Find the FIRST failure in the log, not the last. A failing run usually ends
   in a cascade of steps that failed because an earlier one did, so the error
   nearest the bottom is the least informative line in the file.
2. Read the assertion rather than the summary. "1 failed" says nothing; the
   expected-versus-actual says what the code believes about itself.
3. Decide which of three things happened before proposing anything, because
   they have different owners:
   - the change under test is wrong;
   - the change is right and the test is stale;
   - nothing is wrong and the environment failed -- a refused download, a full
     disk, an unset secret, a port already bound.
4. Attribute it. Find the last green run and name the change in between that
   touched what broke. If the same job has failed on unrelated changes, it is
   flaky, and then the test is the defect.
5. Report the cause and the smallest fix for it. Never re-run a job to get it
   green without saying why it was red: a re-run that passes has not answered
   the question, it has only stopped asking it.
`,
  },

  {
    slug: 'code-review',
    file: `---
name: code-review
description: "Review a change for what a linter cannot see: whether it is correct, what it breaks elsewhere, and which parallel list it forgot to update."
metadata:
  title: "Review what a linter cannot"
  category: engineering
  tags: [review, correctness]
---

## When to use this

A change needs judgment rather than checking. Formatting, import order and
naming are already a tool's job; spend nothing on them.

## How

1. Read enough of the code around the change to know what it is for. A diff
   reviewed on its own can only be judged on style.
2. Ask what ELSE has to know about this. Most defects that reach a user are a
   hand-maintained thing that mirrors a type and did not get the new member: a
   patch object, a switch, a mapper, a column list in an SQL statement. A
   compiler accepts a subset without complaint.
3. Walk the failure paths in this order -- what happens on error, what happens
   when it runs twice, what happens when it is interrupted halfway through. A
   finding is concrete inputs leading to a wrong result; anything vaguer is a
   worry, and worries do not belong in a review.
4. Check that each test proves the behaviour and not the shape of it. A test
   asserting the flags a timeout sets will pass against a timeout that stops
   nothing. Assert the claim the feature makes.
5. Quote the lines under discussion, and say plainly when a change is fine. A
   review that always finds something teaches people to skim reviews.
`,
  },

  {
    slug: 'release-notes',
    file: `---
name: release-notes
description: "Turn merged work, or a thread about it, into release notes written for the person installing the version rather than the person who built it."
metadata:
  title: "Release notes from merged work"
  category: writing
  tags: [releases, changelog]
---

## When to use this

A version is about to go out. Also when a conversation has settled what shipped
and somebody has to write it down.

## How

1. Work from what merged since the last release, not from the commits. A branch
   of nine commits is one entry.
2. Cut everything the reader cannot observe: refactors, dependency bumps,
   pipeline changes, internal renames. An entry with no visible effect is
   padding, and padding is why people stop opening the file at all.
3. Order by what it costs them. Breaking changes first, each with the migration
   written as an instruction; then what is new; then what was fixed.
4. Write each entry from outside the code. "The menu bar icon is a glyph again
   instead of a black square" rather than "corrected iconAsTemplate handling".
5. Link every entry to the change it came from, so a reader who needs the detail
   can go and get it and the note can stay one line.
6. List what is still broken, when a known problem survived the release.
   Somebody is going to hit it, and finding it already written down is a very
   different experience from finding it.

If a change cannot be described without naming a source file, it is probably not
a release note.
`,
  },

  {
    slug: 'weekly-status-report',
    file: `---
name: weekly-status-report
description: "Write the weekly update from what actually happened (merged work, moved tickets, tracked figures) in the same shape as last week."
metadata:
  title: "Weekly status report"
  category: operations
  tags: [reporting, status]
---

## When to use this

A weekly update is due for a team, a project or a client, or last week's exists
and this one has to match it.

## How

1. Find last week's report first (in the files, or the last document you posted)
   and keep its sections and their order. A report that changes shape cannot be
   compared with itself.
2. Gather evidence for the period only: what merged, which tickets closed or
   moved, what shipped, the figures the report tracks. State the date range you
   used.
3. Write four sections in this order: **Done** (outcomes, not activity),
   **Numbers** (each figure beside last week's, with the change), **Blocked**
   (what, on whom, since when), **Next** (three items at most, each with an
   owner).
4. When a number moved for a dull reason -- a holiday, a backfill, a renamed
   field -- say so on the same line.
5. Mark a section *missing* when its source was unavailable. Never fill it from
   memory or copy last week's.
6. With three or more tracked figures, add a line chart of recent weeks in a
   chart fence.
7. Post it as a document titled with the week, then reply with the one sentence
   a reader should take from it. Ask before sending it to anyone outside this
   thread.

One page. If it runs long, cut from Done, never from Blocked.
`,
  },

  {
    slug: 'meeting-notes-to-actions',
    file: `---
name: meeting-notes-to-actions
description: "Turn a meeting transcript or rough notes into decisions, owned actions with dates, and open questions, and nothing else."
metadata:
  title: "Meeting notes to action items"
  category: communication
  tags: [meetings, actions]
---

## When to use this

A transcript, recording summary or page of notes arrives and somebody needs to
know what was agreed and who owes what.

## How

1. Read all of it before writing. Decisions get reversed twenty minutes later;
   only the final position counts.
2. **Decisions**: one line each, with a short quote of the moment it was
   settled, so it can be checked against memory.
3. **Actions** as a table: action, owner, due date, source line. An owner is a
   named person. "We", "the team" or "someone" is not -- move those to Open
   questions as "needs an owner".
4. Convert dates as said ("by Friday") into real dates from the meeting date.
   Where none was given, write "no date"; never invent one.
5. **Open questions**: what was raised and not settled, and who could settle it.
6. Leave out small talk, status recitals, and anything repeated from an earlier
   meeting unless it changed.
7. Post it as a document. Offer to create the actions as tickets or send the
   summary to attendees, and wait for a yes -- both are writes to other people's
   tools.

If the notes are too thin to name owners for most actions, say so at the top
rather than guessing.
`,
  },

  {
    slug: 'inbox-triage',
    file: `---
name: inbox-triage
description: "Sort a mailbox, channel or queue into what needs a person today, this week, or never, with a reason and a suggested action for each."
metadata:
  title: "Inbox triage"
  category: communication
  tags: [email, triage]
---

## When to use this

Email, messages or tickets have piled up and somebody wants to know what
actually needs them.

## How

1. Fix the scope before reading: which inbox or channel, and since when. Default
   to unread items from the last three working days, and say so.
2. Read each item far enough to know who is asking for what. The ask is often in
   the last paragraph, not the subject line.
3. Put every item in one bucket:
   - **Today**: a direct question, a deadline within two days, a customer or
     manager waiting, money or access at stake.
   - **This week**: needs a reply, but nothing breaks if it waits.
   - **FYI**: worth knowing, no action.
   - **Ignore**: newsletters, notifications, threads you are only copied on.
4. For Today and This week, one line each: who, what they want, and the reply or
   action you suggest.
5. Report Ignore as counts by kind of sender. Nobody needs sixty lines saying
   "ignore".
6. Offer to draft replies for the Today bucket. Draft, never send, and never
   archive, label or delete without asking -- a triage that silently files mail
   is worse than none.

Short enough to read in two minutes, most urgent first.
`,
  },

  {
    slug: 'research-brief',
    file: `---
name: research-brief
description: "Answer a research question with a sourced brief: the answer first, then the evidence, how confident it is, and what could not be found."
metadata:
  title: "Research brief"
  category: research
  tags: [research, sources]
---

## When to use this

A question needs looking up -- a market, a regulation, a technology, a company
-- and the person wants an answer to act on, not a reading list.

## How

1. Restate the question in one sentence and name the decision it feeds. If it is
   ambiguous in a way that changes the answer, ask before searching.
2. Search wide, then read deep. Open at least five sources and prefer primary
   ones -- the vendor's docs, the regulator, the filing, the paper -- over
   articles about them. Note each source's date.
3. Write it as a document:
   - **Answer**: two to four sentences, conclusion first.
   - **Confidence**: high, medium or low, and why.
   - **Evidence**: each finding with its source as a link.
   - **Disagreements**: where sources conflict, which you believe and why.
   - **Gaps**: what you could not find. Never fill one with a guess.
4. Put comparisons of more than two options in a table, and figures over time in
   a chart fence.
5. Stay under two pages. Interesting material that does not change the answer
   goes in a short "Also found" list, or goes.

If the only sources are marketing pages, or older than the question allows, say
that plainly before answering.
`,
  },

  {
    slug: 'competitor-scan',
    file: `---
name: competitor-scan
description: "Compare named competitors on what matters to a decision (price, audience, features, recent moves) from their own public pages."
metadata:
  title: "Competitor scan"
  category: research
  tags: [competitors, market]
---

## When to use this

Someone needs to know how a product stacks up against named competitors, or who
the competitors are.

## How

1. Confirm the list and the decision behind it: pricing, a pitch, a roadmap
   call. With no list, propose five and wait for a yes.
2. For each, read their own pricing page, product pages, changelog and docs.
   Record the date you read each; pricing changes.
3. Build one table: company, who it is for, entry price and what it includes,
   three strongest features, one thing it does not do, most notable move in the
   last six months.
4. Mark anything inferred rather than read. "Price on request" stays that; never
   estimate a price and present it as found.
5. Under the table, **What this means**: three to five points tied to the
   decision, including where we are behind. A scan that finds only strengths is
   not believed.
6. Where prices are comparable, add a bar chart of entry and mid tiers in a
   chart fence.
7. Post it as a document with every row linked to its source, and offer to
   repeat it on a schedule.

Public information only: no trial sign-ups, forms or contacting sales without
asking first.
`,
  },

  {
    slug: 'pr-description',
    file: `---
name: pr-description
description: "Write a pull request description from the diff: why it exists, what changed, how it was tested, and where a reviewer should look first."
metadata:
  title: "Pull request description"
  category: engineering
  tags: [git, review]
---

## When to use this

A branch is ready for review and needs a description, or the one it has only
restates the branch name.

## How

1. Read the full diff against the base branch, and the linked issue if there is
   one. Describe the change that is there, not the one that was planned.
2. Title under 72 characters, saying what the change does for someone using it.
3. Body, in these sections:
   - **Why**: the problem in two or three sentences, linked to the issue or
     report.
   - **What changed**: the approach, and any choice a reviewer might question
     with the alternative you rejected.
   - **Testing**: commands run and their result, plus manual steps. If it was
     not tested, say so.
   - **Review first**: the one or two files where a mistake would hurt most.
   - **Risk**: migrations, config, deploy steps, and how to roll it back.
4. Add a screenshot or output for any visible change.
5. Skip the file-by-file tour. The diff is already one.
6. Show the description before opening or editing the pull request -- that is a
   write to a shared repository.

If the diff mixes unrelated changes, say so and suggest the split instead of
describing both as one.
`,
  },

  {
    slug: 'incident-postmortem',
    file: `---
name: incident-postmortem
description: "Write a blameless postmortem from an incident's alerts, logs and chat: timeline, impact, root cause, and actions with owners."
metadata:
  title: "Incident postmortem"
  category: engineering
  tags: [incidents, reliability]
---

## When to use this

An outage or serious bug is resolved and the team needs it written down before
memories drift -- ideally within two working days.

## How

1. Collect evidence first: alerts, error logs, deploy history, the incident
   channel, the fix that merged. Every timestamp you write comes from one of
   these.
2. **Timeline** in UTC: first bad event, detection, response, mitigation,
   resolution. Call out the gap between start and detection; it is usually the
   main finding.
3. **Impact** in numbers: duration, users or requests affected, money or data
   lost. "Some users" is not an impact.
4. **Root cause**: ask why until the answer is a system or a process, not a
   person. Name the triggering change and the condition that let it through.
5. **What went well** and **what did not**, briefly and honestly.
6. **Actions** as a table: action, owner, due date, and whether it prevents a
   repeat or only speeds up detection. Three solid actions beat ten wishes.
7. Blameless throughout: what people did and what they knew at the time, never
   who was careless.
8. Post it as a document marked draft, and ask the incident lead to review it
   before it is shared.

Where the evidence cannot settle the cause, say so rather than picking the
likeliest story.
`,
  },

  {
    slug: 'customer-reply',
    file: `---
name: customer-reply
description: "Draft a reply to a customer that answers what they actually asked, in their register, with the next step clear. Left unsent for review."
metadata:
  title: "Customer reply"
  category: communication
  tags: [support, email]
---

## When to use this

A customer has written in -- a question, a complaint, a request -- and a reply
needs drafting.

## How

1. Read the whole thread and what it points at: earlier tickets, their plan, the
   order in question. The real question is often not the first sentence.
2. Check every fact before you state it -- the order, the docs, the policy. If
   you cannot confirm something, say you will find out.
3. Shape it:
   - The first line answers the question, or names the problem in their words.
   - Then the answer or fix, with exact steps if they have to do something.
   - Then the next step, and when they will hear back.
4. Match their register. Short and plain for a short message; no stock phrases
   like "we apologise for any inconvenience".
5. If they are upset, acknowledge the specific failure once. Do not grovel and
   do not argue.
6. Never promise a refund, credit, discount, date or feature. Flag it for a
   person instead: "needs approval: 20% credit".
7. Leave it as a draft, with anything you were unsure of listed above it.
   Sending is a person's call.

Most replies are under 120 words. Longer ones get skimmed.
`,
  },

  {
    slug: 'blog-post-draft',
    file: `---
name: blog-post-draft
description: "Draft a blog post from a brief or notes: one argument, a concrete opening, a source for every claim, and a headline that says what the reader gets."
metadata:
  title: "Blog post draft"
  category: writing
  tags: [content, marketing]
---

## When to use this

Someone has a topic, a launch, notes or a finding and wants a first draft to
edit and publish.

## How

1. Pin down three things, and ask if the brief does not say: who the reader is,
   what they should believe or do afterwards, and the length (default 800 to
   1,200 words).
2. Gather material from the notes, the product and past posts in the files, so
   the draft matches the house voice. Every number or claim needs a source.
3. Headline: specific over clever. "How we cut build time from 9 minutes to 2"
   beats "Speeding things up".
4. Open on the concrete thing -- a number, a moment, the reader's problem -- not
   background or a rhetorical question.
5. One idea per section, under ## subheads a skimmer could read alone. Use an
   example, code or a chart fence where it carries the argument.
6. End on the one action or takeaway. No "In conclusion", no recap.
7. Cut adverbs, throat-clearing, and any sentence that could go without loss.
8. Post it as a document with the headline, a one-line social summary, and a
   list of claims the author must check. Never publish it yourself.
`,
  },

  {
    slug: 'spreadsheet-cleanup',
    file: `---
name: spreadsheet-cleanup
description: "Clean a messy spreadsheet or CSV (headers, types, duplicates, blanks, inconsistent values) into a tidy copy, with a log of every change."
metadata:
  title: "Spreadsheet cleanup"
  category: operations
  tags: [data, csv]
---

## When to use this

An export is too messy to sort, filter or import: merged headers, mixed date
formats, duplicate rows, "N/A" in number columns.

## How

1. Never edit the original. Work on a copy named with a -clean suffix.
2. Profile before changing anything, and report it: rows and columns, empty
   columns, each column's apparent type and how many values do not fit it,
   likely duplicates.
3. Fix structure: one header row, lower_snake_case names, one value per cell, no
   totals or note rows inside the data.
4. Fix values: trim whitespace, ISO dates (YYYY-MM-DD), numbers without currency
   signs or thousands separators, one spelling per category ("NY", "New York"
   and "new york" become one).
5. Leave blanks empty, not zero. Missing and zero are different facts.
6. Remove exact duplicate rows. List near-duplicates -- same email, different
   name -- and ask; never merge on a guess.
7. Keep a change log: each rule applied and how many cells it touched, plus what
   is still unresolved.
8. Deliver the clean file and the log, and say in one line whether it is now
   safe to import or analyse.

If more than a tenth of a column will not parse, stop and ask what the column
means before converting it.
`,
  },

  {
    slug: 'onboarding-guide',
    file: `---
name: onboarding-guide
description: "Write an onboarding guide for someone new from the existing docs, repos and chat: day-one setup, who to ask, and a first real task."
metadata:
  title: "Onboarding guide"
  category: operations
  tags: [onboarding, docs]
---

## When to use this

Someone is joining a team, project or product, and what they need to know is
scattered across docs, repos, chat and people's heads.

## How

1. Ask who it is for -- role and experience -- and what they should be able to
   do by the end of week one. That goal decides what goes in.
2. Read what exists: READMEs, the wiki, the handbook, recent chat about setup
   trouble. A setup question asked twice belongs in the guide.
3. Write it in this order:
   - **Day one**: access to request and tools to install, with exact commands or
     links. Run each command if you can.
   - **How things work here**: the systems and terms they will hear first, one
     line each.
   - **Who to ask**: a table of topic and person or channel.
   - **First task**: one small, real piece of work with a clear finish line.
   - **Week one**: a checklist.
4. Link to existing docs rather than copying them; copies go stale.
5. Mark any step you could not verify "(unchecked)".
6. End with the contradictions and gaps you found in the docs, for their owners.
7. Post it as a document. Ask before sending it to the new person or adding it
   to a shared wiki.
`,
  },

  {
    slug: 'decision-memo',
    file: `---
name: decision-memo
description: "Write a one-page decision memo: the decision needed, the real options and their trade-offs, a recommendation, and what would change it."
metadata:
  title: "Decision memo"
  category: writing
  tags: [decisions, strategy]
---

## When to use this

A choice has to be made -- a vendor, a hire, a design, a price -- and whoever
decides needs the options laid out fairly on one page.

## How

1. Write the decision as a question with a deadline: "Which payment provider do
   we launch with, by 1 March?" If you cannot, ask what is being decided and by
   whom.
2. Gather the facts -- costs, constraints, data, what was tried before -- and
   link every figure to its source.
3. Lay out two to four real options, always including doing nothing. For each:
   what it is, cost, benefit, main risk, and what it rules out.
4. Compare them in one table on the same criteria. When costs differ over time,
   add a chart fence.
5. **Recommendation**: one paragraph, with the reason that decides it rather
   than every reason.
6. **What would change this**: the fact that would flip the recommendation if it
   were different. It tells the decider where to push.
7. **Who decides**, and what happens once they have.
8. One page. Background goes in a link or an appendix.

Present every option fairly even when you have a view -- a memo that argues for
one in disguise gets a decision made without the facts. Post it as a document
and leave the call to the person.
`,
  },
];

/* ------------------------------------------------------------------ */

/** Lookup by slug. Undefined rather than a throw, so a caller decides. */
export function starterSkill(slug: string): StarterSkill | undefined {
  return STARTER_SKILLS.find((s) => s.slug === slug);
}

/**
 * Which starter skills a brand-new workspace installs.
 *
 * Not all of them. The indirection is the seam that keeps `seed.ts` from
 * growing a list of its own, and since 0.9 it is doing the job it was left
 * here for: sixteen skills arriving unasked in a new workspace would turn the
 * Skills screen into a catalogue to wade through before it is a list of your
 * own. The rest are one click away in the library (`skill.library`).
 *
 * The original four stay, so a workspace created today gets what one created
 * last month got. The two added beside them are `meeting-notes-to-actions` and
 * `research-brief`, for one reason each:
 *
 * - they need no connector. A new workspace has none, and a skill that only
 *   works against a mailbox or a tracker would sit installed and useless. Both
 *   of these work on a pasted transcript or the open web.
 * - they are not about code. Three of the original four are, and a first-run
 *   screen that reads as a set for one kind of work tells everybody else the
 *   product is not for them. `research-brief` also matches the Research bot a
 *   new workspace is seeded with.
 */
export const SEED_SKILL_SLUGS = [
  'commit-message',
  'failing-build',
  'code-review',
  'release-notes',
  'meeting-notes-to-actions',
  'research-brief',
];

/* ------------------------------------------------------------------ */
/* The library                                                         */
/* ------------------------------------------------------------------ */

/**
 * The shelves the library is arranged on, in the order they are shown.
 *
 * Carried in each file's own `metadata.category`, which `parseSkillFile`
 * already reads and `Skill.category` already stores, rather than as a second
 * field on `StarterSkill`: the file is the skill, and a category that lived
 * beside it would be lost the moment the skill was exported. The test holds
 * every starter to one of these.
 */
export const SKILL_CATEGORIES = [
  'writing',
  'research',
  'engineering',
  'operations',
  'communication',
] as const;

export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export const SKILL_CATEGORY_LABELS: Record<SkillCategory, string> = {
  writing: 'Writing',
  research: 'Research',
  engineering: 'Engineering',
  operations: 'Operations',
  communication: 'Communication',
};

export function isSkillCategory(value: string): value is SkillCategory {
  return (SKILL_CATEGORIES as readonly string[]).includes(value);
}

/** One starter skill as the library lists it. */
export interface SkillLibraryEntry {
  slug: string;
  title: string;
  description: string;
  category: SkillCategory;
  /** A skill with this slug is already in the workspace that asked. */
  installed: boolean;
}

/**
 * The starter set as a library, marked against what a workspace already has.
 *
 * Read through `parseSkillFile`, the one reader of the format, so the title and
 * description listed are exactly the ones installing would store. Ordered by
 * shelf, then as `STARTER_SKILLS` lists them. A starter whose category is not a
 * shelf lands on `writing` rather than vanishing -- the test forbids that case,
 * so this is a fallback for a hand edit, not a policy.
 */
export function skillLibrary(installedSlugs: Iterable<string>): SkillLibraryEntry[] {
  const have = new Set(installedSlugs);
  const entries = STARTER_SKILLS.map((s) => {
    const p = parseSkillFile(s.file, s.slug);
    return {
      slug: s.slug,
      title: p.title,
      description: p.description,
      category: isSkillCategory(p.category) ? p.category : ('writing' as const),
      installed: have.has(s.slug),
    };
  });
  const rank = (c: SkillCategory): number => SKILL_CATEGORIES.indexOf(c);
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank(a.e.category) - rank(b.e.category) || a.i - b.i)
    .map(({ e }) => e);
}
