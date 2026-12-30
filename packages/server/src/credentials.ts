/**
 * API keys, cards and bank accounts (core credentials.ts): the list, the
 * vault, the grants, and the secure form. Built the way saved logins are
 * (logins.ts), and beside them.
 *
 * WHERE THINGS LIVE
 *
 *   the values       the vault (vault.ts), encrypted with the key the desktop
 *                    app keeps in the system keychain:
 *                      secret:<id>  { value }
 *                      card:<id>    { number, cardholder, postcode }
 *                      bank:<id>    { holder, routing, account, iban, swift }
 *   everything else  `<dataDir>/credentials.json`, owner-only: a key's name,
 *                    description and which agents may use it; a card's
 *                    nickname, brand, last 4 and expiry; an account's
 *                    nickname and last 4. Out of the workspace database, so
 *                    nothing rides along with a synced or exported workspace.
 *
 * There is no CVC anywhere on disk. A checkout page that asks for one gets it
 * from the payment's approval card (`holdCvc`), for that one fill, from
 * memory, and it is gone after the fill or in five minutes.
 *
 * Nothing this class returns carries a value, except the `reveal*` methods
 * (the owner's Settings) and the run-side reads the daemon makes to hand a
 * value to a command's environment, a connector process or the browser that
 * types it. Every value read is registered for redaction as it is read, so
 * the daemon's logs and transcripts cannot carry it either.
 *
 * WHOSE IT IS
 *
 * As with logins: on a server several people use, a key, card or account is
 * the person's who saved it; only their runs can use it. A single-person
 * install has one person.
 *
 * WHO MAY USE A KEY
 *
 * An agent the person granted it to: by saving it from that agent's request,
 * or by ticking the agent in Settings or in the agent's own panel. Its value
 * then goes into the environment of that agent's commands and local
 * connectors, and nowhere else.
 */

import { chmodSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ErrorCodes,
  MAX_CARDHOLDER,
  MAX_NICKNAME,
  MAX_POSTCODE,
  MAX_SECRET_DESCRIPTION,
  MAX_SECRET_VALUE,
  MIN_SECRET_VALUE,
  ProtocolError,
  SWIFT_RE,
  approveRefusal,
  cardBrand,
  digitsOnly,
  ibanValid,
  lastFour,
  luhnValid,
  newId,
  normalizeSecretName,
  nowIso,
  secretsInCommand,
  parseExpiry,
  samePerson,
  type BankInput,
  type CardInput,
  type Caller,
  type Id,
  type SavedBankAccount,
  type SavedCard,
  type SavedSecret,
  type SecretInput,
  type SecureRequest,
  type SecureRequestKind,
  type SecureRequestOutcome,
  type SecureSubmit,
} from '@harness/core';
import type { McpServerSpec } from '@harness/core';
import type { EventBus } from './bus.js';
import { log } from './logger.js';
import { serialQueue } from './serial.js';
import { rememberExactSecretForRedaction, writeFileAtomic, type SecretVault } from './vault.js';

export const CREDENTIALS_FILE = 'credentials.json';
/** How long an agent waits for the person to fill the secure form. */
export const SECURE_REQUEST_TTL_MS = 10 * 60_000;
/** How long a security code typed on an approval card is held for its fill. */
export const CVC_TTL_MS = 5 * 60_000;
/** How long an approved code waits for its fill, which runs the moment the yes lands. */
export const ARMED_TTL_MS = 60_000;
const MAX_EACH = 500;
const MAX_REASON = 300;
const MAX_WHERE = 300;

interface Owned {
  owner: string | null;
}
type StoredSecret = SavedSecret & Owned;
type StoredCard = SavedCard & Owned;
type StoredBank = SavedBankAccount & Owned;

interface CredentialsFile {
  version: 1;
  secrets: StoredSecret[];
  cards: StoredCard[];
  banks: StoredBank[];
}

/** Kept encrypted, never registered for redaction. */
const PLAIN_FIELDS: readonly string[] = ['cardholder', 'holder', 'postcode', 'swift'];
/** Also matched as grouped numbers ("4242 4242 4242 4242"). */
const NUMBER_FIELDS: readonly string[] = ['number', 'routing', 'account', 'iban'];

const ref = {
  secret: (id: Id): string => `secret:${id}`,
  card: (id: Id): string => `card:${id}`,
  bank: (id: Id): string => `bank:${id}`,
};

export interface CredentialRun {
  botId: Id;
  startedBy: string | null;
}

/** A card as the browser needs it to fill a checkout. Only ever handed to the browser. */
export interface CardSecret {
  number: string;
  cardholder: string;
  postcode: string;
  expMonth: number;
  expYear: number;
}

/** A bank account as the browser needs it to fill a form. Only ever handed to the browser. */
export interface BankSecret {
  holder: string;
  routing: string;
  account: string;
  iban: string;
  swift: string;
}

interface Pending {
  request: SecureRequest;
  startedBy: string | null;
  timer: ReturnType<typeof setTimeout>;
  finish: (outcome: SecureRequestOutcome) => void;
  /**
   * Set while the form's save is waiting on the vault. A skip, a cancelled run
   * or the time running out in that moment is kept here, not acted on: if the
   * save lands the answer is "saved", and only if it fails is this one given.
   */
  held?: { later: SecureRequestOutcome | null };
}

