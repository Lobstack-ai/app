import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSignedDecision,
  deriveRelayChannel,
  generatePhoneKeys,
  isSignedRelayDecision,
  newPairingShortCode,
  normalizePairingShortCode,
  openCard,
  pairingCode,
  pairingMac,
  pairingShortCodeSecret,
  parsePairingFragment,
  RELAY_PAIRING_TTL_MS,
  sealReason,
  type Approval,
  type Id,
  type PhoneKeys,
  type RelayCard,
  type SignedRelayDecision,
} from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { Dispatcher } from '../dispatch.js';
import { Orchestrator } from '../orchestrator.js';
import { seedIfEmpty } from '../seed.js';
import { memoryVault, type SecretVault } from '../vault.js';
import { RelayClient } from './client.js';
import { PhoneRelay, type RelayWorkspace } from './service.js';

/*
 * APPROVE FROM YOUR PHONE, DRIVEN END TO END IN ONE PROCESS.
 *
 * `FakeRelay` is lobstack.ai's relay as docs/specs/relay-protocol.md §4
 * describes it: pairing slots, sealed cards, withdraws, the decisions
 * long-poll and acks, reached through a fake `fetch`. `FakePhone` is the phone
 * page: it claims with real keys and a real MAC, opens real sealed cards and
 * signs real decisions. Between them sits the daemon's PhoneRelay, unchanged,
 * and behind it a real Orchestrator on the mock engine -- so an approval from
 * the phone goes through the same `decideApproval` a click does.
 */

/* ------------------------------------------------------------------ */
/* lobstack.ai, in memory                                              */
/* ------------------------------------------------------------------ */

interface FakeCard {
  cardId: string;
  approvalId: string;
  phoneId: string;
  sealed: string | null;
  state: 'waiting' | 'answered' | 'decided' | 'withdrawn' | 'expired';
  withdrawReason: string | null;
  expiresAt: string;
}

interface FakeDecision {
  decisionId: string;
  cardId: string;
  approvalId: string;
  phoneId: string;
  signed: unknown;
  delivered: boolean;
  outcome: 'applied' | 'rejected' | null;
  reason: string | null;
}

class FakeRelay {
  requests: string[] = [];
  pairings = new Map<string, { status: string; phoneId: string | null; expiresAt: number; shortCode?: string; computerPublicKey?: string }>();
  /** What GET /api/relay/notifications answers; null plays an older lobstack.ai (404). */
  notificationsAvailable: boolean | null = true;
  /** Plays a lobstack.ai from before the typed code: it ignores the key and answers no code. */
  oldSite = false;
  phones = new Map<string, { label: string; publicKeys: { ecdh: string; sign: string }; mac: string; status: string }>();
  cards = new Map<string, FakeCard>();
  decisions: FakeDecision[] = [];
  buzzes = 0;
  /** Decisions pushed straight into the next poll, as a relay under an attacker's control could. */
  injected: Array<Omit<FakeDecision, 'delivered' | 'outcome' | 'reason'>> = [];
  private n = 0;

  fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, any>) : {};
    const path = url.pathname;
    this.requests.push(`${method} ${path}`);
    const json = (status: number, b: unknown) => new Response(status === 204 ? null : JSON.stringify(b), { status });
    let m: RegExpExecArray | null;

    if (method === 'POST' && path === '/api/relay/pairings') {
      const id = `pr_${String(++this.n).padStart(16, '0')}`;
      const expiresAt = Date.now() + RELAY_PAIRING_TTL_MS;
      const k = typeof body.computerPublicKey === 'string' && !this.oldSite ? body.computerPublicKey : undefined;
      const shortCode = k ? newPairingShortCode() : undefined;
      this.pairings.set(id, { status: 'open', phoneId: null, expiresAt, ...(k ? { shortCode, computerPublicKey: k } : {}) });
      return json(201, { pairingId: id, expiresAt: new Date(expiresAt).toISOString(), ...(shortCode ? { shortCode } : {}) });
    }
    if (path === '/api/relay/notifications' && method === 'GET') {
      if (this.notificationsAvailable === null) return json(404, { error: 'not_found', message: 'no such route' });
      return json(200, { available: this.notificationsAvailable });
    }
    if ((m = /^\/api\/relay\/pairings\/([^/]+)$/.exec(path)) && method === 'GET') {
      const p = this.pairings.get(m[1]!)!;
      const wait = Number(url.searchParams.get('wait') ?? 0) * 1000;
      const until = Date.now() + Math.min(wait, 300);
      while (p.status === 'open' && Date.now() < until) await tick(10);
      const phone = p.phoneId ? this.phones.get(p.phoneId) : undefined;
      return json(200, {
        status: p.status,
        expiresAt: new Date(p.expiresAt).toISOString(),
        ...(phone ? { phone: { phoneId: p.phoneId, label: phone.label, publicKeys: phone.publicKeys, mac: phone.mac } } : {}),
      });
    }
    if ((m = /^\/api\/relay\/pairings\/([^/]+)\/confirm$/.exec(path))) {
      const p = this.pairings.get(m[1]!)!;
      if (p.status !== 'claimed' || p.phoneId !== body.phoneId) return json(409, { error: 'not_claimed', message: 'no' });
      p.status = 'confirmed';
      this.phones.get(body.phoneId)!.status = 'active';
      return json(200, { phoneId: body.phoneId });
    }
    if ((m = /^\/api\/relay\/pairings\/([^/]+)\/cancel$/.exec(path))) {
      const p = this.pairings.get(m[1]!)!;
      p.status = 'cancelled';
      (p as { reason?: string }).reason = body.reason;
      if (p.phoneId && this.phones.get(p.phoneId)?.status === 'pending') this.phones.delete(p.phoneId);
      return json(200, {});
    }
    if (path === '/api/relay/phones' && method === 'GET') {
      return json(200, { phones: [...this.phones].map(([phoneId, p]) => ({ phoneId, label: p.label, status: p.status, push: 'on' })) });
    }
    if ((m = /^\/api\/relay\/phones\/([^/]+)$/.exec(path)) && method === 'DELETE') {
      this.phones.delete(m[1]!);
      for (const [id, c] of this.cards) if (c.phoneId === m[1]) this.cards.delete(id);
      return json(204, null);
    }
    if (path === '/api/relay/cards') {
      if (body.buzz) this.buzzes += 1;
      const out = [];
      for (const copy of body.copies as Array<{ phoneId: string; sealed: string }>) {
        if (this.phones.get(copy.phoneId)?.status !== 'active') return json(404, { error: 'not_found', message: 'no phone' });
        const existing = [...this.cards.values()].find((c) => c.approvalId === body.approvalId && c.phoneId === copy.phoneId);
        const card = existing ?? {
          cardId: `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`,
          approvalId: body.approvalId,
          phoneId: copy.phoneId,
          sealed: copy.sealed,
          state: 'waiting' as const,
          withdrawReason: null,
          expiresAt: body.expiresAt,
        };
        this.cards.set(card.cardId, card);
        out.push({ phoneId: copy.phoneId, cardId: card.cardId });
      }
      return json(201, { cards: out });
    }
    if (path === '/api/relay/cards/withdraw') {
      let n = 0;
      for (const c of this.cards.values()) {
        if (body.approvalIds.includes(c.approvalId) && (c.state === 'waiting' || c.state === 'answered')) {
          c.state = 'withdrawn';
          c.withdrawReason = body.reason;
          c.sealed = null;
          n += 1;
        }
      }
      return json(200, { withdrawn: n });
    }
    if (path === '/api/relay/decisions' && method === 'GET') {
      const until = Date.now() + Math.min(Number(url.searchParams.get('wait') ?? 0) * 1000, 300);
      const due = () => this.injected.length > 0 || this.decisions.some((d) => !d.delivered && !d.outcome);
      while (!due() && Date.now() < until && !init?.signal?.aborted) await tick(10);
      const list = [...this.decisions.filter((d) => !d.delivered && !d.outcome), ...this.injected.splice(0)];
      for (const d of list) (d as FakeDecision).delivered = true;
      return json(200, {
        decisions: list.map((d) => ({ decisionId: d.decisionId, cardId: d.cardId, approvalId: d.approvalId, phoneId: d.phoneId, signed: d.signed })),
        removedPhones: [...this.phones].filter(([, p]) => p.status === 'removed').map(([id]) => id),
        serverTime: new Date().toISOString(),
      });
    }
    if (path === '/api/relay/decisions/ack') {
      for (const a of body.acks as Array<{ decisionId: string; outcome: 'applied' | 'rejected'; reason?: string }>) {
        const d = [...this.decisions].reverse().find((x) => x.decisionId === a.decisionId && !x.outcome);
        this.acks.push(a);
        if (!d) continue;
        d.outcome = a.outcome;
        d.reason = a.reason ?? null;
        const card = this.cards.get(d.cardId)!;
        if (a.outcome === 'applied') {
          card.state = 'decided';
          card.sealed = null;
        } else if (card.state === 'answered') card.state = 'waiting';
      }
      return json(200, {});
    }
    return json(404, { error: 'not_found', message: `${method} ${path}` });
  };

  acks: Array<{ decisionId: string; outcome: string; reason?: string }> = [];

  /* The phone's side of the relay, called directly. */
  lookup(code: string): { pairingId: string; computerPublicKey: string } | null {
    const n = normalizePairingShortCode(code);
    for (const [pairingId, p] of this.pairings) {
      if (p.status === 'open' && p.shortCode && n && normalizePairingShortCode(p.shortCode) === n && p.computerPublicKey) {
        return { pairingId, computerPublicKey: p.computerPublicKey };
      }
    }
    return null;
  }

  claim(pairingId: string, label: string, publicKeys: { ecdh: string; sign: string }, mac: string): string {
    const p = this.pairings.get(pairingId)!;
    if (p.status !== 'open') throw new Error('already claimed');
    const phoneId = `ph_${String(++this.n).padStart(16, '0')}`;
    this.phones.set(phoneId, { label, publicKeys, mac, status: 'pending' });
    p.status = 'claimed';
    p.phoneId = phoneId;
    return phoneId;
  }

  post(cardId: string, signed: SignedRelayDecision): void {
    const card = this.cards.get(cardId)!;
    if (card.state !== 'waiting') throw new Error(`card is ${card.state}`);
    card.state = 'answered';
    this.decisions.push({
      decisionId: signed.decision.decisionId,
      cardId,
      approvalId: card.approvalId,
      phoneId: card.phoneId,
      signed,
      delivered: false,
      outcome: null,
      reason: null,
    });
  }

  cardFor(approvalId: string): FakeCard | undefined {
    return [...this.cards.values()].find((c) => c.approvalId === approvalId);
  }
}

