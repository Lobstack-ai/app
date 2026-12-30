/**
 * A channel's daily summary (agent channels, step 10): the words and the
 * schedule of the one routine the channel home's "Daily summary" switch makes.
 *
 * Here, not in the daemon, because the window's demo (fixtures) makes the same
 * routine and the two must not drift. The daemon's server/channelDigest.ts
 * keeps it attached to the channel: on the lead, posting in the channel, gone
 * with the channel.
 *
 * WHY "NOTHING" AND NOT A RULE IN THE SCHEDULER
 *
 * Whether a day was quiet is a judgement about what was said, and the agent
 * reading the channel is the one placed to make it. So the instruction asks it
 * to answer exactly `NOTHING` on a quiet day, and the scheduler takes that
 * answer, from any routine, as "there was nothing to post" (`isNothingReply`)
 * and hides the conversation it opened. A summary that says "nothing
 * happened" every morning would teach a person to stop reading it.
 */

import type { Channel } from './domain.js';

/** Weekdays at 9:00, read in the routine's own zone (the person's). */
export const DIGEST_CRON = '0 9 * * 1-5';

/**
 * The one tool the summary needs: reading the channel. Not `update_brief`,
 * though it is read-only-class and would pass unattended: the summary reports
 * on the day, and the team's notes are kept by the agents as the work happens
 * and by the person. An unattended job re-filing the day's questions every
 * morning would only make duplicates for the brief to refuse.
 */
export const DIGEST_TOOLS: readonly string[] = ['read_channel'];

/** The words a routine answers on a day with nothing to report. */
export const NOTHING_REPLY = 'NOTHING';

const bare = (channel: Pick<Channel, 'name'>): string => channel.name.replace(/^#/, '');

/** "Daily summary for #ops": the routine's name, and so its conversation's title. */
export function digestName(channel: Pick<Channel, 'name'>): string {
  return `Daily summary for #${bare(channel)}`;
}

/** What the lead is asked each weekday morning. */
export function digestInstruction(channel: Pick<Channel, 'name'>): string {
  const name = `#${bare(channel)}`;
  return [
    `Read ${name} with read_channel (limit 50) and write a short summary of the last day there, for the person who runs this team.`,
    '',
    'Three parts, each a few short lines: what got done, what is stuck (and on whom), what is next.',
    'Under 120 words. Plain words, no jargon, no headings beyond the three parts. Name agents and customers as the conversation does.',
    '',
    `If nothing happened in ${name} since the last summary, reply with exactly ${NOTHING_REPLY} and nothing else: nothing is posted on a quiet day.`,
  ].join('\n');
}

/** Is this a routine's "nothing to post" answer? Exactly the word, give or take case and space. */
export function isNothingReply(body: string | null | undefined): boolean {
  return (body ?? '').trim().toUpperCase() === NOTHING_REPLY;
}
