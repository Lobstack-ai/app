/**
 * Whether a yes to an approval can be taken back (UX 16).
 *
 * Decided by the daemon, where the request is made, from what the tool says
 * about itself -- not by the window from the tool's name. The card's "This
 * can't be undone." is a promise about the act, so it is read from the same
 * facts the approval gate reads: the kind of request, the runtime's own
 * read-only determination, and the tool's declaration when it makes one.
 */
import type { ApprovalKind } from './domain.js';

/*
 * Verbs whose effect leaves the app or removes something: a message once
 * sent, money once paid, a record once deleted. Matched as whole words of a
 * tool's name (send_email, chat.postMessage, delete-file), never inside another
 * word. Used only for a connector tool that does not say for itself.
 */
export const FINAL_VERBS: ReadonlySet<string> = new Set([
  'send', 'post', 'publish', 'reply', 'delete', 'remove', 'drop', 'destroy', 'purge',
  'pay', 'charge', 'refund', 'transfer', 'merge', 'deploy', 'cancel', 'archive', 'revoke',
]);

/** The words of a tool name: `chat.postMessage` -> chat, post, message. */
export function toolWords(tool: string): string[] {
  return tool
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** True when the tool's own name is one of the final verbs. The last resort. */
export function nameSaysFinal(tool: string): boolean {
  return toolWords(tool).some((w) => FINAL_VERBS.has(w));
}

export interface IrreversibleFacts {
  kind: ApprovalKind;
  /** The tool's name for a connector call; the path or command otherwise. */
  target: string;
  /** The runtime's own read-only determination. */
  readOnly: boolean;
  /**
   * The tool's own declaration, when it makes one: a harness tool always does
   * (absent there means it can be undone), a connector tool only when its
   * server annotates it destructive. Undefined when nothing was said.
   */
  irreversible?: boolean;
  /** A connector that publishes in public (a post, a tweet). */
  publishes?: boolean;
}

/**
 * Whether approving this request does something that cannot be taken back.
 *
 * A payment always. A read never. Then the tool's own word. A file
 * change (the diff can be reverted), a command, a URL, a sign-in or a memory
 * is never marked: those are not acts the card can vouch for either way. A
 * publishing connector's writes go out in public. Last, for a connector tool
 * that said nothing, its name (a money connector's payouts and refunds are
 * caught there; creating a draft invoice is not final).
 */
export function irreversibleFor(f: IrreversibleFacts): boolean {
  if (f.kind === 'payment') return true;
  if (f.readOnly) return false;
  if (typeof f.irreversible === 'boolean') return f.irreversible;
  if (f.kind !== 'mcp' && f.kind !== 'custom_tool') return false;
  if (f.publishes) return true;
  // The tool's own name, not its server's: `slack.chat.postMessage` -> postMessage.
  const tool = f.target.split(/__|[/.]/).pop() ?? f.target;
  return nameSaysFinal(tool);
}
