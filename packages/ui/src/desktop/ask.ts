import { pickByRules, type Bot } from '@harness/core';
import type { Actions } from '../state/app.js';
import { dmChannelFor } from '../state/store.js';
import { heldBack } from './pause.js';

/** The agent for a job, by what each says it does; the first one when none stands out. */
export function agentFor(text: string, bots: readonly Bot[]): Bot | undefined {
  const picked = pickByRules(text, bots.map((b) => ({ id: b.id, name: b.name, role: b.role, systemPrompt: b.systemPrompt, apps: [] })));
  const rules = bots.find((b) => b.id === picked?.botId);
  if (rules) return rules;
  /* Nobody stands out by the words alone: whoever does that kind of work, by its job first and then by what it was told. */
  const kind = KINDS.find(([said]) => said.test(text))?.[1];
  return (kind && (bots.find((b) => kind.test(`${b.name} ${b.role}`)) ?? bots.find((b) => kind.test(b.systemPrompt)))) || bots[0];
}
const KINDS: ReadonlyArray<readonly [said: RegExp, does: RegExp]> = [
  [/\b(pay|paid|invoices?|receipts?|expenses?|budget|bills?|owe|due|spen[dt])\b|\$/i, /\b(ledger|book-?keep\w*|account(s|ing|ant)?|financ\w*|invoic\w*|bills?|payments?|money)\b/i],
  [/\b(code|bug|github|deploy|tests?|repo|pull request)\b/i, /\b(code|coder|coding|repo\w*|engineer\w*|developer|pull requests?)\b/i],
  [/\b(inbox|emails?|reply|mail)\b/i, /\b(inbox|emails?|mail)\b/i],
  [/\b(research|compare|find|look up|quotes?)\b/i, /\b(research\w*|compar\w*|look(s|ing)? (up|into))\b/i],
];

/** Give an agent a job, in a conversation of its own. False when it did not open, so the words can stay where they were typed. */
export async function handTo(actions: Actions, botId: string, words: string): Promise<boolean> {
  if (heldBack(actions)) return false;
  const channel = dmChannelFor(actions.store.getSnapshot(), botId);
  if (!channel) return false;
  await actions.startThread(channel.id, botId);
  if (actions.store.getSnapshot().thread?.botId !== botId) return false;
  await actions.send(words);
  return true;
}
