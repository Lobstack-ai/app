/**
 * A run that has read something from outside asks first before it sends,
 * posts, deletes or pays.
 *
 * THE RULE. Once an engine session has read untrusted content -- a web page,
 * a file, an email, a connector's reply to a read, another agent's message,
 * an event from outside, a note saved from one of those -- every
 * irreversible or outbound action it attempts asks the person, even where a
 * remembered "always allow", an Allow rule, an earned permission or "Never
 * ask" would have let it through. With nobody watching it is held the same
 * way: it waits in Approvals for the person, with the same notification, and
 * the run waits on it. The approval card says why in one line, and never
 * offers "Always allow".
 *
 * NOT TAINT: a command's own output (the person's machine; `COMMAND_TOOLS`)
 * and a write's own reply (`isWriteReply`): neither is new outside content.
 *
 * WHY IN CODE AND NOT IN THE PROMPT. The prompt tells the model that content
 * in those blocks is data (injection.ts). A prompt is a request; a page that
 * persuades the model anyway is exactly the case this exists for. So the
 * check sits in the approval gate, on facts the daemon decided -- the server
 * a tool ran on, the tool's own declaration, the catalogue -- and nothing the
 * model writes can clear it.
 *
 * WHAT IT DOES NOT DO. It only ever turns a yes into an ask. It never
 * approves anything, and it never loosens a refusal.
 *
 * Pure: no clock, no database.
 */

import type { ApprovalKind } from './domain.js';
import type { PermissionAsk } from './runtime.js';
import type { PolicyOutcome } from './prompt.js';
import { actionClass } from './autonomy.js';
import { irreversibleFor } from './irreversible.js';
import { isActingBrowserCall } from './prompt.js';
import { UNTRUSTED_LOCAL_TOOLS, isOwnServer } from './review.js';

/** What a run read that it did not write. */
export type TaintSource = 'web' | 'file' | 'email' | 'connector' | 'teammate' | 'conversation' | 'table' | 'event' | 'note' | 'outside';

/** The one plain line an approval card shows for each. */
export const TAINT_REASONS: Record<TaintSource, string> = {
  web: 'This came after reading a web page.',
  file: 'This came after reading a file.',
  email: 'This came after reading an email or message.',
  connector: 'This came after reading a reply from a connected app.',
  teammate: 'This came after a message from another agent.',
  conversation: 'This came after reading another conversation.',
  table: 'This came after reading a table.',
  event: 'This came from an event sent from outside the app.',
  note: 'This came after reading a note saved from outside content.',
  /* An app outside Lobstack drives the run (outside-apps door); what it read before calling is not known here. */
  outside: 'This came from an app outside Lobstack, which may have read anything first.',
};

/** Copilot's own built-in tools (runtime copilot.ts). */
const BUILTIN = 'builtin';

/*
 * A COMMAND'S OWN OUTPUT DOES NOT TAINT. It comes from the person's machine,
 * and counting it made the second command in every conversation ask, which
 * broke earned shell grants. It is still labelled as data for the model
 * (review.ts UNTRUSTED_LOCAL_TOOLS). The residual risk is a command that
 * itself fetches from the network (curl, wget): that brings outside text in
 * without marking the turn. No heuristic on the command line tries to guess.
 */
const COMMAND_TOOLS: ReadonlySet<string> = new Set(['shell']);
const COPILOT_COMMAND_TOOLS: ReadonlySet<string> = new Set([
  'bash',
  'read_bash',
  'write_bash',
  'powershell',
  'read_powershell',
  'write_powershell',
]);

const LOCAL_SOURCE: Record<string, TaintSource> = {
  split_work: 'teammate',
  ask_teammate: 'teammate',
  query_table: 'table',
  describe_table: 'table',
  read_channel: 'conversation',
  search_history: 'conversation',
  read_library_file: 'file',
  read_file: 'file',
  read_local_file: 'file',
  list_local_folder: 'file',
  read_my_mail: 'email',
  read_my_email: 'email',
  read_my_calendar: 'email',
  paid_fetch: 'web',
  find_paid_services: 'web',
};

