/**
 * The lines every approval card has, in one layout (UX 16): who is asking,
 * what they want, why, and -- only when it is true -- that it can't be undone.
 * A tool call, a code change and a delegated plan all read the same way.
 */
import { nameSaysFinal, toolWords, type Approval } from '@harness/core';
import { splitToolId } from './toolNames.js';

/** The first line of what was asked, for the card's "why". Null when there is nothing to say. */
export function whyLine(prompt: string | null | undefined): string | null {
  const first = (prompt ?? '').split('\n').map((l) => l.trim()).find(Boolean);
  return first ? `Part of “${first}”` : null;
}

/** The words of a tool name: `chat.postMessage` -> chat, post, message. Kept here for callers. */
export { toolWords };

/**
 * "This can't be undone", or not. The daemon decides it when the request is
 * made, from what the tool says about itself (`approval.irreversible`, core
 * irreversible.ts), and that answer is final here. Only a daemon from before
 * the flag sends nothing; for its cards the old reading stands: a payment, or
 * a tool call that is not read-only and whose name is one of the final verbs.
 */
export function cantUndo(approval: Pick<Approval, 'kind' | 'target'> & { irreversible?: boolean | null }, readOnly = false): boolean {
  if (typeof approval.irreversible === 'boolean') return approval.irreversible;
  if (approval.kind === 'payment') return true;
  if (readOnly) return false;
  if (approval.kind !== 'mcp' && approval.kind !== 'custom_tool') return false;
  const tool = splitToolId(approval.target)?.tool ?? approval.target;
  return nameSaysFinal(tool);
}

export const CANT_UNDO = 'This can’t be undone.';
