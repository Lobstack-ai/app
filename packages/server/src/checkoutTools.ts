/**
 * The agent's three tools for saved cards and bank accounts (credentials.ts):
 *
 *   list_payment_methods    the cards and accounts the person saved: a
 *                           methodId, a nickname, the brand and the last 4.
 *                           Read-only.
 *   request_payment_method  ask the person to save a card or an account, in
 *                           a secure form in the conversation. WAITS.
 *   fill_payment            fill one into the checkout (or payroll, or direct
 *                           deposit) page the agent's browser is on.
 *
 * FILL AT CHECKOUT, ASK EACH TIME (Brandon, 2026-10-27).
 *
 * `fill_payment` is approval kind `payment` with target
 * `checkout:<card|bank>:<id>`, which the gate (orchestrator `policyFor`,
 * core `checkoutPolicy`) answers before anything else can: it ALWAYS asks,
 * on every purchase, whatever the agent is set to; no session rule, Allow
 * rule or earned permission is read; "always allow" is never offered and
 * `decideApproval` refuses it; a paired phone cannot approve it; and a run
 * with nobody watching is refused.
 *
 * The card the person reads is built by `detailFor` from the PAGE, not from
 * the model: the browser reads the page's real host and its total, and the
 * agent's stated amount sits beside it -- both shown when they differ. The
 * handler takes the approved host back out of the detail the person said
 * yes to, and the browser refuses any page that is not exactly that host on
 * https, checked again before each field (browser checkout.ts).
 *
 * The details go from the vault to the live socket and into the page; the
 * model never sees them. And the fill never presses Pay: paying is the
 * agent's next step, a click with its own approval.
 */

import {
  BRAND_LABELS,
  checkoutDetailText,
  checkoutTarget,
  parseCheckoutDetail,
  platformOf,
  type Id,
  type LocalToolSpec,
  type RunStatus,
} from '@harness/core';
import { randomBytes } from 'node:crypto';
import type { EventBus } from './bus.js';
import type { CredentialVault } from './credentials.js';
import type { LiveBrowserHub } from './liveBrowser.js';
import { redact } from './vault.js';

const GOING: readonly RunStatus[] = ['queued', 'running', 'awaiting_approval'];
const MAX_REASON = 300;

export const UNATTENDED_PAYMENT =
  'Paying needs a person to say yes every time, and nobody is watching this run. Say what you would buy, where and for how much, then stop.';

interface Ctx {
  credentials: CredentialVault;
  hub: Pick<LiveBrowserHub, 'inspectCheckout' | 'fillPayment'> & Partial<Pick<LiveBrowserHub, 'holdPayment'>>;
  /** One per daemon: the orchestrator lets go of a card's hold on the paths that never reach the handler. */
  holds?: CheckoutHolds;
  /** A card or account was filled on this host: the next submit on the page must ask (orchestrator). */
  onFilled?: (host: string) => void;
  bus: Pick<EventBus, 'onAny'>;
  botId: Id;
  threadId: Id;
  run: () => { runId: Id; startedBy: string | null; unattended: boolean };
}

/**
 * The holds on agents' browsers while checkout cards wait, one per card.
 *
 * A hold is taken when a card is built (`detailFor`) and let go exactly once,
 * by whichever way that card ends: its fill ran (the handler), nobody will
 * be asked (`detailFor` refused, the gate refused, a dry run), the person
 * said no, or the run ended. Each is its own hold in the browser, so a
 * second card that is refused never frees the first's page.
 *
 * Cards are matched to holds by agent and arguments -- the one thing every
 * one of those paths has -- first in, first out.
 */
export class CheckoutHolds {
  private entries: Array<{ botId: Id; runId: Id; key: string; hold: string }> = [];

  constructor(private readonly hub: Partial<Pick<LiveBrowserHub, 'holdPayment'>>) {}

  private static key(args: unknown): string {
    try {
      return JSON.stringify(args ?? null);
    } catch {
      return '';
    }
  }

  async take(botId: Id, runId: Id, args: unknown): Promise<void> {
    const hold = randomBytes(6).toString('hex');
    this.entries.push({ botId, runId, key: CheckoutHolds.key(args), hold });
    await this.hub.holdPayment?.(botId, true, hold);
  }

