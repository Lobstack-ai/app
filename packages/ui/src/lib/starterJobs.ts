import { botTemplate, type BotTemplate } from '@harness/core';

/**
 * The first question a new person is asked: what do you want help with?
 *
 * WHY THESE ARE NOT NEW TEMPLATES
 *
 * Each one is a written-up job that already exists in `@harness/core`'s
 * `BOT_TEMPLATES`, with its brief, its skills and its schedule. This list only
 * puts it in the words a person would use to ask for it ("follow up after
 * sales calls", not "Pipeline"), names the ONE connector worth suggesting, and
 * writes the first task to try. Making the agent goes through the same
 * `fromTemplate` and `bot.create` the full form uses, so an agent made here and
 * one made from the catalogue cannot differ.
 *
 * THE CONNECTOR IS A SUGGESTION
 *
 * Every first task below works with nothing connected -- it asks the person to
 * paste what the agent would otherwise read -- because the point of the first
 * run is to see an agent do something, and a sign-in is the step most people
 * stop at. `connector` is one of the template's own kinds, so connecting it is
 * exactly what the template already wants; `null` means the job needs nothing
 * (research reads the web, which every agent can do).
 */
export interface StarterJob {
  /** Stable key, for tests and the fixture URL. */
  id: string;
  /** The choice, as a person asks for it. */
  ask: string;
  /** One line on what the agent will do, in the same voice. */
  blurb: string;
  /** The `BOT_TEMPLATES` id it is made from. */
  templateId: string;
  /** The agent's default name, when the template's would be jargon ("PR review"). */
  name?: string;
  /** The one connector kind to suggest, or null when it needs none. */
  connector: string | null;
  /** The first task, ready to send. Square brackets mark what to fill in. */
  firstTask: string;
}

export const STARTER_JOBS: readonly StarterJob[] = [
  {
    id: 'sales-follow-up',
    ask: 'Follow up after sales calls',
    blurb: 'Reads your call notes and drafts each follow-up. Nothing is sent until you say so.',
    templateId: 'pipeline',
    connector: 'attio',
    firstTask:
      'Here are my notes from a sales call:\n\n[paste your notes]\n\n' +
      'Draft the follow-up email, and list what I promised to send and by when.',
  },
  {
    id: 'support-inbox',
    ask: 'Sort the support inbox',
    blurb: 'Goes through new tickets, drafts the routine replies, and flags what needs a person.',
    templateId: 'help-desk',
    connector: 'intercom',
    firstTask:
      'Here are some support messages we got recently:\n\n[paste a few messages]\n\n' +
      'Sort them by how urgent they are, draft a reply for the routine ones, and tell me which need a person.',
  },
  {
    id: 'weekly-report',
    ask: 'Write the weekly status report',
    blurb: 'Turns the week’s work into the same short report, in the same shape, every week.',
    templateId: 'weekly-report',
    connector: 'linear',
    firstTask:
      'Write this week’s status report from these notes:\n\n[paste what happened this week]\n\n' +
      'Keep it short: what shipped, what is late, and what needs a decision. Format it as a document I can share.',
  },
  {
    id: 'reconcile-payouts',
    ask: 'Reconcile payouts',
    blurb: 'Matches payouts against your bank, finds what is missing or doubled, and asks before any refund.',
    templateId: 'ledger',
    connector: 'stripe',
    firstTask:
      'Here are last month’s payouts and the matching bank deposits:\n\n[paste both lists]\n\n' +
      'Match them up and list anything missing, doubled or short, with the amounts.',
  },
  {
    id: 'research-company',
    ask: 'Research a company',
    blurb: 'Writes one page on a company from public sources, with a link for every claim.',
    templateId: 'prospecting',
    connector: null,
    firstTask:
      'Research [company name] for me: what they do, who runs it, recent news, and anything that matters before a first call. ' +
      'Link every source, and format it as a document I can share.',
  },
  {
    id: 'review-code',
    ask: 'Review code changes',
    blurb: 'Reads a change and says whether it is correct, what it could break, and what to fix first.',
    templateId: 'pr-review',
    name: 'Code review',
    connector: 'github',
    firstTask: 'Review this change and tell me whether it is safe to merge, and what you would fix first:\n\n[paste a diff or a pull request link]',
  },
  {
    id: 'meeting-actions',
    ask: 'Turn meetings into action items',
    blurb: 'Reads a transcript or your notes and writes down only what was decided, and who owes what.',
    templateId: 'meeting-notes',
    connector: 'notion',
    firstTask:
      'Here are the notes from a meeting:\n\n[paste notes or a transcript]\n\n' +
      'Write down what was decided, and each action item with an owner and a date.',
  },
  {
    id: 'write-content',
    ask: 'Draft posts and articles',
    blurb: 'Drafts an article in your voice, then the social posts that go with it.',
    templateId: 'content',
    connector: 'notion',
    firstTask:
      'Draft a short article about [topic] for [who it is for], then three social posts that point to it. ' +
      'Format the article as a document I can edit.',
  },
];

