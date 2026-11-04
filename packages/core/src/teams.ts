/**
 * Team templates: a channel and its agents in one click (agent channels,
 * step 9).
 *
 * WHY A TEAM IS BUILT FROM AGENT TEMPLATES, NOT ALONGSIDE THEM
 *
 * A team names its agents by `BOT_TEMPLATES` id and carries nothing about
 * them of its own: no second copy of a role or a brief that could drift from
 * the one the Agent templates screen shows (the drift `templates.ts` was made
 * to end). What a team adds is only what belongs to the channel: its name,
 * the one sentence it is for, who leads, and a few starter notes for the
 * brief. Like an agent template, nothing here is stored: a team made from a
 * template is an ordinary channel the person can rename, re-staff or empty.
 *
 * WHAT THE STARTER FACTS MAY SAY
 *
 * They go into the brief as the person's own notes, so every agent reads them
 * on every turn (`briefBlock`). That is why they are only things true for any
 * business -- ways of working ("Ask before sending anything to a customer.") --
 * and never a number, a tool or a policy we would be making up for them.
 */

import { botTemplate } from './templates.js';

export interface TeamTemplate {
  /** Stable key, sent by `team.create`. Never written to the database. */
  id: string;
  /** The card's title, and the channel's default name, lower-cased (#sales). */
  name: string;
  /** The card's one line: what the team does for you. */
  blurb: string;
  /** The channel's purpose: one plain sentence. */
  purpose: string;
  /** Agent template ids, lead first. 2-4 of them. */
  agents: string[];
  /** The agent template that coordinates; one of `agents`. */
  lead: string;
  /** Starter facts for the brief, by 'person'. 2-3, true for any business. */
  facts: string[];
  /**
   * The first question, already typed in the team home's "Ask the team" box
   * when the team is made from the welcome: one Enter from a first answer
   * (Brandon, 2026-11-02: cut the steps between installing and a team's
   * first good answer). Something any business can ask on day one, with no
   * app connected yet, in the person's own voice.
   */
  starter: string;
  /**
   * What to ask next (UX 8): two or three more questions, offered as chips
   * under the team home's Ask box until the team has its first conversation.
   * Same rules as `starter`: day-one questions, no app needed, the person's
   * own voice. Never the starter itself, which is already typed in the box.
   */
  next: string[];
  /**
   * Whether the team starts with the daily summary on (step 10). Read by
   * `team.create` once that step exists; until then it is only data.
   */
  digest: boolean;
}

export const TEAM_TEMPLATES: TeamTemplate[] = [
  {
    id: 'sales',
    name: 'Sales',
    blurb: 'Finds the right people, writes the first email, and follows up after every call.',
    purpose: 'Find new customers, follow up with the ones we are talking to, and keep every deal moving.',
    agents: ['pipeline', 'prospecting', 'deck-builder'],
    lead: 'pipeline',
    facts: [
      'Ask before sending anything to a customer or a lead.',
      'Write the way we already write to customers, short and plain.',
      'Keep notes on every deal in one place, so anyone can pick it up.',
    ],
    starter: 'Get me ready for my next sales call',
    next: ['Write a follow-up email after a first meeting', 'Find ten companies like my best customer', 'Turn my notes into a short sales deck'],
    digest: true,
  },
  {
    id: 'finance',
    name: 'Finance',
    blurb: 'Keeps the books matched, chases unpaid invoices, and says where the money went.',
    purpose: 'Keep the books right, get invoices paid, and tell us where the money goes.',
    agents: ['ledger', 'collections', 'spend'],
    lead: 'ledger',
    facts: [
      'Ask before paying, refunding or moving any money.',
      'Ask before sending a reminder to a customer.',
      'Say where every number came from.',
    ],
    starter: 'Make me a simple monthly budget I can fill in',
    next: ['Write a polite reminder for an unpaid invoice', 'Explain what to check before the month ends', 'Sort these costs into categories'],
    digest: true,
  },
  {
    id: 'support',
    name: 'Support',
    blurb: 'Sorts the inbox, drafts the replies, and puts the urgent ones in front of you.',
    purpose: 'Answer customers quickly and kindly, and make sure nothing urgent waits.',
    agents: ['help-desk', 'reply-drafter', 'customer-voice'],
    lead: 'help-desk',
    facts: [
      'Ask before sending anything to a customer.',
      'Anything about money, a refund or an angry customer goes to a person first.',
      'Answer from what we have written down; when it is not there, say so.',
    ],
    starter: 'Write a kind reply to a customer whose order is late',
    next: ['Write answers to our five most common questions', 'Draft a reply that says no to a refund, kindly', 'Sum up what customers asked for this week'],
    digest: true,
  },
  {
    id: 'marketing',
    name: 'Marketing',
    blurb: 'Writes the posts and emails, shares each launch everywhere, and designs what they need.',
    purpose: 'Tell people what we make, in posts, emails and launches, and keep it all sounding like us.',
    agents: ['content', 'launch-distributor', 'lifecycle-email', 'creative-director'],
    lead: 'content',
    facts: [
      'Ask before publishing or sending anything.',
      'Write the way we already sound, not like an advert.',
      'Never make a claim about the product we cannot back up.',
    ],
    starter: 'Write three short posts that say what we do',
    next: ['Draft an email announcing something new', 'Plan a month of posts, one a week', 'Rewrite our About page so it sounds like us'],
    digest: true,
  },
];

/** Lookup by id. Undefined rather than a throw: the id comes from a client. */
export function teamTemplate(id: string): TeamTemplate | undefined {
  return TEAM_TEMPLATES.find((t) => t.id === id);
}

/** The agents' default names, lead first -- the chips on a team's card. */
export function teamAgentNames(team: TeamTemplate): string[] {
  const ids = [team.lead, ...team.agents.filter((id) => id !== team.lead)];
  return ids.map((id) => botTemplate(id)?.name).filter((n): n is string => Boolean(n));
}

/**
 * A channel name nobody has: the team's own (`sales`), else `sales-2`,
 * `sales-3`... Compared case-blind, as the client's `checkChannelName` does.
 * Lower case with hyphens and at most 48 characters, the client's channel
 * rule (ui lib/channel.ts `normalizeChannelName`), kept short enough for a
 * suffix.
 */
export function freeChannelName(wanted: string, taken: readonly string[]): string {
  const base =
    wanted
      .trim()
      .replace(/^#/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 44)
      .replace(/-+$/, '') || 'team';
  const used = new Set(taken.map((n) => n.trim().replace(/^#+/, '').toLowerCase()));
  if (!used.has(base)) return base;
  for (let i = 2; ; i += 1) {
    const next = `${base}-${i}`;
    if (!used.has(next)) return next;
  }
}
