/**
 * The lines every approval card has, in one layout (UX 16): who is asking,
 * what they want, why, and -- only when it is true -- that it can't be undone.
 * A tool call, a code change and a delegated plan all read the same way.
 */
import type { Approval } from '@harness/core';
import { splitToolId } from './toolNames.js';

/** The first line of what was asked, for the card's "why". Null when there is nothing to say. */
export function whyLine(prompt: string | null | undefined): string | null {
  const first = (prompt ?? '').split('\n').map((l) => l.trim()).find(Boolean);
  return first ? `Part of “${first}”` : null;
}

/*
 * Verbs whose effect leaves the app or removes something, so a yes cannot be
 * taken back: a message once sent, money once paid, a record once deleted.
 * Matched as whole words of the tool's name (send_email, chat.postMessage,
 * delete-file), never inside another word.
 */
const FINAL = new Set(['send', 'post', 'publish', 'reply', 'delete', 'remove', 'drop', 'destroy', 'purge', 'pay', 'charge', 'refund', 'transfer', 'merge', 'deploy', 'cancel', 'archive', 'revoke']);

/** The words of a tool name: `chat.postMessage` -> chat, post, message. */
export function toolWords(tool: string): string[] {
  return tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * "This can't be undone", or null. Said only where it is true of the kind of
 * request: a payment, or a tool call that is not read-only and whose name is
 * one of the final verbs. Never on a read, a file change (the diff can be
 * reverted), a document or a sign-in.
 */
export function cantUndo(approval: Pick<Approval, 'kind' | 'target'>, readOnly = false): boolean {
  if (approval.kind === 'payment') return true;
  if (readOnly) return false;
  if (approval.kind !== 'mcp' && approval.kind !== 'custom_tool') return false;
  const tool = splitToolId(approval.target)?.tool ?? approval.target;
  return toolWords(tool).some((w) => FINAL.has(w));
}

export const CANT_UNDO = 'This can’t be undone.';
