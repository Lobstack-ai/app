/**
 * Memory at the two moments it reaches a model.
 *
 * WHEN A SESSION OPENS, the system prompt gets what it always got -- the bot's
 * notes and the workspace's knowledge, fitted to the workspace's budget by
 * `fitMemory` -- plus what is known about the person (user scope, from their
 * own file). The ids of every item that made it in are kept, so a turn never
 * pays twice for the same line.
 *
 * ON EVERY TURN, the message is searched against all four scopes and the best
 * few items that are NOT already in the system prompt ride along with it. That
 * is what makes memory that outgrew its budget still reachable: an old note
 * cut from the prompt comes back on the day somebody asks about it. Per turn
 * rather than in the system prompt, so the prompt -- the part the provider
 * caches -- stays identical between turns.
 */

import {
  fitMemory,
  fitRecall,
  memoryLines,
  rankRecall,
  recallBlock,
  userMemorySection,
  type Bot,
  type MemoryItem,
  type MemoryScope,
  type RecallHit,
  type Workspace,
} from '@harness/core';
import type { MemoryRepo, Store } from '@harness/store';

/** The scope id of the person's own memory. There is one person per install. */
export const USER_SCOPE_ID = 'me';

export interface SystemMemory {
  /** The rendered "About the person" section, or ''. */
  userSection: string;
  /** Every item whose line is in the system prompt. */
  inPrompt: Set<string>;
}

export function systemMemory(
  store: Store,
  userMemory: MemoryRepo | null | undefined,
  bot: Pick<Bot, 'id' | 'profileMd'>,
  workspace: Pick<Workspace, 'id' | 'knowledgeMd' | 'memoryBudgetChars'>,
  opts: { record?: boolean } = {},
): SystemMemory {
  const record = opts.record ?? true;
  const fitted = fitMemory(bot.profileMd, workspace.knowledgeMd, workspace.memoryBudgetChars);
  const keptBot = new Set(memoryLines(fitted.profileMd));
  const keptWs = new Set(memoryLines(fitted.knowledgeMd));
  const inPrompt = new Set<string>();
  for (const it of store.memory.list({ scope: 'bot', scopeId: bot.id })) if (keptBot.has(it.text)) inPrompt.add(it.id);
  for (const it of store.memory.list({ scope: 'workspace', scopeId: workspace.id })) if (keptWs.has(it.text)) inPrompt.add(it.id);
  if (record) store.memory.recordUse([...inPrompt], { kind: 'bot', id: bot.id }, null, { quiet: true });

  let userSection = '';
  if (userMemory) {
    const section = userMemorySection(userMemory.list({ scope: 'user', scopeId: USER_SCOPE_ID }));
    userSection = section.text;
    for (const id of section.keptIds) inPrompt.add(id);
    if (record) userMemory.recordUse(section.keptIds, { kind: 'bot', id: bot.id }, null, { quiet: true });
  }
  return { userSection, inPrompt };
}

export interface TurnRecall {
  block: string;
  items: MemoryItem[];
}

/**
 * Notes for one turn: search, drop what the prompt already has, rank, fit.
 * Never throws -- a turn without recalled notes is a turn, a failed one is not.
 */
export function recallForTurn(
  store: Store,
  userMemory: MemoryRepo | null | undefined,
  input: {
    query: string;
    threadId: string;
    botId: string;
    workspaceId: string;
    exclude: ReadonlySet<string>;
    runId: string;
    /** The run's "Bill to" client tag: what was learned for this client comes along. */
    clientTag?: string | null;
    /** The bot's bound repo: what was learned about this repository comes along. */
    repoId?: string | null;
    /** False for a replay: recall as normal, record no use. Default true. */
    record?: boolean;
    /** False for a note this turn's AI may not read (careful.ts). */
    may?: (item: MemoryItem) => boolean;
  },
): TurnRecall {
  try {
    const scopes: Array<{ scope: MemoryScope; scopeId: string }> = [
      { scope: 'thread', scopeId: input.threadId },
      { scope: 'bot', scopeId: input.botId },
      { scope: 'workspace', scopeId: input.workspaceId },
    ];
    if (input.clientTag) scopes.push({ scope: 'client', scopeId: input.clientTag });
    if (input.repoId) scopes.push({ scope: 'repo', scopeId: input.repoId });
    const hits: RecallHit[] = store.memory.search(input.query, { scopes, limit: 24 });
    if (userMemory) hits.push(...userMemory.search(input.query, { scopes: [{ scope: 'user', scopeId: USER_SCOPE_ID }], limit: 12 }));
    const fresh = hits.filter((h) => !input.exclude.has(h.item.id) && (input.may?.(h.item) ?? true));
    const items = fitRecall(rankRecall(fresh));
    if (items.length === 0) return { block: '', items: [] };

    const actor = { kind: 'bot' as const, id: input.botId };
    const mine = items.filter((i) => i.scope !== 'user').map((i) => i.id);
    const theirs = items.filter((i) => i.scope === 'user').map((i) => i.id);
    if (input.record !== false) {
      store.memory.recordUse(mine, actor, input.runId);
      userMemory?.recordUse(theirs, actor, input.runId);
    }
    return { block: recallBlock(items), items };
  } catch {
    return { block: '', items: [] };
  }
}
