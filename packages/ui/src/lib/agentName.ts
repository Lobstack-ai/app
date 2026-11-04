import type { Bot, Id } from '@harness/core';

/**
 * A new name for an agent, typed into the conversation header (UX 7: rename
 * by clicking the name, in place of the intro asking for one).
 *
 * The daemon refuses a duplicate with a CONFLICT; checked here first so the
 * field can say so while the person is still in it, rather than a toast after
 * it has closed.
 */
export type NameCheck =
  | { kind: 'ok'; name: string }
  /** Unchanged, or blank: nothing to save, the field just closes. */
  | { kind: 'same' }
  | { kind: 'taken'; name: string }
  | { kind: 'long' };

export const AGENT_NAME_MAX = 60;

export function checkAgentName(
  draft: string,
  botId: Id,
  bots: readonly Pick<Bot, 'id' | 'name'>[],
): NameCheck {
  const name = draft.trim().replace(/\s+/g, ' ');
  const current = bots.find((b) => b.id === botId)?.name ?? '';
  if (!name || name === current) return { kind: 'same' };
  if (name.length > AGENT_NAME_MAX) return { kind: 'long' };
  const lower = name.toLowerCase();
  if (bots.some((b) => b.id !== botId && b.name.trim().toLowerCase() === lower)) return { kind: 'taken', name };
  return { kind: 'ok', name };
}
