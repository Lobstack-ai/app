import {
  acceptDecision,
  deriveRelayChannel,
  exportComputerKeys,
  generateComputerKeys,
  importComputerKeys,
  isSignedRelayDecision,
  newPairingSecret,
  openReason,
  pairingCode,
  pairingShortCodeSecret,
  pairingUrl,
  prepareCard,
  relayExpiry,
  sealCard,
  verifyPairingMac,
  formatPairingShortCode,
  ErrorCodes,
  ProtocolError,
  type Approval,
  type Caller,
  type ComputerKeys,
  type PhonePublicKeys,
  type PhoneRelayView,
  type PhoneWindow,
  type RelayChannel,
  type TelegramApprovalsView,
  type RelayPrivateJwk,
  type Run,
  type SentCard,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from '../bus.js';
import { isFromSync } from '../bus.js';
import { log } from '../logger.js';
import type { SecretVault } from '../vault.js';
import type { MaybePromise } from '../serial.js';
import { RelayHttpError, type RelayClient, type RelayDecisionRow } from './client.js';

/*
 * APPROVE FROM YOUR PHONE -- THE DAEMON'S HALF.
 *
 * docs/specs/phone-approvals.md says what and why; relay-protocol.md is the
 * wire contract. In one paragraph: when a bot asks, this seals a copy of the
 * card for each paired phone (packages/core/src/relay/protocol.ts) and posts
 * it to lobstack.ai; while at least one card is out it long-polls for answers;
 * an answer is acted on only after `acceptDecision` has checked the phone's
 * signature, the card it names, its window and that it is not a payment; and
 * then it goes through `Orchestrator.decideApproval` like a click on the
 * desktop, so the trail reads "Approved from iPhone · Safari".
 *
 * THE RULES THIS FILE KEEPS
 *
 *   - Nothing is sent anywhere until a phone is paired. Pairing is a button.
 *   - Outbound only, and only while a card is out (or during pairing, or when
 *     Settings is open and asks for the phones' state and whether
 *     lobstack.ai can buzz a phone at all).
 *   - Scheduled runs never post a card.
 *   - A payment card is shown on the phone and can only be denied there;
 *     `acceptDecision` refuses `approve_once` on it whatever the phone sends.
 *   - "Approve for this session" does not exist on the phone.
 *   - A card is withdrawn the moment it is decided here, its run ends, or its
 *     window closes.
 *
 * WHERE THINGS ARE KEPT
 *
 * One vault entry for the install: this computer's ECDH key (JWK), the phones
 * paired with it (their public keys -- the list `acceptDecision` trusts), the
 * window, and the approval ids of cards out when the daemon last ran, so a
 * restart can withdraw them. In the vault rather than a workspace database
 * because it belongs to the install (one device key, one computer) and not to
 * a workspace, and because the vault is encrypted and authenticated: nothing
 * that can write a workspace file can add a phone.
 */

const VAULT_REF = 'relay:phone-approvals';
const MAX_SEEN = 5000;
const BUZZ_EVERY_MS = 60_000;
/** Settings asks lobstack.ai whether it can buzz a phone at most this often. */
const NOTIFICATIONS_EVERY_MS = 60_000;

interface StoredPhone {
  phoneId: string;
  label: string;
  publicKeys: PhonePublicKeys;
  pairedAt: string;
}

interface StoredState {
  v: 1;
  computerKey: RelayPrivateJwk | null;
  phones: StoredPhone[];
  window: PhoneWindow;
  outstanding: string[];
}

const EMPTY: StoredState = { v: 1, computerKey: null, phones: [], window: '1h', outstanding: [] };
const WINDOWS: readonly PhoneWindow[] = ['15m', '1h', '4h', 'run'];

/** What the relay needs from a workspace: its store and bus, and the one function that can grant. */
export interface RelayWorkspace {
  id: string;
  store: Store;
  bus: EventBus;
  orchestrator: {
    decideApproval(
      approvalId: string,
      decision: 'approve_once' | 'deny',
      feedback?: string,
      by?: Caller,
      via?: { kind: 'phone' | 'telegram'; label: string },
    ): Promise<void>;
  };
}

interface Out {
  sent: SentCard;
  workspaceId: string;
  runId: string;
  labels: string[];
  timer: ReturnType<typeof setTimeout> | null;
}

type Pairing =
  | { step: 'waiting'; pairingId: string; url: string; expiresAt: string; secret: string; shortCode?: string }
  | {
      step: 'confirm';
      pairingId: string;
      expiresAt: string;
      code: string;
      phone: { phoneId: string; label: string; publicKeys: PhonePublicKeys };
    }
  | { step: 'failed'; message: string };

export interface PhoneRelayOptions {
  vault: SecretVault;
  /** A client for lobstack.ai with this install's device key, or null when not signed in. */
  client: () => MaybePromise<RelayClient | null>;
  /** The person a phone answers as on a shared server: the daemon's owner. */
  owner?: () => Caller | undefined;
  now?: () => number;
  /** Seconds each long-poll holds. 25 in the product; a test uses less. */
  pollWaitS?: number;
  /** After a failed poll, wait this long before the next. */
  retryMs?: number;
}

export class PhoneRelay {
  private state: StoredState;
  private readonly workspaces = new Map<string, RelayWorkspace>();
  private readonly out = new Map<string, Out>();
  private readonly seen = new Set<string>();
  private readonly applying = new Set<string>();
  private readonly lastBuzz = new Map<string, number>();
  private readonly channels = new Map<string, RelayChannel>();
  private readonly push = new Map<string, 'on' | 'off' | 'none'>();
  private computer: ComputerKeys | null = null;
  private notifications: 'available' | 'unavailable' | 'unknown' = 'unknown';
  private notificationsAt = 0;
  private pairing: Pairing | null = null;
  private telegram: { view(): TelegramApprovalsView; outIds(): string[] } | null = null;
  private polling = false;
  private scopeMissing = false;
  private stopped = false;
  private abort = new AbortController();
  private readonly now: () => number;
  private readonly pollWaitS: number;
  private readonly retryMs: number;

  /** Made by `open`, which reads the saved state first: reading the vault takes an `await`, and a constructor cannot wait. */
  private constructor(private readonly opts: PhoneRelayOptions, state: StoredState) {
    this.now = opts.now ?? (() => Date.now());
    this.pollWaitS = opts.pollWaitS ?? 25;
    this.retryMs = opts.retryMs ?? 5000;
    this.state = state;
  }

  /** The relay, with the pairing the vault holds. */
  static async open(opts: PhoneRelayOptions): Promise<PhoneRelay> {
    return new PhoneRelay(opts, await PhoneRelay.load(opts.vault));
  }

  /* ---------------------------------------------------------------- */
  /* Persistence                                                       */
  /* ---------------------------------------------------------------- */

  private static async load(vault: SecretVault): Promise<StoredState> {
    try {
      const raw = (await vault.get(VAULT_REF)).state;
      if (!raw) return { ...EMPTY };
      const s = JSON.parse(raw) as Partial<StoredState>;
      return {
        v: 1,
        computerKey: s.computerKey ?? null,
        phones: Array.isArray(s.phones) ? s.phones : [],
        window: WINDOWS.includes(s.window as PhoneWindow) ? (s.window as PhoneWindow) : '1h',
        outstanding: Array.isArray(s.outstanding) ? s.outstanding.filter((x) => typeof x === 'string') : [],
      };
    } catch (err) {
      log().warn('phone-relay', 'the saved phone pairing could not be read; starting with none', { err });
      return { ...EMPTY };
    }
  }

  /**
   * Write the state as it is at this call. The vault applies writes in the
   * order they were made (vault.ts), so a later save is never overwritten by
   * an earlier one, awaited or not.
   */
  private save(): Promise<void> {
    this.state.outstanding = [...this.out.keys()];
    return this.opts.vault.put(VAULT_REF, { state: JSON.stringify(this.state) });
  }

  /** `save`, from a timer or an event handler that has nobody to hand a failure to. */
  private saveSoon(): void {
    this.save().catch((err: unknown) => log().error('phone-relay', 'the phone pairing could not be saved', { err }));
  }

  /* ---------------------------------------------------------------- */
  /* The view Settings and the cards draw                              */
  /* ---------------------------------------------------------------- */

  /**
   * Telegram approvals (./telegram.ts) sit next to the phone in Settings and
   * share its window, so their state rides in this view and its event.
   */
  useTelegram(telegram: { view(): TelegramApprovalsView; outIds(): string[] }): void {
    this.telegram = telegram;
  }

  /** How long a card can be answered away from the computer. */
  currentWindow(): PhoneWindow {
    return this.state.window;
  }

  /** Something drawn in Settings changed elsewhere (Telegram): send the view again. */
  changed(): void {
    this.emitSoon();
  }

  async view(): Promise<PhoneRelayView> {
    const view = await this.phoneView();
    if (!this.telegram) return view;
    const out = { ...view.out };
    for (const id of this.telegram.outIds()) out[id] = [...(out[id] ?? []), 'Telegram'];
    return { ...view, out, telegram: this.telegram.view() };
  }

  private async phoneView(): Promise<PhoneRelayView> {
    const signedIn = (await this.opts.client()) !== null;
    const reason = !signedIn
      ? 'Log In with Lobstack first, in Settings › AI Account.'
      : this.scopeMissing
        ? 'Log In with Lobstack again to use phone approvals.'
        : null;
    const p = this.pairing;
    return {
      available: signedIn && !this.scopeMissing,
      reason,
      phones: this.state.phones.map((ph) => ({
        phoneId: ph.phoneId,
        label: ph.label,
        pairedAt: ph.pairedAt,
        push: this.push.get(ph.phoneId) ?? 'unknown',
      })),
      window: this.state.window,
      notifications: signedIn ? this.notifications : 'unknown',
      pairing: !p
        ? null
        : p.step === 'waiting'
          ? { step: 'waiting', pairingId: p.pairingId, url: p.url, expiresAt: p.expiresAt, ...(p.shortCode ? { shortCode: p.shortCode } : {}) }
          : p.step === 'confirm'
            ? { step: 'confirm', pairingId: p.pairingId, label: p.phone.label, code: p.code, expiresAt: p.expiresAt }
            : { step: 'failed', message: p.message },
      out: Object.fromEntries([...this.out].map(([id, o]) => [id, o.labels])),
    };
  }

  private async emit(): Promise<void> {
    const phone = await this.view();
    for (const ws of this.workspaces.values()) ws.bus.emit('phone.updated', { phone });
  }

  /** `emit`, from a timer or an event handler. */
  private emitSoon(): void {
    this.emit().catch((err: unknown) => log().warn('phone-relay', 'the phone view could not be sent', { err }));
  }

  /* ---------------------------------------------------------------- */
  /* Workspaces                                                        */
  /* ---------------------------------------------------------------- */

  /** Watch one workspace's cards. Returns the function that stops watching. */
  attach(ws: RelayWorkspace): () => void {
    this.workspaces.set(ws.id, ws);
    const off = ws.bus.onAny((event, data) => {
      if (isFromSync(data)) return; // Work done on another computer (account sync): not this one's to act on.
      if (event === 'approval.requested') void this.mirror(ws, (data as { approval: Approval }).approval);
      else if (event === 'approval.resolved') this.resolved((data as { approval: Approval }).approval);
      else if (event === 'run.updated') this.runChanged((data as { run: Run }).run);
    });
    return () => {
      off();
      this.workspaces.delete(ws.id);
    };
  }

  /**
   * At daemon start: a restart expires every pending approval, so every card
   * the last run left out is withdrawn. Talks to lobstack.ai only if there
   * were some.
   */
  async start(): Promise<void> {
    const left = this.state.outstanding;
    if (left.length === 0) return;
    const client = await this.opts.client();
    if (!client) return;
    try {
      for (let i = 0; i < left.length; i += 100) await client.withdraw(left.slice(i, i + 100), 'expired');
      this.state.outstanding = [];
      await this.save();
    } catch (err) {
      log().warn('phone-relay', 'could not withdraw the cards left from the last run; lobstack.ai expires them anyway', { err });
    }
  }

  stop(): void {
    this.stopped = true;
    this.abort.abort();
    for (const o of this.out.values()) if (o.timer) clearTimeout(o.timer);
  }

  /* ---------------------------------------------------------------- */
  /* Keys                                                              */
  /* ---------------------------------------------------------------- */

  private async computerKeys(): Promise<ComputerKeys> {
    if (this.computer) return this.computer;
    if (this.state.computerKey) {
      this.computer = await importComputerKeys(this.state.computerKey);
      return this.computer;
    }
    const keys = await generateComputerKeys();
    this.state.computerKey = await exportComputerKeys(keys);
    await this.save();
    this.computer = keys;
    return keys;
  }

  private async channel(phone: StoredPhone): Promise<RelayChannel> {
    const hit = this.channels.get(phone.phoneId);
    if (hit) return hit;
    const ch = await deriveRelayChannel((await this.computerKeys()).ecdh, phone.publicKeys.ecdh);
    this.channels.set(phone.phoneId, ch);
    return ch;
  }

  private async requireClient(): Promise<RelayClient> {
    const client = await this.opts.client();
    if (!client) throw new ProtocolError(ErrorCodes.CONFLICT, 'Log In with Lobstack first, in Settings › AI Account.');
    return client;
  }

  /** A relay failure as a sentence, and the scope noted when that is what it was. */
  private problem(err: unknown): string {
    if (err instanceof RelayHttpError) {
      if (err.code === 'missing_scope') {
        this.scopeMissing = true;
        return 'Log In with Lobstack again to use phone approvals.';
      }
      if (err.code === 'unavailable') return 'Phone approvals aren’t switched on at lobstack.ai yet.';
      if (err.code === 'too_many_phones') return 'This computer already has five phones. Remove one first.';
      if (err.status === 401) return 'Your Lobstack sign-in has stopped working. Sign in again.';
      return err.message;
    }
    return 'Couldn’t reach lobstack.ai. Check your connection and try again.';
  }

  /* ---------------------------------------------------------------- */
  /* Pairing                                                           */
  /* ---------------------------------------------------------------- */

  async startPairing(): Promise<PhoneRelayView> {
    const client = await this.requireClient();
    if (this.pairing && this.pairing.step !== 'failed') await this.cancelPairing(this.pairing.pairingId).catch(() => undefined);
    const keys = await this.computerKeys();
    let opened: { pairingId: string; expiresAt: string; shortCode?: string };
    try {
      // The public key lets lobstack.ai give the phone a code to type instead
      // of scanning. An older lobstack.ai ignores it and the QR code is all there is.
      opened = await client.openPairing(keys.publicKey);
    } catch (err) {
      this.pairing = { step: 'failed', message: this.problem(err) };
      await this.emit();
      return this.view();
    }
    this.scopeMissing = false;
    const secret = newPairingSecret();
    const url = pairingUrl(client.origin, { pairingId: opened.pairingId, secret, computerPublicKey: keys.publicKey });
    const shortCode = typeof opened.shortCode === 'string' ? (formatPairingShortCode(opened.shortCode) ?? undefined) : undefined;
    const pairing: Pairing = { step: 'waiting', pairingId: opened.pairingId, url, expiresAt: opened.expiresAt, secret, ...(shortCode ? { shortCode } : {}) };
    this.pairing = pairing;
    await this.emit();
    void this.watchPairing(client, pairing, keys);
    return this.view();
  }

  /** Wait for a phone to claim the slot, then check its MAC and show the code. */
  private async watchPairing(client: RelayClient, p: Extract<Pairing, { step: 'waiting' }>, keys: ComputerKeys): Promise<void> {
    const deadline = new Date(p.expiresAt).getTime();
    while (this.pairing === p && !this.stopped) {
      let res;
      try {
        res = await client.pollPairing(p.pairingId, Math.min(25, this.pollWaitS), this.abort.signal);
      } catch (err) {
        if (this.pairing !== p || this.stopped) return;
        if (this.now() > deadline) break;
        if (err instanceof RelayHttpError && err.status < 500 && err.status !== 429) {
          this.pairing = { step: 'failed', message: this.problem(err) };
          await this.emit();
          return;
        }
        await sleep(Math.min(this.retryMs, 2000));
        continue;
      }
      if (this.pairing !== p) return;
      if (res.status === 'claimed' && res.phone) {
        const phone = res.phone;
        // Scanned: the MAC is keyed by the QR code's secret, which lobstack.ai
        // never saw. Typed: by the code, which it did see when the phone looked
        // it up -- so for that path the code both screens show, and the Pair
        // press below, are what keep a swapped key out.
        const scanned = await verifyPairingMac(p.secret, phone.publicKeys, phone.mac);
        const typed = !scanned && p.shortCode
          ? await verifyPairingMac(await pairingShortCodeSecret(p.pairingId, p.shortCode), phone.publicKeys, phone.mac)
          : false;
        if (!scanned && !typed) {
          // The keys did not come from a phone that read this QR code or code:
          // the relay, or someone in the middle, swapped them. Refuse, and say only that it failed.
          await client.cancelPairing(p.pairingId, 'mac_failed').catch(() => undefined);
          this.pairing = { step: 'failed', message: 'Pairing didn’t work. Try again.' };
          await this.emit();
          return;
        }
        this.pairing = {
          step: 'confirm',
          pairingId: p.pairingId,
          expiresAt: p.expiresAt,
          code: await pairingCode(keys.publicKey, phone.publicKeys),
          phone: { phoneId: phone.phoneId, label: phone.label, publicKeys: phone.publicKeys },
        };
        await this.emit();
        return;
      }
      if (res.status !== 'open' || this.now() > deadline) break;
    }
    if (this.pairing === p) {
      await client.cancelPairing(p.pairingId, 'expired').catch(() => undefined);
      this.pairing = { step: 'failed', message: 'Time ran out before a phone paired. Try again.' };
      await this.emit();
    }
  }

  /** The person compared the codes and pressed Pair. */
  async confirmPairing(pairingId: string): Promise<PhoneRelayView> {
    const p = this.pairing;
    if (!p || p.step !== 'confirm' || p.pairingId !== pairingId) {
      throw new ProtocolError(ErrorCodes.CONFLICT, 'There is no phone waiting to be paired.');
    }
    const client = await this.requireClient();
    // Kept here first: this list is what a decision is checked against.
    const stored: StoredPhone = { ...p.phone, pairedAt: new Date(this.now()).toISOString() };
    this.state.phones = [...this.state.phones.filter((x) => x.phoneId !== stored.phoneId), stored];
    await this.save();
    try {
      await client.confirmPairing(pairingId, stored.phoneId);
      this.pairing = null;
      this.push.set(stored.phoneId, 'none');
    } catch (err) {
      this.state.phones = this.state.phones.filter((x) => x.phoneId !== stored.phoneId);
      await this.save();
      this.pairing = { step: 'failed', message: this.problem(err) };
    }
    await this.emit();
    return this.view();
  }

  async cancelPairing(pairingId: string): Promise<PhoneRelayView> {
    const p = this.pairing;
    this.pairing = null;
    if (p && p.step !== 'failed' && p.pairingId === pairingId) {
      await (await this.opts.client())?.cancelPairing(pairingId, 'user').catch(() => undefined);
    }
    await this.emit();
    return this.view();
  }

  /* ---------------------------------------------------------------- */
  /* Phones and the window                                             */
  /* ---------------------------------------------------------------- */

  /** Remove a phone. Its key goes first -- that is the part that matters -- then lobstack.ai is told. */
  async removePhone(phoneId: string): Promise<PhoneRelayView> {
    await this.forgetPhone(phoneId);
    await (await this.opts.client())
      ?.deletePhone(phoneId)
      .catch((err: unknown) => log().warn('phone-relay', 'lobstack.ai was not told about the removed phone', { err }));
    await this.emit();
    return this.view();
  }

  private async forgetPhone(phoneId: string): Promise<void> {
    this.state.phones = this.state.phones.filter((p) => p.phoneId !== phoneId);
    this.channels.delete(phoneId);
    this.push.delete(phoneId);
    for (const o of this.out.values()) {
      const i = o.sent.phoneIds.indexOf(phoneId);
      if (i >= 0) o.sent = { ...o.sent, phoneIds: o.sent.phoneIds.filter((x) => x !== phoneId) };
    }
    await this.save();
  }

  async setWindow(window: PhoneWindow): Promise<PhoneRelayView> {
    if (!WINDOWS.includes(window)) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Unknown window.');
    this.state.window = window;
    await this.save();
    await this.emit();
    return this.view();
  }

  /**
   * Settings is open: ask lobstack.ai whether it can buzz a phone at all (so
   * Settings can say so before anyone pairs), and, once a phone is paired,
   * which phones can.
   */
  async refresh(): Promise<PhoneRelayView> {
    const client = await this.opts.client();
    if (!client) return this.view();
    if (this.notificationsAt === 0 || this.now() - this.notificationsAt >= NOTIFICATIONS_EVERY_MS) {
      try {
        const can = await client.notifications();
        this.notifications = can === null ? 'unknown' : can ? 'available' : 'unavailable';
        this.notificationsAt = this.now();
      } catch (err) {
        this.problem(err);
      }
    }
    if (this.state.phones.length === 0) {
      await this.emit();
      return this.view();
    }
    try {
      const { phones } = await client.listPhones();
      this.scopeMissing = false;
      const there = new Map(phones.map((p) => [p.phoneId, p]));
      for (const local of [...this.state.phones]) {
        const remote = there.get(local.phoneId);
        if (!remote || remote.status === 'removed') {
          // Removed from the phone, or gone from lobstack.ai: stop trusting it here.
          await this.forgetPhone(local.phoneId);
          if (remote) await client.deletePhone(local.phoneId).catch(() => undefined);
        } else {
          this.push.set(local.phoneId, remote.push);
        }
      }
    } catch (err) {
      this.problem(err);
    }
    await this.emit();
    return this.view();
  }

  /* ---------------------------------------------------------------- */
  /* Cards out                                                         */
  /* ---------------------------------------------------------------- */

  private async mirror(ws: RelayWorkspace, approval: Approval): Promise<void> {
    if (this.state.phones.length === 0 || approval.state !== 'pending') return;
    // A scheduled run never asks a phone. It refuses risky steps on its own.
    if (approval.initiator === 'routine') return;
    const client = await this.opts.client();
    if (!client || this.out.has(approval.id)) return;

    const bot = ws.store.bots.get(approval.botId);
    const detail = parseJson(approval.detailJson);
    const money = detail.movesMoney === true;
    const createdAt = this.now();
    const expiresAt = relayExpiry(this.state.window, createdAt);
    const phones = [...this.state.phones];
    try {
      const { card, digest } = await prepareCard({
        approvalId: approval.id,
        requestId: approval.requestId,
        runId: approval.runId,
        botName: bot?.name ?? 'An agent',
        kind: approval.kind,
        heading: approval.intention,
        target: approval.target,
        detail: approval.detail,
        whatsNew: whatsNew(detail.novelty),
        money,
        createdAt,
        expiresAt,
      });
      const copies = [];
      for (const ph of phones) copies.push({ phoneId: ph.phoneId, sealed: await sealCard(await this.channel(ph), card, ph.phoneId) });

      // One buzz per bot per minute; the card still goes out and is still listed.
      const buzzKey = `${ws.id}:${approval.botId}`;
      const buzz = createdAt - (this.lastBuzz.get(buzzKey) ?? 0) >= BUZZ_EVERY_MS;
      if (buzz) this.lastBuzz.set(buzzKey, createdAt);

      await client.postCards({ approvalId: approval.id, expiresAt: new Date(expiresAt).toISOString(), buzz, copies });
      // Decided while the post was in flight: take it straight back.
      if (ws.store.approvals.get(approval.id)?.state !== 'pending') {
        await client.withdraw([approval.id], 'decided_on_computer').catch(() => undefined);
        return;
      }
      const o: Out = {
        sent: { approvalId: approval.id, requestId: approval.requestId, digest, createdAt, expiresAt, money, phoneIds: phones.map((p) => p.phoneId) },
        workspaceId: ws.id,
        runId: approval.runId,
        labels: phones.map((p) => p.label),
        timer: null,
      };
      const t = setTimeout(() => this.withdraw([approval.id], 'expired'), Math.max(0, expiresAt - this.now()));
      t.unref?.();
      o.timer = t;
      this.out.set(approval.id, o);
      await this.save();
      await this.emit();
      this.ensurePolling();
    } catch (err) {
      const why = this.problem(err);
      if (err instanceof RelayHttpError && err.status === 404) void this.refresh();
      log().warn('phone-relay', 'a card could not be sent to the phone', { reason: why });
      if (this.scopeMissing) await this.emit();
    }
  }

  /** Take a card off the list. The caller saves: `withdraw` from a timer, `take` waiting for it. */
  private forget(approvalId: string): Out | undefined {
    const o = this.out.get(approvalId);
    if (!o) return undefined;
    if (o.timer) clearTimeout(o.timer);
    this.out.delete(approvalId);
    return o;
  }

  private withdraw(approvalIds: string[], reason: 'decided_on_computer' | 'run_ended' | 'expired'): void {
    const ids = approvalIds.filter((id) => this.forget(id));
    if (ids.length === 0) return;
    this.saveSoon();
    this.emitSoon();
    void Promise.resolve()
      .then(() => this.opts.client())
      .then((client) => client?.withdraw(ids, reason))
      .catch((err: unknown) => log().warn('phone-relay', 'could not withdraw a card; lobstack.ai expires it anyway', { err }));
  }

  private resolved(approval: Approval): void {
    if (!this.out.has(approval.id) || this.applying.has(approval.id)) return;
    this.withdraw([approval.id], approval.state === 'expired' ? 'run_ended' : 'decided_on_computer');
  }

  private runChanged(run: Run): void {
    if (run.status === 'running' || run.status === 'awaiting_approval' || run.status === 'queued') return;
    const ids = [...this.out].filter(([, o]) => o.runId === run.id).map(([id]) => id);
    if (ids.length > 0) this.withdraw(ids, 'run_ended');
  }

  /* ---------------------------------------------------------------- */
  /* Answers                                                           */
  /* ---------------------------------------------------------------- */

  private ensurePolling(): void {
    if (this.polling || this.out.size === 0 || this.stopped) return;
    this.polling = true;
    void this.pollLoop().finally(() => {
      this.polling = false;
    });
  }

  /** Long-poll only while a card is out. With nothing waiting, there is no traffic. */
  private async pollLoop(): Promise<void> {
    while (this.out.size > 0 && !this.stopped) {
      const client = await this.opts.client();
      if (!client) return;
      try {
        const res = await client.pollDecisions(this.pollWaitS, this.abort.signal);
        for (const phoneId of res.removedPhones ?? []) {
          if (this.state.phones.some((p) => p.phoneId === phoneId)) await this.forgetPhone(phoneId);
          await client.deletePhone(phoneId).catch(() => undefined);
          await this.emit();
        }
        for (const d of res.decisions ?? []) await this.take(client, d);
      } catch (err) {
        if (this.stopped) return;
        log().warn('phone-relay', 'waiting for phone answers failed; trying again', { reason: this.problem(err) });
        await sleep(this.retryMs);
      }
    }
  }

  /** Check one answer with `acceptDecision`, act on it through the orchestrator, and say what happened. */
  private async take(client: RelayClient, row: RelayDecisionRow): Promise<void> {
    const signed = row.signed;
    const well = isSignedRelayDecision(signed);
    const approvalId = well ? signed.decision.approvalId : (row.approvalId ?? '');
    const o = this.out.get(approvalId);
    const ws = o ? this.workspaces.get(o.workspaceId) : undefined;
    const pending = ws?.store.approvals.get(approvalId)?.state === 'pending';
    const result = await acceptDecision({
      signed,
      pairedPhones: this.state.phones.map((p) => ({ phoneId: p.phoneId, publicKeys: p.publicKeys })),
      sent: o?.sent ?? null,
      pending,
      seenDecisionIds: this.seen,
      now: this.now(),
    });
    if (well) this.remember(signed.decision.decisionId);
    const ack = (outcome: 'applied' | 'rejected', reason?: string) =>
      client
        .ack([{ decisionId: row.decisionId, outcome, ...(reason ? { reason } : {}) }])
        .catch((err: unknown) => log().warn('phone-relay', 'could not acknowledge a phone answer', { err }));

    if (!result.ok || !o || !ws) {
      log().info('phone-relay', 'refused an answer from a phone', { reason: result.ok ? 'not_pending' : result.reason });
      await ack('rejected', result.ok ? 'not_pending' : result.reason);
      return;
    }

    const d = result.decision;
    const phone = this.state.phones.find((p) => p.phoneId === d.phoneId)!;
    let feedback: string | undefined;
    if (d.decision === 'deny' && d.reasonSealed) {
      try {
        feedback = (await openReason(await this.channel(phone), d.reasonSealed, { approvalId, phoneId: phone.phoneId })).trim() || undefined;
      } catch {
        feedback = undefined;
      }
    }
    this.applying.add(approvalId);
    try {
      await ws.orchestrator.decideApproval(approvalId, d.decision, feedback, this.opts.owner?.(), { kind: 'phone', label: phone.label });
    } catch (err) {
      const code = err instanceof ProtocolError && err.code === ErrorCodes.FORBIDDEN ? 'not_allowed' : 'not_pending';
      await ack('rejected', code);
      return;
    } finally {
      this.applying.delete(approvalId);
    }
    if (this.forget(approvalId)) await this.save();
    await this.emit();
    await ack('applied');
  }

  private remember(decisionId: string): void {
    this.seen.add(decisionId);
    if (this.seen.size > MAX_SEEN) {
      const first = this.seen.values().next().value;
      if (first !== undefined) this.seen.delete(first);
    }
  }
}

function parseJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The card's "what's new", in the same words the desktop card uses. */
function whatsNew(novelty: unknown): string[] {
  if (!novelty || typeof novelty !== 'object') return [];
  const n = novelty as { priorCount?: number; newTarget?: boolean; newDomains?: unknown; recentTargets?: unknown };
  if (n.priorCount === 0) return ['The first request like this from this agent'];
  const lines: string[] = [];
  if (n.newTarget) {
    const recent = Array.isArray(n.recentTargets) ? n.recentTargets.filter((x): x is string => typeof x === 'string') : [];
    lines.push(recent.length > 0 ? `A new target — earlier ones were ${recent.join(', ')}` : 'A new target');
  }
  if (Array.isArray(n.newDomains)) for (const d of n.newDomains) if (typeof d === 'string') lines.push(`A destination not seen before: ${d}`);
  return lines.length > 0 ? lines : ['Same target as a call you approved before'];
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    t.unref?.();
  });
}
