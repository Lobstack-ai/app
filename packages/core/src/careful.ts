/**
 * Apps whose company says which AI may read what is in them.
 *
 * Google (Gmail, Calendar, Drive) and Intuit (QuickBooks) both forbid passing
 * a person's data to an AI that may train on it. A personal ChatGPT, Claude or
 * Grok plan may, depending on a setting nobody here can see. So what comes out
 * of these apps goes to three kinds of AI and no other:
 *
 *   - Lobstack's own models, which reach each company through its business API
 *   - a model running on this computer
 *   - the person's own OpenAI or Anthropic API key
 *
 * The daemon enforces it (server careful.ts). This file is the list and the
 * words, so the screens and the daemon can't say different things.
 */

export const CAREFUL_APPS = {
  gmail: 'Gmail',
  'google-calendar': 'Google Calendar',
  'google-drive': 'Google Drive',
  quickbooks: 'QuickBooks',
} as const;

export type CarefulApp = keyof typeof CAREFUL_APPS;

/** By an app's kind, which is also the name its server has in a session. */
export const isCarefulApp = (kind: string): kind is CarefulApp => Object.hasOwn(CAREFUL_APPS, kind);

/** "Gmail", "Gmail and Google Drive". */
export function carefulNames(kinds: Iterable<string>): string {
  const names = [...new Set(kinds)].filter(isCarefulApp).map((k) => CAREFUL_APPS[k]);
  return names.length < 2 ? (names[0] ?? 'an app like Gmail') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Who may read them, in the middle of a sentence. */
export const CAREFUL_READERS = 'Lobstack’s models, a model on this computer, or your own OpenAI or Anthropic key';

/** On the app's own page, where a person gives it to an agent. */
export const CAREFUL_NOTE = `Only ${CAREFUL_READERS} can read this app. An agent that has it never runs on a personal plan, such as ChatGPT or Claude.`;
