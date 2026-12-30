import { APPROVAL_POLICY_LABELS, type ApprovalPolicy } from '@harness/core';

/**
 * The three approval policies, in words.
 *
 * Here rather than in the drawer because two screens now offer the choice --
 * the create screen, where "how much rope you give it" is promised in the
 * opening sentence, and the bot's own profile. Two copies of this list is how
 * the same control ends up described two different ways, which is exactly the
 * drift that made the create screen and the seeded bots look like two products.
 *
 * Order is loosest-last on purpose: the list reads as a slider from careful to
 * trusting, and the option that can spend money unattended is the one you have
 * to travel furthest to reach.
 */
export const APPROVAL_POLICIES: Array<{
  value: ApprovalPolicy;
  label: string;
  blurb: string;
}> = [
  {
    value: 'ask_always',
    label: APPROVAL_POLICY_LABELS.ask_always,
    blurb: 'Every tool call waits, including reads. Slow, and sometimes right.',
  },
  {
    value: 'ask_on_write',
    label: APPROVAL_POLICY_LABELS.ask_on_write,
    blurb: 'Reads run free; writes, shell commands and spending wait for you.',
  },
  {
    value: 'auto',
    label: APPROVAL_POLICY_LABELS.auto,
    blurb: 'Nothing waits. Only for a narrow agent you already trust on a schedule.',
  },
];

/**
 * An agent's approval setting in a few words, for the message box (desktop and
 * phone): what it may do without asking you. The leash, shown where you talk
 * to it, in place of a "Thinking" dial.
 */
export function leashWords(policy: ApprovalPolicy): string {
  if (policy === 'ask_always') return 'Asks before every step';
  if (policy === 'auto') return 'Doesn’t ask first';
  return 'Asks before it changes anything';
}
