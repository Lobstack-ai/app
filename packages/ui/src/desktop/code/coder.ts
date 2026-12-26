import { useCallback, useState } from 'react';
import type { Bot } from '@harness/core';
import { useAppState, type Actions } from '../../state/app.js';
import type { AppState } from '../../state/store.js';
import { CODING_AGENTS, type CodingAgent } from '../ModelPicker.js';
import type { CodeSession } from './session.js';

/**
 * Who works beside you: Claude Code, Codex, Copilot, or Lobstack's own. Each
 * is an ordinary agent in the workspace, made the first time it is asked for
 * something, so its rules, receipts and spending are where every agent's are.
 */

const KEY = 'lobstack.code.agent';
/** What each starts on, until another is picked: what the design starts it on. */
export const STARTS: Record<string, RegExp> = { 'claude-code': /sonnet/i, codex: /gpt/i, copilot: /sonnet/i };
const runtimeOf = (id: string): string | null => (id === 'lobstack' ? null : `acp:${id}`);

/** The agent in the workspace that is this one. For Lobstack's own, one that already works in the project comes first. */
export function coderBot(state: Pick<AppState, 'bots'>, id: string, repoId: string | undefined): Bot | null {
  const all = state.bots.filter((b) => !b.archived && (b.runtime ?? null) === runtimeOf(id));
  if (id !== 'lobstack') return all[0] ?? null;
  return all.find((b) => repoId !== undefined && b.repoId === repoId) ?? all.find((b) => b.name === 'Lobstack') ?? null;
}
export const coderId = (bot: Pick<Bot, 'runtime'>): string => CODING_AGENTS.find((a) => runtimeOf(a.id) === (bot.runtime ?? null))?.id ?? 'lobstack';

export interface Coder {
  agent: CodingAgent;
  /** Null until it has been asked for something. */
  bot: Bot | null;
  /** An agent of the person's own instead, from a conversation that is open. */
  pick: (id: string) => void;
}
export function useCoder(session: CodeSession): Coder {
  const state = useAppState();
  const [kept, setKept] = useState<string | null>(() => {
    try {
      return globalThis.localStorage?.getItem(KEY) ?? null;
    } catch {
      return null;
    }
  });
  const pick = useCallback((id: string) => {
    setKept(id);
    try {
      globalThis.localStorage?.setItem(KEY, id);
    } catch {
      // Kept for as long as the window.
    }
  }, []);
  const agent = CODING_AGENTS.find((a) => a.id === kept) ?? CODING_AGENTS[0]!;
  return { agent, bot: coderBot(state, agent.id, session.place?.repoId), pick };
}

/** The agent, made if it isn't there yet, and working in this project. */
export async function readyCoder(actions: Actions, session: CodeSession, agent: CodingAgent, bot: Bot | null): Promise<Bot> {
  const repoId = session.place!.repoId;
  const ask = actions.transport.request.bind(actions.transport);
  let b = bot;
  if (!b) {
    b = await actions.createBot({ name: agent.name, role: agent.id === 'lobstack' ? 'Writes code with you in Lobstack Code' : `${agent.by}’s coding agent`, systemPrompt: '' }, { open: false });
    if (!b) throw new Error(`${agent.name} couldn’t be added. Try again in a moment`);
    const runtime = runtimeOf(agent.id);
    if (runtime) b = await ask('bot.update', { botId: b.id, patch: { runtime } });
  }
  if (b.repoId !== repoId) b = await ask('bot.update', { botId: b.id, patch: { repoId } });
  return b;
}
