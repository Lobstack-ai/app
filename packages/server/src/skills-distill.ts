import type { Skill, Id } from '@harness/core';
import { ProtocolError, ErrorCodes, slugify } from '@harness/core';
import type { Store } from '@harness/store';
import { describeGrantedWork } from './threadWork.js';

/**
 * The largest SKILL.md we will store, in characters.
 *
 * Shared with `skill.add`'s check in `rpc.ts` — one number, because a skill
 * distilled from a thread is billed on every future turn exactly like a
 * pasted one, and the reader should not have to notice the two limits agree
 * by coincidence rather than by declaration.
 */
export const MAX_SKILL_CHARS = 64_000;

/**
 * `distilSkill`: `distilRoutine`'s sibling for the other half of Phase 2.
 *
 * `distilRoutine` turns a thread that already worked into a schedule; this
 * turns the same evidence into something a bot *reads on every future turn*,
 * not just replays on a timer. Both are mechanical rather than a model call,
 * for the reason the comment at the top of `routines.ts` gives: this runs on
 * a thread the user is already looking at, so they can read and edit the
 * result immediately, and it costs nothing to try.
 *
 * A routine's instruction says "do this again"; a skill's body says "here is
 * how, in general" — so unlike `distilRoutine`, this does not tell the model
 * to look up today's values in place of the ones in the transcript. It keeps
 * the concrete steps as an example of the shape of the work, which is what a
 * skill is for.
 *
 * The result is stored through `store.skills.upsert` with `source: 'thread'`
 * and `sourceThreadId` set — the same mechanism `skill.add` uses for a paste,
 * so a distilled skill is bound to bots, exported and removed exactly like
 * any other one. It is never given a description of its own here: the model
 * matches a skill on its description, and a good one requires judgment about
 * *when* to reach for the thing, which the transcript does not say. The user
 * fills it in before the skill can do any good, the same way `skill.add`
 * already warns when a pasted file arrived with one missing.
 */
export function distilSkill(store: Store, threadId: Id, title: string): Skill {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) {
    throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'A skill needs a name.');
  }

  // `require` alone is the validation: a thread that does not exist should
  // fail loudly here rather than as a skill nobody can trace back to anything.
  store.threads.require(threadId);
  const runs = store.runs.listByThread(threadId).filter((r) => r.status === 'done');

  if (runs.length === 0) {
    throw new ProtocolError(
      ErrorCodes.CONFLICT,
      'Nothing in this thread finished successfully, so there is no skill to save yet.',
    );
  }

  const humanTurns = store.messages
    .listByThread(threadId)
    .filter((m) => m.authorKind === 'human')
    .map((m) => m.bodyMd.trim())
    .filter(Boolean);

  /* The nouns, not just the verbs -- see threadWork.ts. A skill is read on
     every future turn, so "browser/browser_navigate" alone was costing tokens
     to say almost nothing. */
  const work = describeGrantedWork(store, threadId);

  const body = [
    '## What this is for',
    '',
    humanTurns.length === 1
      ? humanTurns[0]
      : humanTurns.map((t, i) => `${i + 1}. ${t}`).join('\n'),
    '',
    work.length > 0 ? '## How it went last time' : '',
    work.length > 0 ? work.map((line) => `- ${line}`).join('\n') : '',
    '',
    'Treat the steps above as an example of the shape of the work, not a script',
    'to replay literally — the names, paths and values in them were true for',
    'that run and may not be true for this one.',
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // A very long thread produces a very long "how it went last time" section.
  // Truncate rather than refuse: the instruction half is what matters and is
  // always short, so cutting the tail keeps a usable skill instead of an error
  // a person did nothing to deserve.
  const clipped =
    body.length > MAX_SKILL_CHARS
      ? `${body.slice(0, MAX_SKILL_CHARS)}\n\n…(truncated: the source thread was longer than fits here)`
      : body;

  const { skill } = store.skills.upsert({
    slug: slugify(trimmedTitle),
    title: trimmedTitle,
    // Left blank on purpose — see the note above the function.
    description: '',
    body: clipped,
    version: '',
    author: '',
    license: '',
    category: '',
    tags: [],
    source: 'thread',
    sourceThreadId: threadId,
  });

  return skill;
}
