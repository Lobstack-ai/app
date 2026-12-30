import {
  APPROVAL_POLICY_LABELS,
  describeFilter,
  describeSource,
  type ApprovalPolicy,
  type CatchUpPolicy,
  type Routine,
  type Trigger,
  type TriggerWordsInput,
  type WorkflowStep,
} from '@harness/core';
import { cronToEnglish, describeWhen } from '../../../lib/cron.js';
import { displayChannelName } from '../../../lib/channel.js';

/*
 * The recipe in words (A1).
 *
 * A routine or a trigger read as a sentence: when, who, does, asks before,
 * posts to, if missed. Each card has a headline (the fact) and a quieter line
 * under it (the qualification). Pure, so every sentence the canvas says can be
 * held by a test without a browser.
 */

export interface Words {
  headline: string;
  detail: string | null;
}

/* ------------------------------------------------------------------ */
/* When                                                                */
/* ------------------------------------------------------------------ */

export function routineWhen(
  r: Pick<Routine, 'scheduleCron' | 'timezone' | 'enabled' | 'nextRunAt'>,
  now: Date = new Date(),
  zone: string | null = null,
): Words {
  if (!r.scheduleCron) {
    return { headline: 'Only when you run it', detail: 'No schedule. It waits for Run now.' };
  }
  const parts: string[] = [];
  if (!r.enabled) parts.push('Off, so it will not run until it is turned on');
  else if (r.nextRunAt) parts.push(`Next ${describeWhen(new Date(r.nextRunAt), now)}`);
  // A zone only needs saying when it is not this window's own: then "06:30" is someone else's.
  if (r.timezone && r.timezone !== zone) parts.push(`${r.timezone.replace(/_/g, ' ')} time`);
  return { headline: cronToEnglish(r.scheduleCron), detail: parts.length ? parts.join(' · ') : null };
}

export function triggerWhen(
  t: Pick<Trigger, 'source' | 'config' | 'filter' | 'repoFilter' | 'actorLogin'>,
  names: TriggerWordsInput['names'] = {},
  githubTitle: string | null = null,
): Words {
  const headline =
    t.source === 'github'
      ? `${githubTitle ?? 'A GitHub event'}${t.repoFilter ? ` on ${t.repoFilter}` : ''}${t.actorLogin ? `, for ${t.actorLogin}` : ''}`
      : describeSource(t.source, t.config ?? {}, names);
  const conditions = t.filter?.conditions?.length ?? 0;
  return {
    headline,
    detail: conditions > 0 ? describeFilter(t.filter) : 'Every event, up to its limits',
  };
}

/* ------------------------------------------------------------------ */
/* Asks before                                                         */
/* ------------------------------------------------------------------ */

/** What each policy means for the person, in one line. */
export function approvalSentence(policy: ApprovalPolicy): string {
  switch (policy) {
    case 'ask_always':
      return 'Asks about everything, reads included';
    case 'ask_on_write':
      return 'Asks before it changes anything';
    case 'auto':
      return 'Never asks';
  }
}

/**
 * The choices a step's Approval chip offers. Null keeps the bot's own, which
 * is the default and the first. Labels are the app's (APPROVAL_POLICY_LABELS),
 * so a step and a bot's profile describe the same policy the same way.
 */
export const STEP_APPROVALS: Array<{ value: ApprovalPolicy | null; label: string; chip: string }> = [
  { value: null, label: 'The agent’s own setting', chip: 'Agent’s own' },
  { value: 'ask_on_write', label: APPROVAL_POLICY_LABELS.ask_on_write, chip: 'Asks before changes' },
  { value: 'ask_always', label: APPROVAL_POLICY_LABELS.ask_always, chip: 'Asks always' },
  { value: 'auto', label: APPROVAL_POLICY_LABELS.auto, chip: 'Never asks' },
];

export interface StepOverride {
  /** 1-based, as the person counts. */
  n: number;
  title: string;
  words: string;
}

/**
 * Asks before, for a routine: the bot's own policy, then each step that says
 * otherwise. A step on another bot follows that bot's policy unless it sets
 * one, so it is listed too: the person is reading "what will stop and ask
 * me", and a different bot is a different answer.
 */
export function routineAsks(
  botName: string,
  policy: ApprovalPolicy,
  steps: WorkflowStep[] | null | undefined,
  botsById: (id: string) => { name: string; approvalPolicy: ApprovalPolicy } | undefined = () => undefined,
): Words & { overrides: StepOverride[] } {
  const overrides: StepOverride[] = [];
  (steps ?? []).forEach((s, i) => {
    const title = stepTitle(s, i);
    if (s.approval) {
      overrides.push({ n: i + 1, title, words: approvalSentence(s.approval) });
      return;
    }
    const other = s.botId ? botsById(s.botId) : undefined;
    if (other && other.approvalPolicy !== policy) {
      overrides.push({ n: i + 1, title, words: `${approvalSentence(other.approvalPolicy)}, as ${other.name} does` });
    }
  });
  return { headline: approvalSentence(policy), detail: `${botName}’s own setting`, overrides };
}

/**
 * A trigger runs with nobody watching (lesson 33): it reads and reports, and
 * anything acting is refused. Said as the fact it is, with the limits under it.
 */
export function triggerAsks(t: Pick<Trigger, 'maxPerMinute' | 'maxPerDay'>): Words {
  return {
    headline: 'Nobody is watching, so it only reads and reports',
    detail: `Anything that would change something is refused and noted. At most ${t.maxPerMinute} a minute and ${t.maxPerDay} a day.`,
  };
}

/* ------------------------------------------------------------------ */
/* Posts to                                                            */
/* ------------------------------------------------------------------ */

export function postsTo(channelName: string | null, botName: string): Words {
  if (channelName) {
    return { headline: displayChannelName(channelName), detail: 'A new thread there for each run' };
  }
  return { headline: `${botName}’s direct messages`, detail: 'A new thread for each run' };
}

/* ------------------------------------------------------------------ */
/* If missed                                                           */
/* ------------------------------------------------------------------ */

export const CATCH_UP: Array<{ value: CatchUpPolicy; label: string; line: string; headline: string }> = [
  {
    value: 'ask',
    label: 'Ask',
    headline: 'Asks you first',
    line: 'A run missed while the computer slept waits for you to run it or let it go.',
  },
  {
    value: 'once',
    label: 'Run once',
    headline: 'Runs once when the computer wakes',
    line: 'However many it missed, it catches up with a single run.',
  },
  {
    value: 'all',
    label: 'Run all',
    headline: 'Runs every one it missed',
    line: 'One after another when the computer wakes, up to a limit.',
  },
  {
    value: 'skip',
    label: 'Skip',
    headline: 'Skips what it missed',
    line: 'Notes the miss and waits for the next time on the schedule.',
  },
];

export function catchUpWords(policy: CatchUpPolicy | undefined): Words {
  const c = CATCH_UP.find((x) => x.value === (policy ?? 'ask')) ?? CATCH_UP[0]!;
  return { headline: c.headline, detail: c.line };
}

/* ------------------------------------------------------------------ */
/* Steps                                                               */
/* ------------------------------------------------------------------ */

/** A step's name as shown: its own title, or its place. */
export function stepTitle(step: Pick<WorkflowStep, 'title'>, index: number): string {
  return step.title.trim() || `Step ${index + 1}`;
}

/** The first sentence-ish of an instruction, for a step in read mode. */
export function firstLine(md: string, max = 180): string {
  const line = md
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '');
  if (!line) return '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
