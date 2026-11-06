/**
 * A run that has read something from outside asks first before it sends,
 * posts, deletes or pays.
 *
 * THE RULE. Once a run has read untrusted content in this turn -- a web page,
 * a file, an email, a connector's reply, a command's output, another agent's
 * message, an event from outside, a note saved from one of those -- every
 * irreversible or outbound action it attempts asks the person, even where a
 * remembered "always allow", an Allow rule, an earned permission or "Never
 * ask" would have let it through. With nobody watching it is held the same
 * way: it waits in Approvals for the person, with the same notification, and
 * the run waits on it. The approval card says why in one line, and never
 * offers "Always allow".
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
export type TaintSource = 'web' | 'file' | 'email' | 'connector' | 'command' | 'teammate' | 'conversation' | 'table' | 'event' | 'note';

/** The one plain line an approval card shows for each. */
export const TAINT_REASONS: Record<TaintSource, string> = {
  web: 'This came after reading a web page.',
  file: 'This came after reading a file.',
  email: 'This came after reading an email or message.',
  connector: 'This came after reading a reply from a connected app.',
  command: 'This came after reading a command’s output.',
  teammate: 'This came after a message from another agent.',
  conversation: 'This came after reading another conversation.',
  table: 'This came after reading a table.',
  event: 'This came from an event sent from outside the app.',
  note: 'This came after reading a note saved from outside content.',
};

/** Copilot's own built-in tools (runtime copilot.ts). */
const BUILTIN = 'builtin';

const LOCAL_SOURCE: Record<string, TaintSource> = {
  shell: 'command',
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
  paid_fetch: 'web',
  find_paid_services: 'web',
};

const COPILOT_SOURCE: Record<string, TaintSource> = {
  web_fetch: 'web',
  web_search: 'web',
  bash: 'command',
  read_bash: 'command',
  powershell: 'command',
  read_powershell: 'command',
  /* Typing into a running command answers with what it printed next. */
  write_bash: 'command',
  write_powershell: 'command',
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