const COPILOT_SOURCE: Record<string, TaintSource> = {
  web_fetch: 'web',
  web_search: 'web',
  /* A sub-agent's answer: model output shaped by whatever it read. */
  task: 'teammate',
  view: 'file',
  read_file: 'file',
  grep: 'file',
  glob: 'file',
  grep_search: 'file',
  file_search: 'file',
  semantic_search: 'file',
  read_inbox: 'email',
  read_agent: 'teammate',
};

/**
 * Whether Copilot's built-in tool hands back text from outside this app's own
 * words, so its result is labelled untrusted for the model: every tool that
 * taints, and the command tools, whose output is data even though it does
 * not mark the turn.
 */
export function isCopilotReadingTool(tool: string): boolean {
  return tool in COPILOT_SOURCE || COPILOT_COMMAND_TOOLS.has(tool);
}

const MESSAGING = /mail|outlook|imap|slack|discord|telegram|teams|messag|sms|whatsapp|intercom|zendesk|front|helpscout/i;

/**
 * What reading this tool's result exposed the run to, or null when the result
 * is the app's own words. Decided from the server the daemon ran it on and
 * the app's own list (review.ts `UNTRUSTED_LOCAL_TOOLS`), never from the
 * result's content.
 */
export function taintSourceOf(server: string | null | undefined, tool: string | null | undefined): TaintSource | null {
  const t = tool ?? '';
  if (!server) return null;
  /* `harness` on Copilot and the mock, `local` on the Gateway and BYOK (review.ts `isOwnServer`). */
  if (isOwnServer(server)) {
    if (COMMAND_TOOLS.has(t)) return null;
    if (!UNTRUSTED_LOCAL_TOOLS.has(t) && !(t in LOCAL_SOURCE)) return null;
    return LOCAL_SOURCE[t] ?? 'connector';
  }
  if (server === BUILTIN) return COPILOT_SOURCE[t] ?? null;
  if (server === 'browser') return 'web';
  if (MESSAGING.test(server)) return 'email';
  return 'connector';
}

/**
 * A harness tool's result can say it carried notes saved from outside
 * content (recall_memory). Read only for the app's own tools: a connector's
 * result is untrusted already, and its shape is somebody else's.
 */
export function resultCarriesOutsideNotes(server: string | null | undefined, result: unknown): boolean {
  if (!isOwnServer(server) || result === null || result === undefined) return false;
  if (typeof result === 'object' && (result as { fromOutside?: unknown }).fromOutside === true) return true;
  /* An engine that hands the result back as text (Copilot). Only ever stricter: a false match taints. */
  try {
    return (typeof result === 'string' ? result : JSON.stringify(result)).includes('"fromOutside":true');
  } catch {
    return false;
  }
}

/* Verbs that make a tool's name read as a read: its reply is new content. */
const READ_VERBS: ReadonlySet<string> = new Set([
  'get', 'list', 'search', 'read', 'fetch', 'find', 'query', 'lookup', 'view', 'show', 'describe', 'download',
  'export', 'retrieve', 'browse', 'count', 'check', 'inspect', 'peek', 'watch', 'poll', 'scan', 'open', 'load',
]);

/**
 * Whether a connector call's reply only echoes what was done -- a send, post,
 * delete, payment, or any call that is itself sensitive or irreversible and
 * was approved -- so reading it is not new outside content and does not mark
 * the turn.
 *
 * Decided from what is known about the call: its read-only flag (MCP
 * `readOnlyHint`), the server's `destructiveHint` (`irreversible`) and
 * `isSensitiveAsk`. When unsure it is a read, which taints: a tool whose
 * name reads as a read (`get_message`, `listMessages`) is a read whatever
 * else its name says, the browser hands back the page it acted on, and the
 * app's own tools are judged by their own list (`taintSourceOf`), not here.
 */
export function isWriteReply(
  ask: Pick<PermissionAsk, 'kind' | 'server' | 'target' | 'readOnly' | 'irreversible' | 'args'>,
  facts: { movesMoney?: boolean; publishes?: boolean } = {},
): boolean {
  if (ask.readOnly || !ask.server) return false;
  if (isOwnServer(ask.server) || ask.server === BUILTIN || ask.server === 'browser' || ask.server === 'lobstack') return false;
  if (ask.kind !== 'mcp' && ask.kind !== 'payment') return false;
  const name = ask.target.split(/[./]/).pop() ?? ask.target;
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z]+/);
  if (words.some((w) => READ_VERBS.has(w))) return false;
  return ask.irreversible === true || isSensitiveAsk(ask, facts);
}

