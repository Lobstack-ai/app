import { pickByRules, type Bot } from '@harness/core';
import type { Actions } from '../state/app.js';
import { dmChannelFor } from '../state/store.js';
import { heldBack } from './pause.js';

/** The agent for a job, by what each says it does; the first one when none stands out. */
export function agentFor(text: string, bots: readonly Bot[]): Bot | undefined {
  const picked = pickByRules(text, bots.map((b) => ({ id: b.id, name: b.name, role: b.role, systemPrompt: b.systemPrompt, apps: [] })));
  return bots.find((b) => b.id === picked?.botId) ?? bots[0];
}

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