/* ------------------------------------------------------------------ */
/* The phone page, in memory                                           */
/* ------------------------------------------------------------------ */

class FakePhone {
  phoneId = '';
  keys!: PhoneKeys;
  computerKey = '';
  code = '';

  constructor(private readonly relay: FakeRelay) {}

  /** What the phone does with the QR code's link. `badMac` stands in for a relay that swapped the keys. */
  async scan(url: string, opts: { badMac?: boolean; label?: string } = {}): Promise<void> {
    const invite = parsePairingFragment(new URL(url).hash)!;
    this.keys = await generatePhoneKeys();
    const mac = opts.badMac ? await pairingMac(invite.secret, (await generatePhoneKeys()).publicKeys) : await pairingMac(invite.secret, this.keys.publicKeys);
    this.phoneId = this.relay.claim(invite.pairingId, opts.label ?? 'iPhone · Safari', this.keys.publicKeys, mac);
    this.computerKey = invite.computerPublicKey;
    this.code = await pairingCode(invite.computerPublicKey, this.keys.publicKeys);
  }

  /** What the phone does with a typed code: look it up, then claim with the code's secret. */
  async type(code: string, opts: { label?: string } = {}): Promise<void> {
    const found = this.relay.lookup(code);
    if (!found) throw new Error('no pairing for that code');
    this.keys = await generatePhoneKeys();
    const mac = await pairingMac(await pairingShortCodeSecret(found.pairingId, code), this.keys.publicKeys);
    this.phoneId = this.relay.claim(found.pairingId, opts.label ?? 'iPhone', this.keys.publicKeys, mac);
    this.computerKey = found.computerPublicKey;
    this.code = await pairingCode(found.computerPublicKey, this.keys.publicKeys);
  }

  async open(approvalId: string): Promise<{ cardId: string; card: RelayCard; digest: string }> {
    const row = this.relay.cardFor(approvalId);
    if (!row?.sealed) throw new Error('no card');
    const channel = await deriveRelayChannel(this.keys.ecdh, this.computerKey);
    const { card, digest } = await openCard(channel, row.sealed, { approvalId, phoneId: this.phoneId });
    return { cardId: row.cardId, card, digest };
  }