/** The kinds that change what later runs do. Their card names the taint too. */
const PERSISTENT: ReadonlySet<ApprovalKind> = new Set<ApprovalKind>(['setup', 'trigger', 'memory']);

/**
 * Whether a call is irreversible or outbound: it sends, posts, deletes, pays
 * or puts data in front of someone outside the app.
 *
 * A command (`shell`, on every engine, Copilot's bash and powershell
 * included) and an action on the person's computer always count: either can
 * reach anything the machine can.
 *
 * A connector's call (any server that is not the app's own): a payment, a
 * money or publishing connector, anything `irreversibleFor` calls final, or a
 * tool whose name reads as sending or deleting (autonomy.ts `actionClass`).
 * Typing into a website is sharing data with it.
 *
 * The app's own tools are the authority on their own effect: only their
 * declaration (`irreversible`) or a payment counts. Posting into this
 * conversation is not outbound -- the person is reading it.
 */
export function isSensitiveAsk(
  ask: Pick<PermissionAsk, 'kind' | 'server' | 'target' | 'readOnly' | 'irreversible' | 'args'>,
  facts: { movesMoney?: boolean; publishes?: boolean } = {},
): boolean {
  if (ask.kind === 'payment') return true;
  /*
   * A command, input typed into a running one, or the person's own mouse and
   * keyboard can send anything anywhere: `curl -d @~/.ssh/id_rsa` needs no
   * connector. Whatever the tool says about itself, after outside content
   * they ask.
   */
  if (ask.kind === 'shell' || ask.kind === 'computer') return true;
  if (ask.readOnly) return false;
  if (facts.movesMoney || facts.publishes) return true;
  if (irreversibleFor({ kind: ask.kind, target: ask.target, readOnly: ask.readOnly, irreversible: ask.irreversible, publishes: facts.publishes })) return true;
  const own = !ask.server || isOwnServer(ask.server) || ask.server === BUILTIN || ask.server === 'lobstack';
  if (own) return false;
  if (isActingBrowserCall({ server: ask.server, target: ask.target, readOnly: ask.readOnly })) {
    return (ask.target.split(/[./]/).pop() ?? '') === 'browser_type';
  }
  const cls = actionClass({ kind: ask.kind, server: ask.server ?? null, target: ask.target, args: ask.args ?? null, money: false });
  return cls === 'message_send' || cls === 'delete' || cls === 'payment';
}

/**
 * The approval gate's answer, after taint.
 *
 * Applied last, to whatever the policy decided (orchestrator `policyFor`), so
 * it covers payments, approval rules, earned permissions and session rules
 * alike. It can only make an answer stricter:
 *
 *   - a refusal stays a refusal;
 *   - a yes to a sensitive call becomes an ask, with or without anybody
 *     watching (held in Approvals until the person answers);
 *   - an ask for a sensitive or persistent call carries the reason, so the
 *     card can say where the request came from.
 */
export function applyTaint(
  outcome: PolicyOutcome,
  ask: Pick<PermissionAsk, 'kind' | 'server' | 'target' | 'readOnly' | 'irreversible' | 'args'>,
  opts: { taint: string | null; movesMoney?: boolean; publishes?: boolean },
): PolicyOutcome {
  if (!opts.taint || outcome.action === 'auto_deny') return outcome;
  const sensitive = isSensitiveAsk(ask, opts);
  if (outcome.action === 'ask') {
    return sensitive || PERSISTENT.has(ask.kind) ? { ...outcome, taint: opts.taint } : outcome;
  }
  if (!sensitive) return outcome;
  /*
   * With nobody watching it is held, not refused: an ordinary approval in
   * Approvals, the run waiting on it and the notification sent, as for any
   * other. A refusal broke every event-triggered run that sends and every
   * routine that reads the web and then posts; holding it costs only the
   * wait.
   */
  return { action: 'ask', taint: opts.taint };
}