const secretView = (s: StoredSecret): SavedSecret => ({
  id: s.id,
  name: s.name,
  description: s.description,
  whereFrom: s.whereFrom,
  agents: [...s.agents],
  usedBy: [...s.usedBy],
  allCommands: s.allCommands === true,
  connectors: [...(s.connectors ?? [])],
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
  lastUsedAt: s.lastUsedAt,
});

const cardView = (c: StoredCard): SavedCard => ({
  id: c.id,
  nickname: c.nickname,
  brand: c.brand,
  last4: c.last4,
  expMonth: c.expMonth,
  expYear: c.expYear,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
  lastUsedAt: c.lastUsedAt,
});

const bankView = (b: StoredBank): SavedBankAccount => ({
  id: b.id,
  nickname: b.nickname,
  last4: b.last4,
  hasIban: b.hasIban,
  createdAt: b.createdAt,
  updatedAt: b.updatedAt,
  lastUsedAt: b.lastUsedAt,
});

/** A key as a connector may get it: its name, its value, and the connectors the person ticked for it. */
export interface ConnectorKey {
  name: string;
  value: string;
  connectors: readonly string[];
}

/**
 * An agent's connector servers with its granted keys in their environment.
 *
 * A key goes only to a local (stdio) connector that asks for it: one the
 * person ticked for that key, or one whose own configuration names it
 * (`$NAME` or `${NAME}` in an env value or an argument, which is then
 * filled in). Never the built-in browser, and never a remote connector. The
 * connector's own configuration wins a clash.
 */
export function withKeyEnv(specs: readonly McpServerSpec[], keys: readonly ConnectorKey[]): McpServerSpec[] {
  if (!keys.length) return [...specs];
  const named = (text: string, name: string): boolean => new RegExp(`\\$\\{?${name}\\b`).test(text);
  const fill = (text: string, ks: readonly ConnectorKey[]): string =>
    ks.reduce((t, k) => t.replace(new RegExp(`\\$\\{${k.name}\\}|\\$${k.name}\\b`, 'g'), () => k.value), text);
  return specs.map((x) => {
    if (x.transport !== 'stdio' || x.name === 'browser') return x;
    const config = [...Object.values(x.env ?? {}), ...(x.args ?? [])].join('\n');
    const given = keys.filter((k) => k.connectors.includes(x.name) || named(config, k.name));
    if (!given.length) return x;
    const env: Record<string, string> = {};
    for (const k of given) env[k.name] = k.value;
    for (const [n, v] of Object.entries(x.env ?? {})) env[n] = fill(v, given);
    /*
     * The environment first: that is where a value belongs. An argument gets
     * a value only where the connector's own configuration wrote `$NAME`
     * there -- an argument is visible to every process on the machine.
     */
    return { ...x, env, ...(x.args?.some((a) => given.some((k) => named(a, k.name))) ? { args: x.args.map((a) => fill(a, given)) } : {}) };
  });
}

const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);
const oneLine = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** A US routing number (9 digits, ABA checksum) or a UK sort code (6 digits). */
function routingOk(raw: string): boolean {
  const d = digitsOnly(raw);
  if (d.length === 6) return true;
  if (d.length !== 9) return false;
  const n = [...d].map(Number);
  return (3 * (n[0]! + n[3]! + n[6]!) + 7 * (n[1]! + n[4]! + n[7]!) + (n[2]! + n[5]! + n[8]!)) % 10 === 0;
}

export class CredentialVault {
  readonly file: string;
  private cache: CredentialsFile = { version: 1, secrets: [], cards: [], banks: [] };
  private readonly pending = new Map<Id, Pending>();
  /** What each run already asked for, so one need is asked once per run. */
  private readonly asked = new Map<Id, Set<string>>();
  /** Security codes typed on approval cards, by approval id. Memory only. */
  private readonly cvcs = new Map<Id, { cvc: string; botId: Id; target: string; timer: ReturnType<typeof setTimeout> }>();
  /** For each agent and card, the approval whose fill is running now (`settleCvc`). */
  private readonly currentFill = new Map<string, Id>();
  private readonly ttlMs: number;
  /** Saves and removals, one at a time: each reads the list, waits for the vault, then writes the list (serial.ts). */
  private readonly serial = serialQueue();

  constructor(
    dataDir: string,
    private readonly vault: SecretVault,
    private readonly bus: Pick<EventBus, 'emit'>,
    private readonly opts: { shared?: () => boolean; ttlMs?: number } = {},
  ) {
    this.file = join(dataDir, CREDENTIALS_FILE);
    this.ttlMs = opts.ttlMs ?? SECURE_REQUEST_TTL_MS;
    this.load();
  }