/**
 * The welcome's six jobs (approved design, 2026-12-15: "What should your
 * first agent do?"). The everyday asks of somebody who has never met an
 * agent, each in their words, each made from an existing template like the
 * jobs above. Every first task ends in something the agent writes -- a draft,
 * a document, a fix -- so the first thing a new person sees is an approval
 * card, then the receipt for the run, within the first minute. Nothing in
 * them sends, posts or pays.
 */
export const FIRST_RUN_JOBS: readonly StarterJob[] = [
  {
    id: 'answer-email',
    ask: 'Answer my email',
    blurb: 'Drafts replies; you send',
    templateId: 'reply-drafter',
    connector: 'gmail',
    firstTask:
      'Here is an email I need to answer:\n\n[paste the email]\n\n' +
      'Draft my reply and save it as a document I can edit. Don’t send anything.',
  },
  {
    id: 'keep-books',
    ask: 'Keep my books',
    blurb: 'Budgets, invoices, receipts',
    templateId: 'ledger',
    connector: 'stripe',
    firstTask:
      'Here are this month’s invoices and receipts:\n\n[paste them]\n\n' +
      'Sort them into a simple budget by category, flag anything unpaid, and save it as a document I can share.',
  },
  {
    id: 'research-topic',
    ask: 'Research a topic',
    blurb: 'Reads the web, writes it up',
    templateId: 'research',
    connector: null,
    firstTask: 'Research [topic] for me. Read what is out there, then write it up as a one-page document I can share, with a link for every claim.',
  },
  {
    id: 'fix-code',
    ask: 'Fix my code',
    blurb: 'Changes files, runs tests',
    templateId: 'bug-fixer',
    connector: 'github',
    firstTask:
      'Here is a bug I want fixed:\n\n[describe the bug, or paste the error]\n\n' +
      'Find the cause in [the folder or repository], make the smallest fix, and run the tests to show it works.',
  },
  {
    id: 'plan-week',
    ask: 'Plan my week',
    blurb: 'Calendar and to-dos',
    templateId: 'chaser',
    name: 'Planner',
    connector: 'notion',
    firstTask:
      'Here are my calendar and my to-do list for this week:\n\n[paste them]\n\n' +
      'Plan my week day by day with the most important things first, and save the plan as a document I can keep.',
  },
  {
    id: 'write-post',
    ask: 'Write a post',
    blurb: 'Blog, LinkedIn, newsletter',
    templateId: 'content',
    connector: 'notion',
    firstTask: 'Write a short post about [topic] for [my blog, LinkedIn or my newsletter], in my voice. Save it as a document I can edit. Don’t publish anything.',
  },
];

/** The welcome's jobs, in the design's order. */
export function topJobs(): StarterJob[] {
  return [...FIRST_RUN_JOBS];
}

export function starterJob(id: string): StarterJob | undefined {
  return STARTER_JOBS.find((j) => j.id === id) ?? FIRST_RUN_JOBS.find((j) => j.id === id);
}

/** The template a job is made from. Every id above is checked by a test. */
export function jobTemplate(job: StarterJob): BotTemplate {
  const t = botTemplate(job.templateId);
  if (!t) throw new Error(`starter job ${job.id} names no template: ${job.templateId}`);
  return t;
}

/**
 * The template's name, or the first "Name 2", "Name 3" that is free.
 *
 * A seeded workspace already has some of these, and a person on their first
 * screen should not meet "that name is taken" before they have met an agent.
 */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.trim().toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let i = 2; ; i += 1) {
    const next = `${name} ${i}`;
    if (!used.has(next.toLowerCase())) return next;
  }
}
