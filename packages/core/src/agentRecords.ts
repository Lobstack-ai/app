import { actionClass, shapeOf, type ActionClass } from './autonomy.js';
import type { Approval, IsoDate } from './domain.js';
import { paymentNetwork, type ChainPayment } from './payments.js';
import { TOOL_FAMILIES } from './toolFamilies.js';

/**
 * "Show agent activity in your Console": what one agent action looks like when
 * it is reported to `POST /api/gateway/v1/records`.
 *
 * FACTS, NEVER CONTENTS. A record says which agent, what kind of action, when,
 * and whether someone said yes. The kind comes from the fixed words below and
 * from the names of connectors and tools that ship with the app. A command, a
 * path, a website, an address, or the name of a connector the person added
 * themselves can never be in one: nothing here copies free text from the
 * approval. The one thing a person typed that goes is the agent's name.
 *
 * Every action passes through an approval row, the ones the settings allowed
 * without asking included, so the approval is all this reads.
 */

export type AgentRecordOutcome = 'allowed' | 'approved' | 'declined' | 'blocked' | 'waiting';

export interface AgentRecord {
  /** The approval's own id, so an answer settles the ask it belongs to and a retry is not counted twice. */
  id: string;
  kind: 'action' | 'payment';
  action: string;
  outcome: AgentRecordOutcome;
  agent: { id: string; name?: string };
  run_id: string;
  at: IsoDate;
  amount?: number;
  currency?: string;
}

/** Settings › Devices › Agent activity. */
export interface AgentRecordsView {
  on: boolean;
  signedIn: boolean;
  /** Kept here until they can be sent. */
  waiting: number;
  lastSentAt: IsoDate | null;
  /** Why the last send did not go: no connection, or Lobstack would not take it. */
  problem: 'offline' | 'refused' | null;
}

/** What the site takes in one call (lobstack.ai lib/gateway/records.ts). */
export const MAX_RECORDS_PER_CALL = 100;

const VERB: Record<ActionClass, string> = {
  shell: 'run',
  file_edit: 'edit',
  connector_write: 'change',
  browser_action: 'use',
  message_send: 'send',
  payment: 'pay',
  delete: 'delete',
  settings: 'settings',
  desktop: 'use',
  other: 'use',
};

const APP_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

/** `thing.verb`, which the Console reads back as "Send gmail". Fixed words only. */
export function recordAction(a: Pick<Approval, 'kind' | 'target' | 'detailJson'>, shippedConnector: (server: string) => boolean): string {
  const shape = shapeOf(a);
  switch (a.kind) {
    case 'read':
    case 'files':
      return 'file.read';
    case 'write':
      return actionClass(shape) === 'delete' ? 'file.delete' : 'file.edit';
    case 'shell':
      return 'command.run';
    case 'url':
      return 'website.open';
    case 'artifact':
      return 'file.post';
    case 'trigger':
      return 'trigger.change';
    case 'memory':
      return 'memory.change';
    case 'computer':
      return 'screen.use';
    case 'setup':
      return 'workspace.change';
    case 'login':
      return 'saved_login.use';
    /* A saved card or bank account put into a form. The agent presses Pay as its own step, so this is not a payment. */
    case 'payment':
      return a.target.startsWith('checkout:') ? 'saved_card.fill' : 'payment.request';
    default:
      break;
  }
  const tool = a.target.split(/[./]/).pop() ?? '';
  if (shape.server === null || shape.server === 'harness') {
    const family = TOOL_FAMILIES.find((f) => f.tools.includes(tool));
    if (family) return `${family.id}.${tool}`;
  }
  /* `money` is dropped so a money connector's call is still told apart: a refund, a delete, a change. */
  const verb = VERB[actionClass({ ...shape, money: false })];
  if (shape.server === 'browser') return `browser.${verb}`;
  if (shape.server && APP_NAME.test(shape.server) && shippedConnector(shape.server)) return `${shape.server}.${verb}`;
  return `${a.kind === 'mcp' ? 'connected_app' : 'tool'}.${verb}`;
}

export function recordOutcome(a: Pick<Approval, 'state' | 'decidedBy'>): AgentRecordOutcome {
  if (a.state === 'pending') return 'waiting';
  if (a.state === 'granted') return a.decidedBy === 'person' ? 'approved' : 'allowed';
  /* No answer means no. */
  if (a.state === 'expired') return 'declined';
  return a.decidedBy === 'person' ? 'declined' : 'blocked';
}

/** A read the settings let through is not something an agent did: only a change is, or a read someone was asked about. */
function onlyRead(a: Approval): boolean {
  if (a.state !== 'granted' || a.decidedBy !== 'policy') return false;
  if (a.kind === 'read' || a.kind === 'files') return true;
  try {
    return (JSON.parse(a.detailJson ?? '{}') as { readOnly?: unknown } | null)?.readOnly === true;
  } catch {
    return false;
  }
}

export function agentRecordOf(
  a: Approval,
  facts: {
    agentName: string | null;
    shippedConnector: (server: string) => boolean;
    /** The wallet payment this approval is for, if it is for one. */
    payment?: Pick<ChainPayment, 'network' | 'amountUsd'> | null;
  },
): AgentRecord | null {
  if (onlyRead(a)) return null;
  const name = cleanAgentName(facts.agentName);
  const base = {
    id: a.id,
    outcome: recordOutcome(a),
    agent: { id: a.botId, ...(name ? { name } : {}) },
    run_id: a.runId,
    at: a.createdAt,
  };
  if (a.kind === 'payment' && facts.payment) {
    const network = paymentNetwork(facts.payment.network);
    /* Test money is never shown as money, nor is a network this build does not know. */
    if (!network || network.testnet) return { ...base, kind: 'action', action: 'test_payment.send' };
    return { ...base, kind: 'payment', action: 'payment.send', amount: facts.payment.amountUsd, currency: 'USDC' };
  }
  return { ...base, kind: 'action', action: recordAction(a, facts.shippedConnector) };
}

/** 1-80 characters with nothing invisible in them, which is what the site takes. */
function cleanAgentName(name: string | null): string | null {
  const clean = (name ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  let out = '';
  for (const ch of clean) {
    if (out.length + ch.length > 80) break;
    out += ch;
  }
  return out.trim() || null;
}