  async answer(approvalId: string, decision: 'approve_once' | 'deny', reason?: string): Promise<SignedRelayDecision> {
    const { cardId, card, digest } = await this.open(approvalId);
    const channel = await deriveRelayChannel(this.keys.ecdh, this.computerKey);
    const reasonSealed = reason ? await sealReason(channel, reason, { approvalId, phoneId: this.phoneId }) : undefined;
    const signed = await createSignedDecision(this.keys.sign, {
      approvalId,
      requestId: card.requestId,
      decision,
      cardDigest: digest,
      phoneId: this.phoneId,
      ...(reasonSealed ? { reasonSealed } : {}),
    });
    this.relay.post(cardId, signed);
    return signed;
  }
}

/* ------------------------------------------------------------------ */
/* A workspace with a real orchestrator on the mock engine             */
/* ------------------------------------------------------------------ */

let dir: string;
let store: Store;
let bus: EventBus;
let orchestrator: Orchestrator;
let relay: FakeRelay;
let vault: SecretVault;
let phones: PhoneRelay;
let signedIn: boolean;
let decideCalls: unknown[][];

function makeRelay(): Promise<PhoneRelay> {
  return PhoneRelay.open({
    vault,
    client: () => (signedIn ? new RelayClient({ origin: 'https://relay.test', apiKey: 'lsk_test_key', fetch: relay.fetch }) : null),
    pollWaitS: 1,
    retryMs: 20,
  });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'phone-relay-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  bus = new EventBus();
  vault = memoryVault();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 'sessions') });
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, vault), { workDir: dir, attachmentDir: dir });
  orchestrator.attachDispatcher(new Dispatcher(store, bus, orchestrator));
  seedIfEmpty(store, bus);
  relay = new FakeRelay();
  signedIn = true;
  decideCalls = [];
  phones = await makeRelay();
  const ws: RelayWorkspace = {
    id: 'ws1',
    store,
    bus,
    orchestrator: {
      decideApproval: (...args) => {
        decideCalls.push(args);
        return orchestrator.decideApproval(...args);
      },
    },
  };
  phones.attach(ws);
});

afterEach(() => {
  phones.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function until<T>(fn: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 5000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error('timed out');
    await tick(5);
  }
}

function tick(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function pair(label = 'iPhone · Safari'): Promise<FakePhone> {
  const view = await phones.startPairing();
  expect(view.pairing?.step).toBe('waiting');
  const url = view.pairing!.step === 'waiting' ? view.pairing!.url : '';
  const phone = new FakePhone(relay);
  await phone.scan(url, { label });
  const confirm = await until(async () => {
    const p = (await phones.view()).pairing;
    return p?.step === 'confirm' ? p : null;
  });
  expect(confirm.code).toBe(phone.code);
  const after = await phones.confirmPairing(confirm.pairingId);
  expect(after.phones.map((p) => p.label)).toContain(label);
  return phone;
}

async function openThread(botName = 'Research'): Promise<{ botId: Id; threadId: Id }> {
  const bot = store.bots.findByName(botName)!;
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
  return { botId: bot.id, threadId: thread.id };
}

async function ask(body = 'write the summary to notes.md'): Promise<{ runId: Id; approval: Approval }> {
  const { botId, threadId } = await openThread();
  const { runId } = await orchestrator.startRun({ threadId, botId, prompt: body });
  const approval = await until(() => store.approvals.listPending()[0]);
  return { runId, approval };
}

/** An approval row raised by hand, for shapes the mock engine does not produce. */
function raise(opts: { initiator?: Approval['initiator']; money?: boolean } = {}): Approval {
  const bot = store.bots.findByName('Research')!;
  const channel = store.channels.dmFor(bot.id, bot.name);
  const thread = store.threads.create({ channelId: channel.id, botId: bot.id });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
  const run = store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: 'x', initiator: opts.initiator ?? 'person' });
  const approval = store.approvals.create({
    runId: run.id,
    threadId: thread.id,
    botId: bot.id,
    requestId: `req_${run.id}`,
    kind: 'mcp',
    intention: 'Stripe: refund a charge',
    target: 'stripe.create_refund',
    detail: '{"amount": 4900}',
    detailJson: JSON.stringify({ kind: 'mcp', server: 'stripe', movesMoney: opts.money ?? false }),
    initiator: opts.initiator ?? 'person',
  });
  bus.emit('approval.requested', { approval });
  return approval;
}

