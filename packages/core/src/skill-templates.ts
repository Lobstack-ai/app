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
  category: code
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
  category: code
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
  category: code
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
];

/* ------------------------------------------------------------------ */

/** Lookup by slug. Undefined rather than a throw, so a caller decides. */
export function starterSkill(slug: string): StarterSkill | undefined {
  return STARTER_SKILLS.find((s) => s.slug === slug);
}

/**
 * Which starter skills a brand-new workspace installs.
 *
 * All of them, today. The indirection is still worth its line, and not for the
 * sake of symmetry with `SEED_TEMPLATE_IDS`: it is the seam that keeps `seed.ts`
 * from growing a list of its own. A future starter skill that is genuinely
 * situational -- one that only makes sense against a connector the workspace may
 * not have -- gets added to `STARTER_SKILLS` and left out of this array, and
 * nothing in the daemon has to change for that to work.
 */
export const SEED_SKILL_SLUGS = STARTER_SKILLS.map((s) => s.slug);