  /** Let go of one hold for this agent and these arguments (the oldest). */
  release(botId: Id, args: unknown): void {
    const key = CheckoutHolds.key(args);
    const at = this.entries.findIndex((e) => e.botId === botId && e.key === key);
    if (at < 0) return;
    const [e] = this.entries.splice(at, 1);
    void this.hub.holdPayment?.(botId, false, e!.hold);
  }

  /** The run ended: every hold it still has goes. */
  releaseRun(runId: Id): void {
    for (const e of this.entries.filter((x) => x.runId === runId)) {
      this.entries = this.entries.filter((x) => x !== e);
      void this.hub.holdPayment?.(e.botId, false, e.hold);
    }
  }

  get size(): number {
    return this.entries.length;
  }
}

/** A card was refused before anybody saw it: the reason goes back to the model. */
class CheckoutRefusal extends Error {}

const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const methodIdOf = (args: unknown): string => str((args as { methodId?: unknown } | null)?.methodId, 64);
const kindOfId = (id: string): 'card' | 'bank' | null => (id.startsWith('crd_') ? 'card' : id.startsWith('bnk_') ? 'bank' : null);

export function buildCheckoutTools(ctx: Ctx): LocalToolSpec[] {
  const holds = ctx.holds ?? new CheckoutHolds(ctx.hub);
  const describe = (id: string): { kind: 'card' | 'bank'; label: string; method: string } | null => {
    const run = ctx.run();
    const kind = kindOfId(id);
    if (kind === 'card') {
      const c = ctx.credentials.usableCard(id, run);
      return c ? { kind, label: c.nickname, method: `${BRAND_LABELS[c.brand]} ending ${c.last4}` } : null;
    }
    if (kind === 'bank') {
      const b = ctx.credentials.usableBank(id, run);
      return b ? { kind, label: b.nickname, method: `Bank account ending ${b.last4}` } : null;
    }
    return null;
  };

  const listMethods: LocalToolSpec = {
    name: 'list_payment_methods',
    description:
      'The payment cards and bank accounts the person saved: each one\'s methodId, nickname and last 4 digits. You never ' +
      'see a full number. To pay at a checkout, open the checkout page, then call fill_payment with the methodId; to fill ' +
      'payroll or direct deposit details, the same. If none is saved, call request_payment_method.',
    readOnly: true,
    parameters: { type: 'object', properties: {} },
    handler: async () => {
      const run = ctx.run();
      const now = new Date();
      const cards = ctx.credentials.cardsForRun(run).map((c) => ({
        methodId: c.id,
        kind: 'card',
        nickname: c.nickname,
        brand: BRAND_LABELS[c.brand],
        last4: c.last4,
        expires: `${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`,
        expired: new Date(Date.UTC(c.expYear, c.expMonth, 1)).getTime() <= now.getTime(),
      }));
      const banks = ctx.credentials.banksForRun(run).map((b) => ({ methodId: b.id, kind: 'bank', nickname: b.nickname, last4: b.last4 }));
      const all = [...cards, ...banks];
      return {
        ok: true,
        methods: all,
        result: all.length
          ? `${cards.length} card${cards.length === 1 ? '' : 's'} and ${banks.length} bank account${banks.length === 1 ? '' : 's'}.`
          : 'No cards or bank accounts are saved. Call request_payment_method when a job needs one.',
      };
    },
  };

  const requestMethod: LocalToolSpec = {
    name: 'request_payment_method',
    description:
      'Ask the person to save a payment card or a bank account, in a secure form in this conversation. Before calling, ' +
      'write ONE short line saying what it is for. The person types it into the form; it is stored encrypted on their ' +
      'computer and you NEVER see the number -- you get back a methodId, a nickname and the last 4. This call WAITS until ' +
      'they save it, skip it, or nobody comes. Never ask for card or bank details in the chat instead.',
    readOnly: true,
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['card', 'bank'], description: '"card" for a payment card, "bank" for a bank account (payroll, direct deposit).' },
        reason: { type: 'string', description: 'One sentence the person reads: why you need it. E.g. "To pay for the conference ticket you asked for."' },
      },
      required: ['kind', 'reason'],
    },
    intentionFor: (args) => ((args as { kind?: unknown } | null)?.kind === 'bank' ? 'Ask for a bank account' : 'Ask for a card'),
    handler: async (args) => {
      const a = (args as { kind?: unknown; reason?: unknown } | null) ?? {};
      const kind = a.kind === 'bank' ? 'bank' : a.kind === 'card' ? 'card' : null;
      if (!kind) return { ok: false, error: 'Say kind "card" or "bank".' };
      const reason = redact(str(a.reason, MAX_REASON));
      if (!reason) return { ok: false, error: 'Say in one sentence why you need it.' };
      const run = ctx.run();
      if (run.unattended) return { ok: false, error: UNATTENDED_PAYMENT };
      if (ctx.credentials.alreadyAsked(run.runId, kind, null)) {
        return { ok: false, error: `You already asked for a ${kind === 'bank' ? 'bank account' : 'card'} in this run. Carry on without it, or say in one line what you cannot do without it.` };
      }
      const stop = ctx.bus.onAny((event, data) => {
        if (event !== 'run.updated') return;
        const r = (data as { run?: { id?: Id; status?: RunStatus } }).run;
        if (r?.id === run.runId && r.status && !GOING.includes(r.status)) ctx.credentials.cancel(run.runId);
      });
      try {
        const answer = await ctx.credentials.ask({ kind, botId: ctx.botId, runId: run.runId, threadId: ctx.threadId, name: null, reason, whereFrom: null, startedBy: run.startedBy });
        if (answer.outcome === 'saved' && answer.kind === 'card') {
          const c = answer.card;
          return {
            ok: true,
            outcome: 'saved',
            kind: 'card',
            methodId: c.id,
            nickname: c.nickname,
            brand: BRAND_LABELS[c.brand],
            last4: c.last4,
            result: `The person saved ${c.nickname} (${BRAND_LABELS[c.brand]} ending ${c.last4}). Say so in one short line, then on the checkout page call fill_payment with methodId "${c.id}". You will not see the number.`,
          };
        }
        if (answer.outcome === 'saved' && answer.kind === 'bank') {
          const b = answer.bank;
          return {
            ok: true,
            outcome: 'saved',
            kind: 'bank',
            methodId: b.id,
            nickname: b.nickname,
            last4: b.last4,
            result: `The person saved ${b.nickname} (account ending ${b.last4}). Say so in one short line, then on the form call fill_payment with methodId "${b.id}". You will not see the number.`,
          };
        }
        switch (answer.outcome) {
          case 'skipped':
            return { ok: false, outcome: 'skipped', kind, result: 'The person chose not to save it. Do not pay; say in one line what is left for them to do.' };
          case 'expired':
            return { ok: false, outcome: 'expired', kind, result: 'Nobody filled in the form in time. Use ask_human to say what you need and why, then end your turn.' };
          default:
            return { ok: false, outcome: 'cancelled', kind, result: 'The run was stopped before anything was saved.' };
        }
      } finally {
        stop();
      }
    },
  };

  const fillPayment: LocalToolSpec = {
    name: 'fill_payment',
    description:
      'Fill a saved card or bank account into the checkout (or payroll, or direct deposit) form on the page your browser is ' +
      'on now. The person is asked EVERY time, on a card that shows the page\'s real site, the amount you state and the ' +
      'amount on the page. The app fills the details itself; you never see them. It does NOT press Pay or Submit: after it ' +
      'fills, check the page with browser_current and press the pay button as its own step. Only on an https page; if the ' +
      'page changes site before it fills, it refuses. Open the checkout page first.',
    readOnly: false,
    kind: 'payment',
    parameters: {
      type: 'object',
      properties: {
        methodId: { type: 'string', description: 'From list_payment_methods or request_payment_method.' },
        amount: { type: 'string', description: 'The total you are paying, with its currency, as the page shows it: "$48.00". Required for a card.' },
        why: { type: 'string', description: 'One short line: what this pays for.' },
      },
      required: ['methodId'],
    },
    targetFor: (args) => {
      const id = methodIdOf(args);
      return checkoutTarget(kindOfId(id) ?? 'card', id);
    },
    intentionFor: (args) => {
      const d = describe(methodIdOf(args));
      const why = str((args as { why?: unknown } | null)?.why, 100);
      if (!d) return 'Fill a saved payment method';
      return why ? `${why} — with ${d.method}` : d.kind === 'card' ? `Pay with ${d.label} (${d.method})` : `Fill ${d.label} (${d.method})`;
    },
    /*
     * The card. Throwing means nobody is asked and the model reads the reason
     * (runtime.ts `detailFor`), so every refusal here is a sentence for it.
     */
    detailFor: async (args) => {
      const id = methodIdOf(args);
      const d = describe(id);
      if (!d) throw new CheckoutRefusal('No saved card or bank account with that methodId is yours to use. Call list_payment_methods.');
      const amount = str((args as { amount?: unknown } | null)?.amount, 40);
      if (d.kind === 'card' && !amount) throw new CheckoutRefusal('Say the amount you are paying, with its currency, as the page shows it ("$48.00").');
      /*
       * Held FIRST, then read: from the moment the page is read for the card
       * until the fill is done or refused, nothing the agent does can move or
       * change it. Let go here if no card will be shown.
       */
      await holds.take(ctx.botId, ctx.run().runId, args);
      const release = (why: string): never => {
        holds.release(ctx.botId, args);
        throw new CheckoutRefusal(why);
      };
      const page = await ctx.hub.inspectCheckout(ctx.botId);
      if (!page) return release('Your browser is not open. Open the checkout page with browser_navigate, then call fill_payment again.');
      if (!page.ok) return release(page.reason ?? 'Nothing can be filled on this page.');
      return checkoutDetailText({
        merchant: page.host,
        page: page.page,
        platform: platformOf(page.host),
        statedAmount: amount || 'not stated',
        pageAmount: page.amount,
        method: d.method,
        needsCvc: d.kind === 'card' && page.needsCvc,
      });
    },
    /* Every way out of a fill lets the page go: the hold was taken when the card was built. */
    handler: async (args, shown) => {
      try {
        return await fill(args, shown);
      } finally {
        holds.release(ctx.botId, args);
      }
    },
  };

  async function fill(args: unknown, shown?: { detail: string }): Promise<unknown> {
    const id = methodIdOf(args);
    const kind = kindOfId(id);
    const run = ctx.run();
    /* The gate decided already; these are the locks behind it, for an engine that did not ask. */
    if (run.unattended) return { ok: false, error: UNATTENDED_PAYMENT };
    const approved = parseCheckoutDetail(shown?.detail);
    if (!approved) return { ok: false, error: 'A card or bank account is only filled after the person approves it on its card. Nothing was filled.' };
    const d = describe(id);
    if (!kind || !d) return { ok: false, error: 'No saved card or bank account with that methodId is yours to use. Call list_payment_methods.' };
    if (approved.method !== d.method) return { ok: false, error: 'The payment method changed after it was approved. Nothing was filled.' };

    const target = checkoutTarget(kind, id);
    let values: string[] = [];
    let answer: { ok: boolean; text: string; host: string | null } | null;
    if (kind === 'card') {
      /* Taken whatever happens next: a security code is for this one fill. Before the vault is asked, so a read that fails cannot leave it held. */
      const cvc = ctx.credentials.takeCvc(ctx.botId, target);
      const card = await ctx.credentials.cardSecret(id);
      if (!card) return { ok: false, error: 'This card cannot be read any more. Ask the person to add it again in Settings › Passwords & keys.' };
      values = [card.number, card.cardholder, card.postcode, cvc ?? ''];
      answer = await ctx.hub.fillPayment(ctx.botId, { host: approved.merchant, page: approved.page, amount: approved.pageAmount, card: { ...card, cvc } });
    } else {
      const bank = await ctx.credentials.bankSecret(id);
      if (!bank) return { ok: false, error: 'This bank account cannot be read any more. Ask the person to add it again in Settings › Passwords & keys.' };
      values = [bank.holder, bank.routing, bank.account, bank.iban, bank.swift];
      answer = await ctx.hub.fillPayment(ctx.botId, { host: approved.merchant, page: approved.page, amount: approved.pageAmount, bank });
    }
    if (!answer) return { ok: false, error: 'Your browser is not open. Open the checkout page with browser_navigate, then call fill_payment again.' };
    if (answer.ok) {
      ctx.credentials.touchMethod(kind, id);
      ctx.onFilled?.(approved.merchant);
    }
    /* Masked by the browser; redacted again here, in case. */
    let out = redact(answer.text);
    for (const v of values) if (v && v.length >= 3) out = out.split(v).join('[redacted]');
    return answer.ok ? { ok: true, filledOn: answer.host, result: out } : { ok: false, error: out };
  }

  return [listMethods, requestMethod, fillPayment];
}