/* ------------------------------------------------------------------ */

describe('pairing', () => {
  it('shows a QR link, checks the MAC, shows the same code as the phone, and pairs on Pair', async () => {
    const phone = await pair();
    expect(relay.phones.get(phone.phoneId)?.status).toBe('active');
    expect((await phones.view()).pairing).toBeNull();
    // The secret rides only in the link's fragment. (The public key also goes
    // to lobstack.ai, so a phone can type the code instead of scanning.)
    expect(relay.requests.filter((r) => r.startsWith('POST /api/relay/pairings'))).toHaveLength(2);
    // Kept in the vault: a second daemon on the same install trusts the same phone.
    const again = await makeRelay();
    expect((await again.view()).phones.map((p) => p.phoneId)).toEqual([phone.phoneId]);
    again.stop();
  });

  it('gives lobstack.ai its public key and shows a code to type; a typed code pairs like a scan', async () => {
    const view = await phones.startPairing();
    const waiting = view.pairing!.step === 'waiting' ? view.pairing! : null;
    expect(waiting?.shortCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    const phone = new FakePhone(relay);
    await phone.type(waiting!.shortCode!.toLowerCase().replace('-', ''));
    const confirm = await until(async () => {
      const p = (await phones.view()).pairing;
      return p?.step === 'confirm' ? p : null;
    });
    expect(confirm.code).toBe(phone.code);
    const after = await phones.confirmPairing(confirm.pairingId);
    expect(after.phones.map((p) => p.phoneId)).toEqual([phone.phoneId]);
  });

  it('still pairs by QR code alone with a lobstack.ai that gives no code', async () => {
    relay.oldSite = true;
    const phone = await pair();
    expect(relay.phones.get(phone.phoneId)?.status).toBe('active');
    expect([...relay.pairings.values()].every((p) => !p.shortCode)).toBe(true);
  });

  it('waits fifteen minutes for a phone, as lobstack.ai says', async () => {
    const before = Date.now();
    const view = await phones.startPairing();
    const expires = view.pairing?.step === 'waiting' ? Date.parse(view.pairing.expiresAt) : 0;
    expect(RELAY_PAIRING_TTL_MS).toBe(15 * 60_000);
    expect(expires - before).toBeGreaterThanOrEqual(15 * 60_000 - 1000);
    expect(expires - before).toBeLessThanOrEqual(15 * 60_000 + 1000);
  });

  it('refuses a phone whose keys do not match the MAC, and says only that it failed', async () => {
    const view = await phones.startPairing();
    const url = view.pairing!.step === 'waiting' ? view.pairing!.url : '';
    await new FakePhone(relay).scan(url, { badMac: true });
    const failed = await until(async () => ((await phones.view()).pairing?.step === 'failed' ? (await phones.view()).pairing : null));
    expect(failed).toEqual({ step: 'failed', message: 'Pairing didn’t work. Try again.' });
    expect((await phones.view()).phones).toEqual([]);
    expect((relay.pairings.values().next().value as { reason?: string }).reason).toBe('mac_failed');
  });

  it('is not offered until the computer is signed in with Lobstack', async () => {
    signedIn = false;
    expect(await phones.view()).toMatchObject({ available: false, reason: expect.stringMatching(/Log In with Lobstack/) });
    await expect(phones.startPairing()).rejects.toThrow(/Log In with Lobstack/);
    expect(relay.requests).toEqual([]);
  });
});

describe('nothing leaves the computer until a phone is paired', () => {
  it('sends no request of any kind for a card when no phone is paired', async () => {
    const { runId, approval } = await ask();
    await orchestrator.decideApproval(approval.id, 'approve_once');
    await orchestrator.waitFor(runId);
    await tick(30);
    expect(relay.requests).toEqual([]);
    // Opening Settings asks one yes-or-no question -- can lobstack.ai buzz a
    // phone? -- and nothing about any card or phone.
    expect(await (await makeRelay()).refresh()).toMatchObject({ phones: [], notifications: 'available' });
    expect(relay.requests).toEqual(['GET /api/relay/notifications']);
  });
});

describe('a card on the phone', () => {
  it('goes out sealed, is approved from the phone through decideApproval, and the trail says so', async () => {
    const phone = await pair();
    const { runId, approval } = await ask();
    await until(async () => (await phones.view()).out[approval.id]);
    expect((await phones.view()).out[approval.id]).toEqual(['iPhone · Safari']);
    expect(relay.buzzes).toBe(1);

    const opened = await phone.open(approval.id);
    expect(opened.card).toMatchObject({ botName: 'Research', heading: approval.intention, target: approval.target, money: false });

    await phone.answer(approval.id, 'approve_once');
    const run = await orchestrator.waitFor(runId);
    expect(run.status).toBe('done');
    const decided = store.approvals.require(approval.id);
    expect(decided).toMatchObject({ state: 'granted', decidedBy: 'person', decidedVia: 'phone', decidedViaLabel: 'iPhone · Safari' });
    expect(decideCalls[0]!.slice(0, 2)).toEqual([approval.id, 'approve_once']);
    await until(() => relay.cardFor(approval.id)?.state === 'decided');
    expect(relay.acks.at(-1)).toEqual({ decisionId: expect.any(String), outcome: 'applied' });
    expect((await phones.view()).out).toEqual({});
  });

  it('carries a deny and its reason, which only the computer can read', async () => {
    const phone = await pair();
    const { runId, approval } = await ask();
    await until(async () => (await phones.view()).out[approval.id]);
    const signed = await phone.answer(approval.id, 'deny', 'Not without a backup.');
    expect(JSON.stringify(signed)).not.toContain('backup');
    await orchestrator.waitFor(runId);
    expect(store.approvals.require(approval.id)).toMatchObject({ state: 'denied', decidedVia: 'phone' });
    expect(decideCalls[0]!.slice(0, 3)).toEqual([approval.id, 'deny', 'Not without a backup.']);
  });

  it('is withdrawn when it is decided on the computer, and the long-poll stops', async () => {
    await pair();
    const { runId, approval } = await ask();
    await until(async () => (await phones.view()).out[approval.id]);
    await orchestrator.decideApproval(approval.id, 'approve_once');
    await until(() => relay.cardFor(approval.id)?.state === 'withdrawn');
    expect(relay.cardFor(approval.id)).toMatchObject({ withdrawReason: 'decided_on_computer', sealed: null });
    await orchestrator.waitFor(runId);
    await tick(400);
    const polls = relay.requests.filter((r) => r === 'GET /api/relay/decisions').length;
    await tick(300);
    expect(relay.requests.filter((r) => r === 'GET /api/relay/decisions').length).toBe(polls);
  });

  it('is withdrawn when its run ends', async () => {
    await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    const run = store.runs.finish(approval.runId, 'failed', 'stopped');
    bus.emit('run.updated', { run });
    await until(() => relay.cardFor(approval.id)?.state === 'withdrawn');
    expect(relay.cardFor(approval.id)?.withdrawReason).toBe('run_ended');
  });

  it('is withdrawn at the next start when the daemon stopped with it out', async () => {
    await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    phones.stop();
    const next = await makeRelay();
    await next.start();
    expect(relay.cardFor(approval.id)).toMatchObject({ state: 'withdrawn', withdrawReason: 'expired' });
    next.stop();
  });
});

describe('what the phone cannot do', () => {
  it('shows a payment but cannot approve it; a deny from the phone is fine', async () => {
    const phone = await pair();
    const approval = raise({ money: true });
    await until(async () => (await phones.view()).out[approval.id]);
    expect((await phone.open(approval.id)).card.money).toBe(true);

    await phone.answer(approval.id, 'approve_once');
    await until(() => relay.acks.length === 1);
    expect(relay.acks[0]).toMatchObject({ outcome: 'rejected', reason: 'payment_needs_desktop' });
    expect(store.approvals.require(approval.id).state).toBe('pending');
    expect(decideCalls).toEqual([]);

    await phone.answer(approval.id, 'deny');
    await until(() => relay.acks.length === 2);
    expect(relay.acks[1]).toMatchObject({ outcome: 'applied' });
    expect(store.approvals.require(approval.id)).toMatchObject({ state: 'denied', decidedVia: 'phone' });
  });

  it('refuses a replayed answer', async () => {
    const phone = await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    const signed = await phone.answer(approval.id, 'deny');
    await until(() => relay.acks.length === 1);
    // The relay hands the same signed answer back again, for another card.
    const second = raise();
    await until(async () => (await phones.view()).out[second.id]);
    relay.injected.push({ decisionId: signed.decision.decisionId, cardId: 'x', approvalId: second.id, phoneId: phone.phoneId, signed });
    await until(() => relay.acks.length === 2);
    expect(relay.acks[1]).toMatchObject({ outcome: 'rejected', reason: 'replayed' });
    expect(store.approvals.require(second.id).state).toBe('pending');
  });

  it('refuses an answer the phone did not sign', async () => {
    const phone = await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    const stranger = await generatePhoneKeys();
    const { card, digest } = await phone.open(approval.id);
    const forged = await createSignedDecision(stranger.sign, {
      approvalId: approval.id,
      requestId: card.requestId,
      decision: 'approve_once',
      cardDigest: digest,
      phoneId: phone.phoneId,
    });
    expect(isSignedRelayDecision(forged)).toBe(true);
    relay.injected.push({ decisionId: forged.decision.decisionId, cardId: 'x', approvalId: approval.id, phoneId: phone.phoneId, signed: forged });
    await until(() => relay.acks.length === 1);
    expect(relay.acks[0]).toMatchObject({ outcome: 'rejected', reason: 'bad_signature' });
    expect(store.approvals.require(approval.id).state).toBe('pending');
  });

  it('never gets a card from a scheduled run', async () => {
    await pair();
    const before = relay.requests.length;
    const approval = raise({ initiator: 'routine' });
    await tick(50);
    expect(relay.requests.length).toBe(before);
    expect(relay.cardFor(approval.id)).toBeUndefined();
  });
});

describe('removing a phone', () => {
  it('forgets its key here first, then tells lobstack.ai; an answer from it is refused after', async () => {
    const phone = await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    const { card, digest } = await phone.open(approval.id);
    const view = await phones.removePhone(phone.phoneId);
    expect(view.phones).toEqual([]);
    expect(relay.requests).toContain(`DELETE /api/relay/phones/${phone.phoneId}`);
    const late = await createSignedDecision(phone.keys.sign, {
      approvalId: approval.id,
      requestId: card.requestId,
      decision: 'approve_once',
      cardDigest: digest,
      phoneId: phone.phoneId,
    });
    relay.injected.push({ decisionId: late.decision.decisionId, cardId: 'x', approvalId: approval.id, phoneId: phone.phoneId, signed: late });
    await until(() => relay.acks.length === 1);
    expect(relay.acks[0]).toMatchObject({ outcome: 'rejected', reason: 'unpaired_phone' });
    expect(store.approvals.require(approval.id).state).toBe('pending');
  });

  it('drops a phone that removed itself, when lobstack.ai says so', async () => {
    const phone = await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    relay.phones.get(phone.phoneId)!.status = 'removed';
    await until(async () => (await phones.view()).phones.length === 0);
    await until(() => !relay.phones.has(phone.phoneId));
  });
});

describe('notifications at lobstack.ai', () => {
  it('asks when Settings opens, before any phone is paired', async () => {
    expect((await phones.view()).notifications).toBe('unknown');
    relay.notificationsAvailable = false;
    expect((await phones.refresh()).notifications).toBe('unavailable');
    expect(relay.requests).toContain('GET /api/relay/notifications');
    expect(relay.requests.some((r) => r.startsWith('GET /api/relay/phones'))).toBe(false);
  });

  it('says available when the push keys are set, and asks at most once a minute', async () => {
    expect((await phones.refresh()).notifications).toBe('available');
    await phones.refresh();
    expect(relay.requests.filter((r) => r === 'GET /api/relay/notifications')).toHaveLength(1);
  });

  it('stays unknown with a lobstack.ai too old to say, and when signed out', async () => {
    relay.notificationsAvailable = null;
    expect((await phones.refresh()).notifications).toBe('unknown');
    signedIn = false;
    expect((await phones.view()).notifications).toBe('unknown');
  });
});

describe('the window', () => {
  it('defaults to an hour and can be changed', async () => {
    expect((await phones.view()).window).toBe('1h');
    expect((await phones.setWindow('15m')).window).toBe('15m');
    const phone = await pair();
    const approval = raise();
    await until(async () => (await phones.view()).out[approval.id]);
    const { card } = await phone.open(approval.id);
    expect(card.expiresAt - card.createdAt).toBe(15 * 60_000);
    await expect(phones.setWindow('2h' as never)).rejects.toThrow(/Unknown window/);
  });
});