  /* ---------------------------------------------------------------- */
  /* The file                                                          */
  /* ---------------------------------------------------------------- */

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<CredentialsFile>;
      if (parsed && parsed.version === 1) {
        this.cache = {
          version: 1,
          secrets: Array.isArray(parsed.secrets) ? parsed.secrets : [],
          cards: Array.isArray(parsed.cards) ? parsed.cards : [],
          banks: Array.isArray(parsed.banks) ? parsed.banks : [],
        };
      }
    } catch (err) {
      log().error('credentials', 'the saved keys and cards file could not be read; the lists are empty until it is fixed', { err });
    }
  }

  private persist(): void {
    writeFileAtomic(this.file, JSON.stringify(this.cache, null, 2));
    try {
      chmodSync(this.file, 0o600);
    } catch {
      /* Windows: the profile directory's ACLs apply */
    }
    this.bus.emit('credentials.changed', {});
  }

  private shared(): boolean {
    return this.opts.shared?.() === true;
  }

  private belongs(item: Owned, name: string | null): boolean {
    if (!this.shared()) return true;
    return samePerson(item.owner, name);
  }

  private find<T extends Owned & { id: Id }>(list: T[], caller: Caller | null | undefined, id: Id, what: string): T {
    const item = list.find((x) => x.id === id);
    if (!item || !this.belongs(item, caller?.name ?? null)) throw new ProtocolError(ErrorCodes.NOT_FOUND, `That ${what} is not in your list.`);
    return item;
  }

  /**
   * Read a vault entry. Which of its values are redacted everywhere: a key's
   * value; a card's or account's numbers (also as grouped numbers). Never a
   * holder's name, a postcode or a SWIFT code -- encrypted, but not secrets
   * to blank out of every file and log.
   */
  private async read(r: string): Promise<Record<string, string>> {
    const record = await this.vault.get(r, { plain: PLAIN_FIELDS });
    this.register(record);
    return record;
  }

  private async write(r: string, record: Record<string, string>): Promise<void> {
    this.register(record);
    await this.vault.put(r, record, { plain: PLAIN_FIELDS });
  }

  private register(record: Record<string, string>): void {
    for (const [k, v] of Object.entries(record)) {
      if (PLAIN_FIELDS.includes(k)) continue;
      rememberExactSecretForRedaction(v, { number: NUMBER_FIELDS.includes(k) });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Keys                                                              */
  /* ---------------------------------------------------------------- */

  listSecrets(caller?: Caller | null): SavedSecret[] {
    const name = caller?.name ?? null;
    return this.cache.secrets
      .filter((s) => this.belongs(s, name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(secretView);
  }

  saveSecret(caller: Caller | null | undefined, input: SecretInput): Promise<SavedSecret> {
    return this.serial(() => this.saveSecretNow(caller, input));
  }

  /** `saveSecret`, for a caller already inside the queue (`submit`). */
  private async saveSecretNow(caller: Caller | null | undefined, input: SecretInput): Promise<SavedSecret> {
    const owner = caller?.name ?? null;
    const named = normalizeSecretName(String(input?.name ?? ''));
    if (!named.ok) throw bad(named.reason);
    const value = typeof input.value === 'string' && input.value.length > 0 ? input.value : undefined;
    if (value !== undefined) {
      if (value.trim().length < MIN_SECRET_VALUE) throw bad(`A saved key needs at least ${MIN_SECRET_VALUE} characters.`);
      if (value.length > MAX_SECRET_VALUE) throw bad('That value is too long to be a key.');
      if (value.includes('\0')) throw bad('That value has a character a command cannot carry.');
    }
    const existing = input.id
      ? this.find(this.cache.secrets, caller, input.id, 'key')
      : /* The same name again is an edit: a new value for it, not a second row. */
        this.cache.secrets.find((s) => this.belongs(s, owner) && s.name === named.name);
    if (existing && existing.name !== named.name && this.cache.secrets.some((s) => s.id !== existing.id && this.belongs(s, owner) && s.name === named.name)) {
      throw new ProtocolError(ErrorCodes.CONFLICT, `You already have a key called ${named.name}.`);
    }
    if (!existing && !value) throw bad('Paste the value.');
    if (!existing && this.cache.secrets.length >= MAX_EACH) throw new ProtocolError(ErrorCodes.CONFLICT, `This computer keeps at most ${MAX_EACH} keys.`);

    const id = existing?.id ?? newId('sec');
    const secret = value ?? (existing ? (await this.read(ref.secret(existing.id))).value : undefined);
    if (!secret) throw new ProtocolError(ErrorCodes.CONFLICT, 'The saved value for this key cannot be read any more. Paste it again.');
    await this.write(ref.secret(id), { value: secret });

    const now = nowIso();
    const agents = Array.isArray(input.agents) ? [...new Set(input.agents.filter((a) => typeof a === 'string'))] : (existing?.agents ?? []);
    const next: StoredSecret = {
      id,
      name: named.name,
      description: input.description !== undefined ? oneLine(input.description, MAX_SECRET_DESCRIPTION) : (existing?.description ?? ''),
      whereFrom: input.whereFrom !== undefined ? oneLine(input.whereFrom, MAX_WHERE) || null : (existing?.whereFrom ?? null),
      agents,
      /* A new value is a new thing to have used: every agent's first use shows again. */
      usedBy: value ? [] : (existing?.usedBy ?? []).filter((a) => agents.includes(a)),
      allCommands: input.allCommands !== undefined ? input.allCommands === true : existing?.allCommands === true,
      connectors: Array.isArray(input.connectors)
        ? [...new Set(input.connectors.filter((c) => typeof c === 'string' && /^[a-z0-9_-]{1,64}$/i.test(c)))]
        : [...(existing?.connectors ?? [])],
      owner: existing?.owner ?? owner,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    this.cache = { ...this.cache, secrets: [...this.cache.secrets.filter((s) => s.id !== id), next] };
    try {
      this.persist();
    } catch (err) {
      if (!existing) await this.vault.remove(ref.secret(id));
      throw err;
    }
    log().info('credentials', existing ? 'a saved key changed' : 'a key was saved', { name: next.name });
    return secretView(next);
  }

  removeSecret(caller: Caller | null | undefined, id: Id): Promise<boolean> {
    return this.serial(async () => {
      const s = this.find(this.cache.secrets, caller, id, 'key');
      await this.vault.remove(ref.secret(s.id));
      this.cache = { ...this.cache, secrets: this.cache.secrets.filter((x) => x.id !== s.id) };
      this.persist();
      log().info('credentials', 'a saved key was removed', { name: s.name });
      return true;
    });
  }

  async revealSecret(caller: Caller | null | undefined, id: Id): Promise<string> {
    const s = this.find(this.cache.secrets, caller, id, 'key');
    const value = (await this.read(ref.secret(s.id))).value;
    if (!value) throw new ProtocolError(ErrorCodes.CONFLICT, 'The saved value for this key cannot be read. Paste it again.');
    return value;
  }

  /** Let one agent use a key, or stop it. */
  grant(id: Id, botId: Id, on = true): void {
    const s = this.cache.secrets.find((x) => x.id === id);
    if (!s) return;
    const has = s.agents.includes(botId);
    if (on === has) return;
    s.agents = on ? [...s.agents, botId] : s.agents.filter((a) => a !== botId);
    if (!on) s.usedBy = s.usedBy.filter((a) => a !== botId);
    s.updatedAt = nowIso();
    this.persist();
  }

  /** The keys an agent may use in this run: names and descriptions, for `list_secrets` and the prompt. */
  secretsForRun(run: CredentialRun): SavedSecret[] {
    return this.cache.secrets.filter((s) => this.belongs(s, run.startedBy) && s.agents.includes(run.botId)).map(secretView);
  }

  /** Every key this run's person has, granted or not: `list_secrets` says which are not yet this agent's. */
  ownedForRun(run: Pick<CredentialRun, 'startedBy'>): SavedSecret[] {
    return this.cache.secrets.filter((s) => this.belongs(s, run.startedBy)).map(secretView);
  }

  /**
   * The environment a command or a connector of this agent gets: name ->
   * value, for the keys granted to it. Read at execution, never earlier.
   */
  async envFor(run: CredentialRun, only?: readonly string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    /* Which keys, decided now: the list as it is at the call, not as it is after the first read comes back. */
    for (const s of [...this.cache.secrets]) {
      if (!this.belongs(s, run.startedBy) || !s.agents.includes(run.botId)) continue;
      if (only && !only.includes(s.name)) continue;
      const value = (await this.read(ref.secret(s.id))).value;
      if (value) out[s.name] = value;
    }
    return out;
  }

  /**
   * The keys one command gets: the granted keys it names, and any the person
   * set for every command. Nothing else is in its environment.
   */
  keysForCommand(run: CredentialRun, command: string): string[] {
    const mine = this.secretsForRun(run);
    const named = secretsInCommand(command, mine.map((s) => s.name));
    return mine.filter((s) => named.includes(s.name) || s.allCommands).map((s) => s.name);
  }

  /** The granted keys with the connectors each may go to (`withKeyEnv`). Values read now. */
  async connectorKeys(run: CredentialRun): Promise<ConnectorKey[]> {
    const out: ConnectorKey[] = [];
    for (const s of [...this.cache.secrets]) {
      if (!this.belongs(s, run.startedBy) || !s.agents.includes(run.botId)) continue;
      const value = (await this.read(ref.secret(s.id))).value;
      if (value) out.push({ name: s.name, value, connectors: s.connectors ?? [] });
    }
    return out;
  }

  /** What a session's connectors were opened with, for the session key: whose, and which version of each key. */
  keysFingerprint(run: CredentialRun): string {
    const mine = this.cache.secrets.filter((s) => this.belongs(s, run.startedBy) && s.agents.includes(run.botId));
    return `${run.startedBy ?? ''}:${mine.map((s) => `${s.id}@${s.updatedAt}`).sort().join(',')}`;
  }

  /** Of these key names, the ones this agent has never used: its first use shows on the command's card. */
  firstUse(run: CredentialRun, names: readonly string[]): string[] {
    return this.secretsForRun(run)
      .filter((s) => names.includes(s.name) && !s.usedBy.includes(run.botId))
      .map((s) => s.name);
  }

  /** These keys were in a command or a connector this agent ran. */
  markUsed(run: CredentialRun, names: readonly string[]): void {
    let changed = false;
    const now = nowIso();
    for (const s of this.cache.secrets) {
      if (!names.includes(s.name) || !this.belongs(s, run.startedBy) || !s.agents.includes(run.botId)) continue;
      if (!s.usedBy.includes(run.botId)) s.usedBy = [...s.usedBy, run.botId];
      s.lastUsedAt = now;
      changed = true;
    }
    if (!changed) return;
    try {
      this.persist();
    } catch (err) {
      log().warn('credentials', 'could not note that a key was used', { err });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Cards                                                             */
  /* ---------------------------------------------------------------- */

  listCards(caller?: Caller | null): SavedCard[] {
    const name = caller?.name ?? null;
    return this.cache.cards
      .filter((c) => this.belongs(c, name))
      .sort((a, b) => a.nickname.localeCompare(b.nickname))
      .map(cardView);
  }

  saveCard(caller: Caller | null | undefined, input: CardInput): Promise<SavedCard> {
    return this.serial(() => this.saveCardNow(caller, input));
  }

  /** `saveCard`, for a caller already inside the queue (`submit`). */
  private async saveCardNow(caller: Caller | null | undefined, input: CardInput): Promise<SavedCard> {
    const owner = caller?.name ?? null;
    const existing = input?.id ? this.find(this.cache.cards, caller, input.id, 'card') : undefined;
    const number = digitsOnly(String(input?.number ?? ''));
    if (!existing || number) {
      if (!number) throw bad('Type the card number.');
      if (!luhnValid(number)) throw bad('That card number is not right. Check the digits.');
    }
    const prior = existing ? await this.read(ref.card(existing.id)) : {};
    let expMonth = existing?.expMonth ?? 0;
    let expYear = existing?.expYear ?? 0;
    if (input.expiry !== undefined && String(input.expiry).trim()) {
      const e = parseExpiry(String(input.expiry));
      if (!e.ok) throw bad(e.reason);
      expMonth = e.month;
      expYear = e.year;
    } else if (!existing) {
      throw bad('Type the expiry date as MM/YY.');
    }
    const brand = number ? cardBrand(number) : existing!.brand;
    const last4 = number ? lastFour(number) : existing!.last4;
    const cardholder = input.cardholder !== undefined ? oneLine(input.cardholder, MAX_CARDHOLDER) : (prior.cardholder ?? '');
    const postcode = input.postcode !== undefined ? oneLine(input.postcode, MAX_POSTCODE) : (prior.postcode ?? '');
    const nickname = oneLine(input.nickname, MAX_NICKNAME) || existing?.nickname || `${brand === 'card' ? 'Card' : brand[0]!.toUpperCase() + brand.slice(1)} ${last4}`;
    if (!existing && this.cache.cards.length >= MAX_EACH) throw new ProtocolError(ErrorCodes.CONFLICT, `This computer keeps at most ${MAX_EACH} cards.`);
    const fullNumber = number || prior.number;
    if (!fullNumber) throw new ProtocolError(ErrorCodes.CONFLICT, 'The saved number for this card cannot be read any more. Type it again.');

    const id = existing?.id ?? newId('crd');
    /* No CVC, ever: there is no field for one here, and nothing else writes this ref. */
    await this.write(ref.card(id), { number: fullNumber, cardholder, postcode });
    const now = nowIso();
    const next: StoredCard = {
      id,
      nickname,
      brand,
      last4,
      expMonth,
      expYear,
      owner: existing?.owner ?? owner,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    this.cache = { ...this.cache, cards: [...this.cache.cards.filter((c) => c.id !== id), next] };
    try {
      this.persist();
    } catch (err) {
      if (!existing) await this.vault.remove(ref.card(id));
      throw err;
    }
    log().info('credentials', existing ? 'a saved card changed' : 'a card was saved', { last4 });
    return cardView(next);
  }

  removeCard(caller: Caller | null | undefined, id: Id): Promise<boolean> {
    return this.serial(async () => {
      const c = this.find(this.cache.cards, caller, id, 'card');
      await this.vault.remove(ref.card(c.id));
      this.cache = { ...this.cache, cards: this.cache.cards.filter((x) => x.id !== c.id) };
      this.persist();
      log().info('credentials', 'a saved card was removed', { last4: c.last4 });
      return true;
    });
  }

  async revealCard(caller: Caller | null | undefined, id: Id): Promise<{ number: string; cardholder: string; postcode: string }> {
    const c = this.find(this.cache.cards, caller, id, 'card');
    const r = await this.read(ref.card(c.id));
    if (!r.number) throw new ProtocolError(ErrorCodes.CONFLICT, 'The saved number for this card cannot be read. Type it again.');
    return { number: r.number, cardholder: r.cardholder ?? '', postcode: r.postcode ?? '' };
  }

  cardsForRun(run: Pick<CredentialRun, 'startedBy'>): SavedCard[] {
    return this.cache.cards.filter((c) => this.belongs(c, run.startedBy)).map(cardView);
  }

  usableCard(id: Id, run: Pick<CredentialRun, 'startedBy'>): SavedCard | null {
    const c = this.cache.cards.find((x) => x.id === id);
    return c && this.belongs(c, run.startedBy) ? cardView(c) : null;
  }

  /** The card's details, for the one call that sends them to the browser. */
  async cardSecret(id: Id): Promise<CardSecret | null> {
    const c = this.cache.cards.find((x) => x.id === id);
    if (!c) return null;
    const r = await this.read(ref.card(id));
    if (!r.number) return null;
    return { number: r.number, cardholder: r.cardholder ?? '', postcode: r.postcode ?? '', expMonth: c.expMonth, expYear: c.expYear };
  }

  /* ---------------------------------------------------------------- */
  /* Bank accounts                                                     */
  /* ---------------------------------------------------------------- */

  listBanks(caller?: Caller | null): SavedBankAccount[] {
    const name = caller?.name ?? null;
    return this.cache.banks
      .filter((b) => this.belongs(b, name))
      .sort((a, b) => a.nickname.localeCompare(b.nickname))
      .map(bankView);
  }

  saveBank(caller: Caller | null | undefined, input: BankInput): Promise<SavedBankAccount> {
    return this.serial(() => this.saveBankNow(caller, input));
  }

  /** `saveBank`, for a caller already inside the queue (`submit`). */
  private async saveBankNow(caller: Caller | null | undefined, input: BankInput): Promise<SavedBankAccount> {
    const owner = caller?.name ?? null;
    const existing = input?.id ? this.find(this.cache.banks, caller, input.id, 'bank account') : undefined;
    const prior = existing ? await this.read(ref.bank(existing.id)) : {};
    const pick = (key: 'holder' | 'routing' | 'account' | 'iban' | 'swift', max: number): string => {
      const given = (input as unknown as Record<string, unknown>)[key];
      return typeof given === 'string' && given.trim() ? given.replace(/\s+/g, key === 'holder' ? ' ' : '').trim().slice(0, max) : (prior[key] ?? '');
    };
    const holder = pick('holder', MAX_CARDHOLDER);
    const routing = digitsOnly(pick('routing', 20));
    const account = digitsOnly(pick('account', 34));
    const iban = pick('iban', 34).toUpperCase();
    const swift = pick('swift', 11).toUpperCase();
    if (!holder) throw bad('Type the account holder’s name.');
    if (!iban && !(routing && account)) throw bad('Type the routing number or sort code and the account number, or an IBAN.');
    if (routing && !routingOk(routing)) throw bad('That routing number or sort code is not right. A US routing number has 9 digits; a UK sort code has 6.');
    if (account && (account.length < 4 || account.length > 17)) throw bad('That account number is not right. Check the digits.');
    if (iban && !ibanValid(iban)) throw bad('That IBAN is not right. Check it against your bank’s.');
    if (swift && !SWIFT_RE.test(swift)) throw bad('A SWIFT or BIC code has 8 or 11 letters and digits.');
    if (!existing && this.cache.banks.length >= MAX_EACH) throw new ProtocolError(ErrorCodes.CONFLICT, `This computer keeps at most ${MAX_EACH} bank accounts.`);
    const last4 = lastFour(account || iban);
    const nickname = oneLine(input.nickname, MAX_NICKNAME) || existing?.nickname || `Account ${last4}`;

    const id = existing?.id ?? newId('bnk');
    await this.write(ref.bank(id), { holder, routing, account, iban, swift });
    const now = nowIso();
    const next: StoredBank = {
      id,
      nickname,
      last4,
      hasIban: iban !== '',
      owner: existing?.owner ?? owner,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: existing?.lastUsedAt ?? null,
    };
    this.cache = { ...this.cache, banks: [...this.cache.banks.filter((b) => b.id !== id), next] };
    try {
      this.persist();
    } catch (err) {
      if (!existing) await this.vault.remove(ref.bank(id));
      throw err;
    }
    log().info('credentials', existing ? 'a saved bank account changed' : 'a bank account was saved', { last4 });
    return bankView(next);
  }

  removeBank(caller: Caller | null | undefined, id: Id): Promise<boolean> {
    return this.serial(async () => {
      const b = this.find(this.cache.banks, caller, id, 'bank account');
      await this.vault.remove(ref.bank(b.id));
      this.cache = { ...this.cache, banks: this.cache.banks.filter((x) => x.id !== b.id) };
      this.persist();
      log().info('credentials', 'a saved bank account was removed', { last4: b.last4 });
      return true;
    });
  }

  async revealBank(caller: Caller | null | undefined, id: Id): Promise<BankSecret> {
    const b = this.find(this.cache.banks, caller, id, 'bank account');
    const r = await this.read(ref.bank(b.id));
    return { holder: r.holder ?? '', routing: r.routing ?? '', account: r.account ?? '', iban: r.iban ?? '', swift: r.swift ?? '' };
  }

  banksForRun(run: Pick<CredentialRun, 'startedBy'>): SavedBankAccount[] {
    return this.cache.banks.filter((b) => this.belongs(b, run.startedBy)).map(bankView);
  }

  usableBank(id: Id, run: Pick<CredentialRun, 'startedBy'>): SavedBankAccount | null {
    const b = this.cache.banks.find((x) => x.id === id);
    return b && this.belongs(b, run.startedBy) ? bankView(b) : null;
  }

  async bankSecret(id: Id): Promise<BankSecret | null> {
    if (!this.cache.banks.some((x) => x.id === id)) return null;
    const r = await this.read(ref.bank(id));
    if (!r.holder) return null;
    return { holder: r.holder, routing: r.routing ?? '', account: r.account ?? '', iban: r.iban ?? '', swift: r.swift ?? '' };
  }

  /** A card or account was just filled into a page. */
  touchMethod(kind: 'card' | 'bank', id: Id): void {
    const list: Array<{ id: Id; lastUsedAt: string | null }> = kind === 'card' ? this.cache.cards : this.cache.banks;
    const item = list.find((x) => x.id === id);
    if (!item) return;
    item.lastUsedAt = nowIso();
    try {
      this.persist();
    } catch (err) {
      log().warn('credentials', 'could not note when a card or account was last used', { err });
    }
  }

  /* ---------------------------------------------------------------- */
  /* The security code, for one fill                                   */
  /* ---------------------------------------------------------------- */

  /**
   * Typed on one approval card, sent just before Approve. Memory only, and
   * kept by that approval: a code typed on a card that was then denied is
   * never used by a later one. Not registered for redaction: three digits
   * would blank "HTTP 200" everywhere. The browser masks it during its fill.
   */
  holdCvc(approvalId: Id, botId: Id, target: string, cvc: string): void {
    const code = digitsOnly(cvc);
    if (code.length < 3 || code.length > 4) throw bad('A security code has 3 or 4 digits.');
    this.dropCvc(approvalId);
    const timer = setTimeout(() => this.dropCvc(approvalId), CVC_TTL_MS);
    timer.unref?.();
    this.cvcs.set(approvalId, { cvc: code, botId, target, timer });
  }

  /**
   * The approval was answered. A yes makes it THE fill for its agent and card:
   * only its own code (if it has one) can be taken, every other code for that
   * agent and card is forgotten, and an armed code whose fill never runs is
   * gone in a minute. A no forgets its code.
   */
  settleCvc(approvalId: Id, approved: boolean, owner?: { botId: Id; target: string }): void {
    const held = this.cvcs.get(approvalId);
    if (!approved) {
      this.dropCvc(approvalId);
      return;
    }
    const who = owner ?? (held ? { botId: held.botId, target: held.target } : null);
    if (!who) return;
    const key = `${who.botId}\u0000${who.target}`;
    for (const [id, other] of [...this.cvcs]) if (id !== approvalId && other.botId === who.botId && other.target === who.target) this.dropCvc(id);
    this.currentFill.set(key, approvalId);
    if (held) {
      clearTimeout(held.timer);
      held.timer = setTimeout(() => this.dropCvc(approvalId), ARMED_TTL_MS);
      held.timer.unref?.();
    }
  }

  dropCvc(approvalId: Id): void {
    const held = this.cvcs.get(approvalId);
    if (!held) return;
    clearTimeout(held.timer);
    this.cvcs.delete(approvalId);
  }

  /** The code for the fill now running: only the approval last said yes to for this agent and card, once. */
  takeCvc(botId: Id, target: string): string | null {
    const key = `${botId}\u0000${target}`;
    const id = this.currentFill.get(key);
    this.currentFill.delete(key);
    if (!id) return null;
    const held = this.cvcs.get(id);
    if (!held) return null;
    this.dropCvc(id);
    return held.cvc;
  }

  /* ---------------------------------------------------------------- */
  /* The secure form                                                   */
  /* ---------------------------------------------------------------- */

  /** The requests waiting on this caller: on a shared server, only runs they started. */
  requests(caller?: Caller | null): SecureRequest[] {
    const name = caller?.name ?? null;
    return [...this.pending.values()]
      .filter((p) => !this.shared() || caller === undefined || samePerson(p.startedBy, name))
      .map((p) => p.request)
      .sort((a, b) => (a.at < b.at ? -1 : 1));
  }

  /**
   * Every window hears this. On a shared server it carries nothing, and each
   * window asks `secure.requests` for its own (as `credentials.changed`).
   */
  private announce(): void {
    this.bus.emit('secure.requests', { requests: this.shared() ? [] : this.requests() });
  }

  /**
   * Whether this run already asked for this need. One card per need per run:
   * asking again after "Not now" would be nagging, and a loop that asks
   * forever would be worse.
   */
  alreadyAsked(runId: Id, kind: SecureRequestKind, name: string | null): boolean {
    return this.asked.get(runId)?.has(`${kind}:${name ?? ''}`) === true;
  }

  ask(input: {
    kind: SecureRequestKind;
    botId: Id;
    runId: Id;
    threadId: Id;
    name: string | null;
    reason: string;
    whereFrom: string | null;
    startedBy: string | null;
  }): Promise<SecureRequestOutcome> {
    const now = Date.now();
    const key = `${input.kind}:${input.name ?? ''}`;
    const seen = this.asked.get(input.runId) ?? new Set<string>();
    seen.add(key);
    this.asked.set(input.runId, seen);
    if (this.asked.size > 1000) this.asked.delete(this.asked.keys().next().value!);
    const request: SecureRequest = {
      id: newId('scq'),
      kind: input.kind,
      botId: input.botId,
      runId: input.runId,
      threadId: input.threadId,
      name: input.name,
      reason: input.reason.slice(0, MAX_REASON),
      whereFrom: input.whereFrom ? input.whereFrom.slice(0, MAX_WHERE) : null,
      at: new Date(now).toISOString(),
      expiresAt: new Date(now + this.ttlMs).toISOString(),
    };
    return new Promise<SecureRequestOutcome>((resolve) => {
      const p: Pending = {
        request,
        startedBy: input.startedBy,
        timer: setTimeout(() => p.finish({ outcome: 'expired' }), this.ttlMs),
        finish: (outcome) => {
          if (this.pending.get(request.id) !== p) return;
          if (p.held && outcome.outcome !== 'saved') {
            p.held.later ??= outcome;
            return;
          }
          clearTimeout(p.timer);
          this.pending.delete(request.id);
          this.announce();
          resolve(outcome);
        },
      };
      this.pending.set(request.id, p);
      this.announce();
    });
  }

  private waiting(caller: Caller | null | undefined, requestId: Id): Pending {
    const p = this.pending.get(requestId);
    if (!p) throw new ProtocolError(ErrorCodes.CONFLICT, 'That request has ended: the agent stopped waiting for it.');
    if (caller) {
      const refusal = approveRefusal(p.startedBy, caller);
      if (refusal) throw new ProtocolError(ErrorCodes.FORBIDDEN, refusal.replace('approve this', 'save this for the run'));
    }
    return p;
  }

  /** The secure form, filled: saved to the vault, and the waiting agent told the name (or nickname and last 4). */
  submit(caller: Caller | null | undefined, input: SecureSubmit): Promise<boolean> {
    /* In the queue from the first line: the same form sent twice finds, the second time, no request waiting. */
    const held = this.hold(String(input?.requestId ?? ''));
    return this.serial(async () => {
      try {
        return await this.submitNow(caller, input, this.waiting(caller, String(input?.requestId ?? '')));
      } catch (err) {
        if (held) this.release(held);
        throw err;
      }
    });
  }

  private async submitNow(caller: Caller | null | undefined, input: SecureSubmit, p: Pending): Promise<boolean> {
    const kind = p.request.kind;
    if (kind === 'secret') {
      if (!input.secret) throw bad('Paste the value.');
      const wanted = input.secret.name || p.request.name || '';
      const named = normalizeSecretName(wanted);
      /* Saved from this agent's request: this agent may use it. A key saved again keeps the agents it had. */
      const before = named.ok ? this.listSecrets(caller).find((s) => s.name === named.name) : undefined;
      if (input.secret.useSaved === true) {
        if (!before) throw new ProtocolError(ErrorCodes.NOT_FOUND, `No key called ${named.ok ? named.name : wanted} is saved. Paste its value instead.`);
        this.grant(before.id, p.request.botId, true);
        p.finish({ outcome: 'saved', kind: 'secret', secret: { id: before.id, name: before.name } });
        return true;
      }
      if (typeof input.secret.value !== 'string' || !input.secret.value) throw bad('Paste the value.');
      const saved = await this.saveSecretNow(caller, {
        name: wanted,
        value: input.secret.value,
        description: input.secret.description ?? p.request.reason,
        whereFrom: p.request.whereFrom,
        agents: [...new Set([...(before?.agents ?? []), p.request.botId])],
      });
      p.finish({ outcome: 'saved', kind: 'secret', secret: { id: saved.id, name: saved.name } });
      return true;
    }
    if (kind === 'card') {
      if (!input.card) throw bad('Type the card details.');
      const { id: _drop, ...card } = input.card;
      const saved = await this.saveCardNow(caller, card);
      p.finish({ outcome: 'saved', kind: 'card', card: { id: saved.id, nickname: saved.nickname, brand: saved.brand, last4: saved.last4 } });
      return true;
    }
    if (!input.bank) throw bad('Type the account details.');
    const { id: _drop, ...bank } = input.bank;
    const saved = await this.saveBankNow(caller, bank);
    p.finish({ outcome: 'saved', kind: 'bank', bank: { id: saved.id, nickname: saved.nickname, last4: saved.last4 } });
    return true;

  }

  /**
   * Mark a request as having a save under way, from the moment the form is
   * sent, before the queue is entered: a skip in the same instant comes after
   * the form, and waits for it. Null when another send already holds it.
   */
  private hold(requestId: Id): Pending | null {
    const p = this.pending.get(requestId);
    if (!p || p.held) return null;
    p.held = { later: null };
    return p;
  }

  /** The form's save failed: the request waits again, unless it was skipped, cancelled or timed out meanwhile. */
  private release(p: Pending): void {
    const later = p.held?.later ?? null;
    delete p.held;
    if (later) p.finish(later);
  }

  skip(caller: Caller | null | undefined, requestId: Id): boolean {
    const p = this.pending.get(requestId);
    if (!p) return false;
    this.waiting(caller, requestId);
    p.finish({ outcome: 'skipped' });
    return true;
  }

  /** The run ended without an answer. */
  cancel(runId: Id): void {
    for (const p of [...this.pending.values()]) if (p.request.runId === runId) p.finish({ outcome: 'cancelled' });
  }
}
