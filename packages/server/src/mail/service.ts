/**
 * The person's own mail: their accounts, and what is in them.
 *
 * Mail lives on its server. An account's address and servers are kept in
 * `me/mail.json`; its password is in the vault and leaves it only to log in.
 * Messages are read when somebody looks, held in memory for as long as that
 * takes, and never written to this computer.
 *
 * Two connections an account: one does what the window asks and closes when
 * nobody has asked for a while; the other sits in the inbox and hears about
 * new mail (IDLE). A refused password stops both until there is a new one,
 * because a provider locks an account that is knocked on over and over.
 */

import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FetchMessageObject, ListResponse, MessageAddressObject, MessageStructureObject, SearchObject } from 'imapflow';
import addressparser from 'nodemailer/lib/addressparser/index.js';
import {
  ErrorCodes,
  MAIL_FILES_MAX,
  MAIL_PRESETS,
  mailKindOfHost,
  MICROSOFT_MAIL,
  ProtocolError,
  isMicrosoftMail,
  type MailAccount,
  type MailAccountInput,
  type MailAddress,
  type MailBoxId,
  type MailFolders,
  type MailKind,
  type MailMessage,
  type MailOutgoing,
  type MailPage,
  type MailRow,
  type MailServer,
  type MailThread,
} from '@harness/core';
import { log } from '../logger.js';
import { downloadMedia, type DownloadOptions } from '../media.js';
import { rememberExactSecretForRedaction, writeFileAtomic, type SecretVault } from '../vault.js';
import { cleanHtml, partOf, partsOf, plainOf, previewOf, rootOf, safeFileName, wordsAreEnough, wordsOf } from './message.js';
import { checkedServer, composed, isRefusedLogin, mailTrouble, neverReached, realWire, type ImapClient, type MailLogin, type MailWire } from './wire.js';

interface Saved {
  id: string;
  kind: MailKind;
  name: string;
  address: string;
  user: string;
  imap: MailServer;
  smtp: MailServer;
}

interface Live {
  client: ImapClient | null;
  opening: Promise<ImapClient> | null;
  quiet: ReturnType<typeof setTimeout> | null;
  watch: ImapClient | null;
  retry: ReturnType<typeof setTimeout> | null;
  tries: number;
  folders: { at: number; list: ListResponse[] } | null;
  state: MailAccount['state'];
  message: string | null;
  told: ReturnType<typeof setTimeout> | null;
}

export interface MailServiceOptions {
  /** `me/mail.json`. */
  file: string;
  vault: SecretVault;
  changed: (accountId: string) => void;
  wire?: MailWire;
  downloads?: string;
  /** How pictures are fetched; tests reach a local server. */
  pictures?: DownloadOptions;
  /** Off in tests that count connections. */
  watch?: boolean;
  /** Something new is in an inbox: the rules look at it (mail/desk.ts). */
  arrived?: (accountId: string) => void;
  /** An email that was waiting for the internet was refused when it got there. It is in Drafts. */
  returned?: (subject: string, why: string) => void;
}

/** An email that waits for the internet. Kept on this computer, because there is nowhere else to keep it. */
interface Waiting {
  id: string;
  accountId: string;
  at: string;
  message: MailOutgoing;
}

/** One email, as far as a rule needs to know it. */
export interface MailFacts {
  row: MailRow;
  uid: number;
  messageId: string;
  inReplyTo: string;
  /** It says how to stop getting it, which is what makes a newsletter one. */
  news: boolean;
  /** The person wrote it. */
  mine: boolean;
  /** Its own words, without what it answers. */
  text: string;
  files: string[];
  /** What a guest's calendar app sent with it. */
  calendar: string | null;
}

const PAGE = 40;
const FOUND_MAX = 60;
const THREAD_MAX = 60;
const WORDS_MAX = 2 * 1024 * 1024;
const SAVE_MAX = 200 * 1024 * 1024;
const PICTURES_MAX = 12 * 1024 * 1024;
const QUIET_MS = 3 * 60_000;
const FACT_WORDS = 8 * 1024;
const OUT = 'out:';
const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const GONE = 'That email isn’t there any more. Something else may have moved it';
const ADDRESS = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+\.[^\s@<>"(),;:]+$|^[^\s@<>"(),;:]+@localhost$/;

/** The account's server can't be reached. Unlike a refusal, waiting helps. */
class OutOfReach extends ProtocolError {}

/** Where a message is: its number, the numbering it belongs to, and its folder. */
const idOf = (uid: number, validity: bigint | number | string, path: string): string => `${uid}.${validity}.${path}`;
function placeOf(id: string): { uid: number; validity: string; path: string } {
  const m = /^(\d{1,12})\.(\d{1,20})\.(.{1,500})$/s.exec(typeof id === 'string' ? id : '');
  if (!m) throw bad('That is not an email here.');
  return { uid: Number(m[1]), validity: m[2]!, path: m[3]! };
}

const person = (a: MessageAddressObject | undefined): MailAddress => ({ name: a?.name?.trim() ?? '', address: a?.address?.trim() ?? '' });
const people = (list: MessageAddressObject[] | undefined): MailAddress[] => (list ?? []).filter((a) => a.address).map(person);
const when = (m: FetchMessageObject): string => new Date(m.envelope?.date ?? m.internalDate ?? 0).toISOString();
const headerOf = (raw: Buffer | undefined, name: string): string => {
  const text = (raw?.toString('utf8') ?? '').replace(/\r?\n[ \t]+/g, ' ');
  return new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(text)?.[1]?.trim() ?? '';
};

/** Who it goes to, from what was typed. Refuses what is not an address by name. */
export function addressesIn(typed: string | undefined, what: string): Array<{ name: string; address: string }> {
  const out: Array<{ name: string; address: string }> = [];
  if (!typed?.trim()) return out;
  for (const a of addressparser(typed, { flatten: true }) as Array<{ name: string; address: string }>) {
    if (!a.address && !a.name) continue;
    if (!ADDRESS.test(a.address)) throw bad(`“${(a.address || a.name).slice(0, 80)}” in ${what} isn’t an email address`);
    out.push({ name: a.name, address: a.address });
  }
  if (out.length > 100) throw bad('That is more than 100 people. Send it in smaller groups');
  return out;
}

export class MailService {
  private saved: Saved[] = [];
  private readonly live = new Map<string, Live>();
  private readonly wire: MailWire;
  private readonly previews = new Map<string, string>();
  private stopped = false;
  /** The file would not open. It is left as it is. */
  private broken = false;
  private readonly facts = new Map<string, Omit<MailFacts, 'row' | 'uid'>>();
  private readonly met = new Map<string, { at: number; people: MailAddress[] }>();
  private waiting: Waiting[] = [];
  private flushing: Promise<void> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private opened: Promise<string> | null = null;

  constructor(private readonly opts: MailServiceOptions) {
    this.wire = opts.wire ?? realWire;
    try {
      if (existsSync(this.outboxFile())) this.waiting = (JSON.parse(readFileSync(this.outboxFile(), 'utf8')) as { waiting?: Waiting[] }).waiting ?? [];
    } catch (err) {
      log().warn('mail', 'the emails waiting to be sent could not be read', { err });
    }
    try {
      if (existsSync(opts.file)) {
        const got = JSON.parse(readFileSync(opts.file, 'utf8')) as { accounts?: Saved[] };
        this.saved = Array.isArray(got.accounts) ? got.accounts.filter((a) => a?.id && a.address && a.imap && a.smtp) : [];
      }
    } catch (err) {
      this.broken = true;
      log().warn('mail', 'the list of mail accounts could not be read', { err });
    }
  }

  /** Begin listening for new mail in every account. */
  start(): void {
    if (this.opts.watch === false) return;
    let ticks = 0;
    this.flushTimer = setInterval(() => {
      void this.flush();
      // Not every server says when something comes, and a dropped line says nothing at all.
      if (++ticks % 5 === 0) for (const a of this.saved) if (this.liveOf(a.id).state === 'on') this.opts.arrived?.(a.id);
    }, 60_000);
    this.flushTimer.unref();
    void this.flush();
    for (const a of this.saved) void this.listen(a);
  }

  stop(): void {
    this.stopped = true;
    if (this.flushTimer) clearInterval(this.flushTimer);
    void this.opened?.then((dir) => rm(dir, { recursive: true, force: true })).catch(() => undefined);
    for (const id of [...this.live.keys()]) this.drop(id);
  }

  /* ---------------- accounts ---------------- */

  accounts(): MailAccount[] {
    return this.saved.map((a) => this.view(a));
  }

  async test(input: MailAccountInput): Promise<{ ok: true }> {
    await this.tryLogin(this.checked(input), input.password);
    return { ok: true };
  }

  async add(input: MailAccountInput): Promise<MailAccount> {
    const draft = this.checked(input);
    if (this.saved.some((a) => a.address.toLowerCase() === draft.address.toLowerCase())) throw new ProtocolError(ErrorCodes.CONFLICT, `${draft.address} is already here.`);
    const user = await this.tryLogin(draft, input.password);
    const account: Saved = { ...draft, user, id: randomUUID() };
    await this.opts.vault.put(ref(account.id), { password: secret(input.password) });
    this.saved = [...this.saved, account];
    this.save();
    if (this.opts.watch !== false) void this.listen(account);
    this.opts.changed(account.id);
    return this.view(account);
  }

  async password(accountId: string, password: string): Promise<MailAccount> {
    const account = this.find(accountId);
    await this.tryLogin(account, password);
    await this.opts.vault.put(ref(account.id), { password: secret(password) });
    this.drop(account.id);
    if (this.opts.watch !== false) void this.listen(account);
    this.opts.changed(account.id);
    return this.view(account);
  }

  async remove(accountId: string): Promise<void> {
    const account = this.find(accountId);
    this.drop(account.id);
    this.saved = this.saved.filter((a) => a.id !== account.id);
    this.save();
    await this.opts.vault.remove(ref(account.id));
    this.opts.changed(account.id);
  }

  private find(id: string): Saved {
    const a = this.saved.find((x) => x.id === id);
    if (!a) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That mail account isn’t here any more.');
    return a;
  }

  private view(a: Saved): MailAccount {
    const live = this.live.get(a.id);
    return { id: a.id, kind: a.kind, name: a.name, address: a.address, state: live?.state ?? 'on', message: live?.message ?? null };
  }

  private save(): void {
    if (this.broken) throw new ProtocolError(ErrorCodes.CONFLICT, 'The list of your mail accounts could not be read, so nothing was changed');
    writeFileAtomic(this.opts.file, `${JSON.stringify({ accounts: this.saved }, null, 2)}\n`);
  }

  private checked(input: MailAccountInput): Omit<Saved, 'id'> {
    const address = String(input?.address ?? '').trim();
    if (!ADDRESS.test(address)) throw bad('Type your whole email address, like dana@example.com');
    /* Somebody who typed a provider's own servers has that provider. */
    const asked: MailKind = input.kind in MAIL_PRESETS ? input.kind : 'other';
    const kind = asked === 'other' && !input.username?.trim() ? mailKindOfHost(input.imap?.host ?? '') : asked;
    if (isMicrosoftMail(address) || isMicrosoftMail(input.imap?.host ?? '')) throw bad(MICROSOFT_MAIL);
    if (!secret(input.password)) throw bad('Type the password for it');
    const preset = kind === 'other' ? null : MAIL_PRESETS[kind];
    // eslint-disable-next-line no-control-regex
    const name = String(input.name ?? '').replace(/[\u0000-\u001f<>"]/g, ' ').trim().slice(0, 100);
    return {
      kind,
      name,
      address,
      user: (kind === 'other' && input.username?.trim()) || address,
      imap: preset?.imap ?? checkedServer(input.imap, 'incoming'),
      smtp: preset?.smtp ?? checkedServer(input.smtp, 'outgoing'),
    };
  }

  /**
   * Both servers have to take the password before anything is kept. iCloud
   * reads mail under the name before the @ on some accounts and the whole
   * address on others, so the second is tried when the first is refused.
   */
  private async tryLogin(a: Omit<Saved, 'id'>, typed: string): Promise<string> {
    const password = secret(typed);
    const names = a.kind === 'icloud' && a.user.includes('@') ? [a.user, a.user.slice(0, a.user.indexOf('@'))] : [a.user];
    let user = '';
    for (const [i, name] of names.entries()) {
      const client = this.wire.imap(a.imap, { user: name, password });
      client.on('error', () => undefined);
      try {
        await client.connect();
        await client.logout().catch(() => undefined);
        user = name;
        break;
      } catch (err) {
        client.close();
        if (!isRefusedLogin(err)) throw new ProtocolError(ErrorCodes.CONFLICT, mailTrouble(err, a.imap, 'incoming'));
        if (i === names.length - 1) throw new ProtocolError(ErrorCodes.CONFLICT, refused(a.kind, a.imap.host));
      }
    }
    try {
      await this.wire.smtpCheck(a.smtp, { user: a.user, password });
    } catch (err) {
      throw new ProtocolError(ErrorCodes.CONFLICT, isRefusedLogin(err) ? `Your mail can be read, but ${a.smtp.host} didn’t take the password for sending` : mailTrouble(err, a.smtp, 'outgoing'));
    }
    return user;
  }

  /* ---------------- connections ---------------- */

  private liveOf(id: string): Live {
    let l = this.live.get(id);
    if (!l) {
      l = { client: null, opening: null, quiet: null, watch: null, retry: null, tries: 0, folders: null, state: 'on', message: null, told: null };
      this.live.set(id, l);
    }
    return l;
  }

  private drop(id: string): void {
    const l = this.live.get(id);
    this.live.delete(id);
    if (!l) return;
    for (const t of [l.quiet, l.retry, l.told]) if (t) clearTimeout(t);
    l.client?.close();
    l.watch?.close();
  }

  private async login(a: Saved): Promise<MailLogin> {
    const { password } = await this.opts.vault.get(ref(a.id));
    if (!password) throw new ProtocolError(ErrorCodes.CONFLICT, 'The password for this account isn’t on this computer. Type it again');
    rememberExactSecretForRedaction(password);
    return { user: a.user, password };
  }

  private setState(a: Saved, state: MailAccount['state'], message: string | null): void {
    const l = this.liveOf(a.id);
    if (l.state === state && l.message === message) return;
    const back = l.state === 'offline' && state === 'on';
    l.state = state;
    l.message = message;
    this.opts.changed(a.id);
    if (back) void this.flush();
  }

  private failed(a: Saved, err: unknown): ProtocolError {
    if (err instanceof ProtocolError) return err;
    if (isRefusedLogin(err)) {
      this.setState(a, 'password', refused(a.kind));
      return new ProtocolError(ErrorCodes.CONFLICT, refused(a.kind));
    }
    const words = mailTrouble(err, a.imap, 'incoming');
    this.setState(a, 'offline', words);
    return new OutOfReach(ErrorCodes.CONFLICT, words);
  }

  private async connected(a: Saved): Promise<ImapClient> {
    const l = this.liveOf(a.id);
    if (l.state === 'password') throw new ProtocolError(ErrorCodes.CONFLICT, l.message ?? refused(a.kind));
    if (l.client?.usable) return l.client;
    l.client = null;
    l.opening ??= (async () => {
      const client = this.wire.imap(a.imap, await this.login(a));
      client.on('error', () => undefined);
      client.on('close', () => {
        if (l.client === client) l.client = null;
      });
      try {
        await client.connect();
      } catch (err) {
        client.close();
        throw err;
      }
      l.client = client;
      this.setState(a, 'on', null);
      return client;
    })().finally(() => {
      l.opening = null;
    });
    return l.opening;
  }

  /** Do something on the account's connection. One that died in its sleep is opened once more. */
  private async on<T>(a: Saved, work: (client: ImapClient) => Promise<T>, again = true): Promise<T> {
    const l = this.liveOf(a.id);
    if (l.quiet) clearTimeout(l.quiet);
    let client: ImapClient | null = null;
    try {
      client = await this.connected(a);
      return await work(client);
    } catch (err) {
      if (err instanceof ProtocolError) throw err;
      if (again && client && !client.usable) return await this.on(a, work, false);
      if (client?.usable) {
        // The server said no to this one thing. The account is fine.
        log().warn('mail', 'the mail server refused a command', { code: (err as { code?: string }).code ?? null });
        throw new ProtocolError(ErrorCodes.CONFLICT, 'The mail server couldn’t do that');
      }
      throw this.failed(a, err);
    } finally {
      l.quiet = setTimeout(() => {
        const idle = l.client;
        l.client = null;
        void idle?.logout().catch(() => idle.close());
      }, QUIET_MS);
      l.quiet.unref();
    }
  }

  private async inFolder<T>(client: ImapClient, path: string, work: (validity: string) => Promise<T>): Promise<T> {
    const had = client.mailbox && client.mailbox.path === path;
    const lock = await client.getMailboxLock(path);
    try {
      // A folder that was open already is shown as it last was, until the server is given a turn to say what came since.
      if (had) await client.noop();
      const box = client.mailbox;
      return await work(box ? String(box.uidValidity) : '0');
    } finally {
      lock.release();
    }
  }

  /** Sit in the inbox and say when it changes. */
  private async listen(a: Saved): Promise<void> {
    const l = this.liveOf(a.id);
    if (this.stopped || l.watch || l.state === 'password' || !this.saved.includes(a)) return;
    const again = (): void => {
      if (this.stopped || this.live.get(a.id) !== l || l.retry) return;
      const wait = Math.min(5 * 60_000, 5_000 * 2 ** l.tries++);
      l.retry = setTimeout(() => {
        l.retry = null;
        void this.listen(a);
      }, wait);
      l.retry.unref();
    };
    let client: ImapClient | null = null;
    try {
      client = this.wire.imap(a.imap, await this.login(a), { watch: true });
      l.watch = client;
      const tell = (): void => this.tell(a);
      client.on('error', () => undefined);
      client.on('exists', () => {
        tell();
        this.opts.arrived?.(a.id);
      });
      client.on('expunge', tell);
      client.on('flags', tell);
      client.on('close', () => {
        if (l.watch !== client) return;
        l.watch = null;
        again();
      });
      await client.connect();
      await client.mailboxOpen('INBOX');
      if (l.tries > 0) this.tell(a);
      this.opts.arrived?.(a.id);
      l.tries = 0;
      this.setState(a, 'on', null);
    } catch (err) {
      client?.close();
      if (l.watch === client) l.watch = null;
      if (this.live.get(a.id) !== l) return;
      this.failed(a, err);
      if (!isRefusedLogin(err)) again();
    }
  }

  /** Ten arrivals in a second are one piece of news. */
  private tell(a: Saved): void {
    const l = this.liveOf(a.id);
    if (l.told) return;
    l.told = setTimeout(() => {
      l.told = null;
      this.opts.changed(a.id);
    }, 400);
    l.told.unref();
  }

  /* ---------------- folders ---------------- */

  private async folderList(a: Saved, client: ImapClient): Promise<ListResponse[]> {
    const l = this.liveOf(a.id);
    if (l.folders && Date.now() - l.folders.at < 60_000) return l.folders.list;
    const list = (await client.list()).filter((f) => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'));
    l.folders = { at: Date.now(), list };
    return list;
  }

  /** The server's own name for a mailbox, or null when it has none. */
  private async pathOf(a: Saved, client: ImapClient, box: MailBoxId): Promise<string | null> {
    if (box === 'inbox') return 'INBOX';
    const list = await this.folderList(a, client);
    const use = (s: string): string | null => list.find((f) => f.specialUse === s)?.path ?? null;
    if (box === 'archive') return use('\\Archive') ?? use('\\All') ?? null;
    return use({ flagged: '\\Flagged', drafts: '\\Drafts', sent: '\\Sent', trash: '\\Trash' }[box]);
  }

  private async pathOrMake(a: Saved, client: ImapClient, box: 'archive' | 'trash' | 'drafts' | 'sent'): Promise<string> {
    const had = await this.pathOf(a, client, box);
    if (had) return had;
    const name = { archive: 'Archive', trash: 'Trash', drafts: 'Drafts', sent: 'Sent' }[box];
    const list = await this.folderList(a, client);
    const same = list.find((f) => f.name.toLowerCase() === name.toLowerCase());
    if (same) return same.path;
    const made = await client.mailboxCreate(name);
    this.liveOf(a.id).folders = null;
    return made.path;
  }

  async folders(accountId: string): Promise<MailFolders> {
    const a = this.find(accountId);
    const waits = this.waiting.filter((w) => w.accountId === a.id).length;
    return this.on(a, async (client) => {
      const list = await this.folderList(a, client);
      const inbox = await client.status('INBOX', { unseen: true });
      const drafts = await this.pathOf(a, client, 'drafts');
      const held = drafts ? await client.status(drafts, { messages: true }) : false;
      const flagged = await this.inFolder(client, 'INBOX', async () => (await client.search({ flagged: true }, { uid: true })) || []);
      return {
        unread: (inbox && inbox.unseen) || 0,
        drafts: ((held && held.messages) || 0) + waits,
        flagged: flagged.length,
        others: list
          .filter((f) => !f.specialUse && f.path.toUpperCase() !== 'INBOX' && !/^\[(gmail|google mail)\]$/i.test(f.path) && !/^(archive|trash|drafts|sent)$/i.test(f.path))
          .map((f) => ({ path: f.path, name: f.name }))
          .slice(0, 60),
      };
    });
  }

  /* ---------------- reading ---------------- */

  async list(p: { accountId: string; box: string; unread?: boolean | undefined; query?: string | undefined; before?: string | undefined }): Promise<MailPage> {
    const a = this.find(p.accountId);
    const query = p.query?.trim().slice(0, 200);
    const waits = p.box === 'drafts' && !query && !p.before ? this.waiting.filter((w) => w.accountId === a.id).map((w) => this.waitingRow(a, w)) : [];
    const got = this.on(a, async (client): Promise<MailPage> => {
      if (query) return { rows: await this.search(a, client, query), next: null };
      const filter: SearchObject = p.unread ? { seen: false } : { all: true };
      if (p.box === 'flagged') {
        const paths = new Set<string>();
        const own = await this.pathOf(a, client, 'flagged');
        if (own) paths.add(own);
        else for (const b of ['inbox', 'archive', 'sent'] as const) paths.add((await this.pathOf(a, client, b)) ?? 'INBOX');
        const rows: MailRow[] = [];
        for (const path of paths) rows.push(...(await this.rowsIn(a, client, path, { ...(p.unread ? { seen: false } : {}), flagged: true }, null, FOUND_MAX)).rows);
        return { rows: joined(rows), next: null };
      }
      const path = p.box.startsWith('folder:') ? await this.known(a, client, p.box.slice(7)) : await this.pathOf(a, client, p.box as MailBoxId);
      if (!path) return { rows: [], next: null };
      const got = await this.rowsIn(a, client, path, filter, p.before ? Number(p.before) || null : null, PAGE);
      return { rows: joined(got.rows), next: got.next };
    });
    if (!waits.length) return got;
    try {
      const page = await got;
      return { ...page, rows: [...waits, ...page.rows] };
    } catch (err) {
      if (err instanceof OutOfReach) return { rows: waits, next: null };
      throw err;
    }
  }

  /* ---------------- what the rules read ---------------- */

  /** The newest emails in a box, with what a rule asks about each. Words are asked for once. */
  async look(accountId: string, box: 'inbox' | 'archive' | 'sent', max: number): Promise<MailFacts[]> {
    const a = this.find(accountId);
    return this.on(a, async (client) => {
      const path = await this.pathOf(a, client, box);
      if (!path) return [];
      const { rows } = await this.rowsIn(a, client, path, { all: true }, null, max);
      return this.inFolder(client, path, async (validity) => {
        const at = (r: MailRow): { uid: number; key: string } => ({ uid: placeOf(r.id).uid, key: `${a.id}/${r.id}` });
        const want = rows.filter((r) => !this.facts.has(at(r).key));
        if (want.length) {
          const got = await client.fetchAll(want.map((r) => at(r).uid).join(','), { uid: true, envelope: true, bodyStructure: true, headers: ['references', 'list-unsubscribe', 'list-id'] }, { uid: true });
          const by = new Map<string, FetchMessageObject[]>();
          for (const m of got) {
            const n = partsOf(m.bodyStructure).text ?? partsOf(m.bodyStructure).html;
            const key = n ? partOf(n) : '';
            by.set(key, [...(by.get(key) ?? []), m]);
          }
          if (this.facts.size > 4_000) this.facts.clear();
          for (const [part, list] of by) {
            const bodies = part ? await client.fetchAll(list.map((m) => m.uid).join(','), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: FACT_WORDS * 3 }] }, { uid: true }) : [];
            for (const m of list) {
              const parts = partsOf(m.bodyStructure);
              const n = parts.text ?? parts.html;
              const raw = bodies.find((b) => b.uid === m.uid)?.bodyParts?.get(part.toLowerCase());
              const words = n && raw ? await wordsOf(n, raw).catch(() => '') : '';
              const cal = calendarPart(m.bodyStructure);
              const calRaw = cal ? await client.fetchOne(String(m.uid), { uid: true, bodyParts: [partOf(cal)] }, { uid: true }) : false;
              const calWords = cal && calRaw ? calRaw.bodyParts?.get(partOf(cal).toLowerCase()) : undefined;
              const from = person(m.envelope?.from?.[0]);
              this.facts.set(`${a.id}/${idOf(m.uid, validity, path)}`, {
                messageId: m.envelope?.messageId ?? '',
                inReplyTo: m.envelope?.inReplyTo ?? '',
                news: /^(list-unsubscribe|list-id):/im.test(m.headers?.toString('utf8') ?? ''),
                mine: from.address.toLowerCase() === a.address.toLowerCase(),
                text: ownWords(parts.text ? words : plainOf(words)).slice(0, FACT_WORDS),
                files: parts.attachments.map((f) => f.name),
                calendar: cal && calWords ? await wordsOf({ ...cal, type: 'text/plain' }, calWords).catch(() => null) : null,
              });
            }
          }
        }
        return rows.flatMap((row) => {
          const f = this.facts.get(at(row).key);
          return f ? [{ ...f, row, uid: at(row).uid }] : [];
        });
      });
    });
  }

  /** Whether they have written before, or been written to. */
  async knows(accountId: string, address: string): Promise<boolean> {
    const a = this.find(accountId);
    return this.on(a, async (client) => {
      for (const [box, filter] of [['sent', { to: address }], ['archive', { from: address }], ['inbox', { from: address }]] as const) {
        const path = await this.pathOf(a, client, box);
        if (!path) continue;
        const found = await this.inFolder(client, path, async () => ((await client.search(filter, { uid: true })) || []).length);
        if (found > (box === 'inbox' ? 1 : 0)) return true;
      }
      return false;
    });
  }

  /** Who the person writes with, the ones they write to first. */
  async people(): Promise<MailAddress[]> {
    const score = new Map<string, { a: MailAddress; n: number }>();
    for (const a of this.saved) {
      let had = this.met.get(a.id);
      if (!had || Date.now() - had.at > 10 * 60_000) {
        const met = await this.on(a, async (client) => {
          const out: MailAddress[] = [];
          for (const box of ['sent', 'inbox'] as const) {
            const path = await this.pathOf(a, client, box);
            if (!path) continue;
            await this.inFolder(client, path, async () => {
              const uids = ((await client.search({ all: true }, { uid: true })) || []).sort((x, y) => y - x).slice(0, 200);
              if (!uids.length) return;
              for (const m of await client.fetchAll(uids.join(','), { uid: true, envelope: true }, { uid: true })) {
                const who = box === 'sent' ? [...people(m.envelope?.to), ...people(m.envelope?.cc)] : people(m.envelope?.from);
                // Once for a letter received, three times for one written.
                out.push(...(box === 'sent' ? [...who, ...who, ...who] : who));
              }
            });
          }
          return out;
        }).catch(() => null);
        if (met) {
          had = { at: Date.now(), people: met };
          this.met.set(a.id, had);
        }
      }
      for (const p of had?.people ?? []) {
        const key = p.address.toLowerCase();
        if (/^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounce)/i.test(key) || this.saved.some((x) => x.address.toLowerCase() === key)) continue;
        const s = score.get(key);
        if (s) {
          s.n += 1;
          if (!s.a.name && p.name) s.a = p;
        } else score.set(key, { a: p, n: 1 });
      }
    }
    return [...score.values()].sort((x, y) => y.n - x.n).slice(0, 300).map((x) => x.a);
  }

  private async known(a: Saved, client: ImapClient, path: string): Promise<string> {
    const f = (await this.folderList(a, client)).find((x) => x.path === path);
    if (!f) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That folder isn’t there any more.');
    return f.path;
  }

  private async search(a: Saved, client: ImapClient, query: string): Promise<MailRow[]> {
    const all = await this.pathOf(a, client, 'archive');
    const gmail = a.imap.host === MAIL_PRESETS.gmail.imap.host;
    const boxes: MailBoxId[] = gmail ? ['archive', 'trash'] : ['inbox', 'sent', 'archive', 'drafts', 'trash'];
    const paths = new Set<string>(gmail && all ? [all] : []);
    for (const b of boxes) {
      const path = await this.pathOf(a, client, b);
      if (path) paths.add(path);
    }
    const others = (await this.folderList(a, client)).filter((f) => !f.specialUse).slice(0, 20);
    if (!gmail) for (const f of others) paths.add(f.path);
    const rows: MailRow[] = [];
    for (const path of paths) rows.push(...(await this.rowsIn(a, client, path, { text: query }, null, FOUND_MAX)).rows);
    return joined(rows).slice(0, FOUND_MAX);
  }

  private async rowsIn(a: Saved, client: ImapClient, path: string, filter: SearchObject, before: number | null, max: number): Promise<{ rows: MailRow[]; next: string | null }> {
    return this.inFolder(client, path, async (validity) => {
      const found = ((await client.search(filter, { uid: true })) || []).sort((x, y) => y - x);
      const rest = before ? found.filter((u) => u < before) : found;
      const uids = rest.slice(0, max);
      if (uids.length === 0) return { rows: [], next: null };
      const got = await client.fetchAll(
        uids.join(','),
        { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true, threadId: true, headers: ['references'] },
        { uid: true },
      );
      const previews = await this.previewsOf(a, client, path, validity, got);
      const rows = got.map((m): MailRow => {
        const id = idOf(m.uid, validity, path);
        const root = rootOf({ messageId: m.envelope?.messageId, inReplyTo: m.envelope?.inReplyTo, references: headerOf(m.headers, 'references') });
        return {
          id,
          thread: m.threadId ?? (root || id),
          ids: [id],
          from: person(m.envelope?.from?.[0]),
          to: people(m.envelope?.to),
          subject: m.envelope?.subject?.trim() ?? '',
          preview: previews.get(m.uid) ?? '',
          at: when(m),
          unread: !m.flags?.has('\\Seen'),
          flagged: m.flags?.has('\\Flagged') ?? false,
          attachments: partsOf(m.bodyStructure).attachments.length > 0,
        };
      });
      return { rows, next: rest.length > uids.length ? String(uids.at(-1)) : null };
    });
  }

  /** The first words of each. Asked for once: a message never changes. */
  private async previewsOf(a: Saved, client: ImapClient, path: string, validity: string, got: FetchMessageObject[]): Promise<Map<number, string>> {
    const out = new Map<number, string>();
    const want = new Map<string, FetchMessageObject[]>();
    for (const m of got) {
      const had = this.previews.get(`${a.id}/${idOf(m.uid, validity, path)}`);
      if (had !== undefined) {
        out.set(m.uid, had);
        continue;
      }
      const parts = partsOf(m.bodyStructure);
      const n = parts.text ?? parts.html;
      if (n) want.set(partOf(n), [...(want.get(partOf(n)) ?? []), m]);
    }
    for (const [part, list] of want) {
      const html = list.some((m) => !partsOf(m.bodyStructure).text);
      const bodies = await client.fetchAll(list.map((m) => m.uid).join(','), { uid: true, bodyParts: [{ key: part, start: 0, maxLength: html ? 24_576 : 2_048 }] }, { uid: true });
      for (const b of bodies) {
        const m = list.find((x) => x.uid === b.uid);
        const body = b.bodyParts?.get(part.toLowerCase());
        if (!m || !body) continue;
        const parts = partsOf(m.bodyStructure);
        const n = (parts.text ?? parts.html)!;
        const words = await wordsOf(n, body).catch(() => '');
        const preview = previewOf(parts.text ? words : plainOf(words));
        out.set(m.uid, preview);
        if (this.previews.size > 4_000) this.previews.clear();
        this.previews.set(`${a.id}/${idOf(m.uid, validity, path)}`, preview);
      }
    }
    return out;
  }

  /** The whole conversation: what is in this folder, and the person's own answers in Sent. */
  async thread(accountId: string, id: string, images: boolean): Promise<MailThread> {
    const a = this.find(accountId);
    if (id.startsWith(OUT)) return this.waitingThread(a, id);
    const at = placeOf(id);
    return this.on(a, async (client) => {
      const drafts = await this.pathOf(a, client, 'drafts');
      const first = await this.inFolder(client, at.path, async (validity) => {
        if (validity !== at.validity) throw new ProtocolError(ErrorCodes.NOT_FOUND, GONE);
        return client.fetchOne(String(at.uid), { uid: true, envelope: true, threadId: true, headers: ['references'] }, { uid: true });
      });
      if (!first) throw new ProtocolError(ErrorCodes.NOT_FOUND, GONE);
      const root = rootOf({ messageId: first.envelope?.messageId, inReplyTo: first.envelope?.inReplyTo, references: headerOf(first.headers, 'references') });
      const paths = [...new Set([at.path, 'INBOX', await this.pathOf(a, client, 'sent'), await this.pathOf(a, client, 'archive')])].filter((x): x is string => x !== null);
      const seen = new Set<string>();
      const messages: MailMessage[] = [];
      for (const path of paths) {
        await this.inFolder(client, path, async (validity) => {
          let uids: number[] = [];
          if (first.threadId) uids = (await client.search({ threadId: first.threadId }, { uid: true })) || [];
          else if (root) {
            for (const key of ['message-id', 'references', 'in-reply-to']) uids.push(...((await client.search({ header: { [key]: root } }, { uid: true })) || []));
          }
          if (path === at.path) uids.push(at.uid);
          uids = [...new Set(uids)].sort((x, y) => x - y).slice(-THREAD_MAX);
          if (uids.length === 0) return;
          const got = await client.fetchAll(uids.join(','), { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true }, { uid: true });
          // The one that was opened first, so another folder's copy of it is the copy that is left out.
          for (const m of got.sort((x, y) => Number(y.uid === at.uid) - Number(x.uid === at.uid))) {
            const key = m.envelope?.messageId || idOf(m.uid, validity, path);
            const draft = m.flags?.has('\\Draft') || path === drafts;
            if (seen.has(key) || (draft && m.uid !== at.uid)) continue;
            seen.add(key);
            messages.push(await this.message(a, client, m, idOf(m.uid, validity, path), draft, images));
          }
        });
      }
      messages.sort((x, y) => x.at.localeCompare(y.at));
      return { subject: (messages.at(-1)?.subject || messages[0]?.subject) ?? '', messages: messages.slice(-THREAD_MAX) };
    });
  }

  private async message(a: Saved, client: ImapClient, m: FetchMessageObject, id: string, draft: boolean, images: boolean): Promise<MailMessage> {
    const parts = partsOf(m.bodyStructure);
    const want = [parts.text, parts.html].filter((n) => n !== null);
    const body = want.length
      ? await client.fetchOne(String(m.uid), { uid: true, bodyParts: want.map((n) => ({ key: partOf(n), start: 0, maxLength: WORDS_MAX })) }, { uid: true })
      : false;
    const words = async (n: (typeof parts)['text']): Promise<string> => {
      const raw = n && body ? body.bodyParts?.get(partOf(n).toLowerCase()) : undefined;
      return n && raw ? wordsOf(n, raw) : '';
    };
    const rawHtml = await words(parts.html);
    const text = (await words(parts.text)) || plainOf(rawHtml);
    let html: string | null = null;
    let blocked = false;
    if (rawHtml && !wordsAreEnough(rawHtml, text)) {
      const used = [...parts.inline].filter(([cid]) => rawHtml.includes(cid) || rawHtml.includes(encodeURIComponent(cid)));
      const inline = new Map<string, string>();
      if (used.length) {
        const got = await client.fetchOne(String(m.uid), { uid: true, bodyParts: used.map(([, n]) => partOf(n)) }, { uid: true });
        for (const [cid, n] of used) {
          const raw = got ? got.bodyParts?.get(partOf(n).toLowerCase()) : undefined;
          if (raw && n.encoding?.toLowerCase() === 'base64') inline.set(cid, `data:${n.type.toLowerCase()};base64,${raw.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, '')}`);
        }
      }
      let clean = cleanHtml(rawHtml, { inline });
      if (images && clean.left.length) clean = cleanHtml(rawHtml, { inline, remote: await this.pictures(clean.left) });
      html = clean.html;
      blocked = !images && clean.left.length > 0;
    }
    const from = person(m.envelope?.from?.[0]);
    return {
      id,
      mine: from.address.toLowerCase() === a.address.toLowerCase(),
      draft,
      from,
      to: people(m.envelope?.to),
      cc: people(m.envelope?.cc),
      replyTo: people(m.envelope?.replyTo),
      subject: m.envelope?.subject?.trim() ?? '',
      at: when(m),
      text: text.replace(/\r\n/g, '\n').trimEnd(),
      html,
      blocked,
      attachments: parts.attachments,
    };
  }

  /** Pictures on the internet, fetched with the same guards as any other: public addresses only, and only real pictures. */
  private async pictures(urls: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const queue = urls.slice(0, 80);
    let total = 0;
    const worker = async (): Promise<void> => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        if (total > PICTURES_MAX) return;
        try {
          const got = await downloadMedia(url, true, { timeoutMs: 12_000, caps: { image: 6 * 1024 * 1024, video: 0, audio: 0 }, ...this.opts.pictures });
          if (got.sniffed.kind !== 'image') continue;
          total += got.data.length;
          out.set(url, `data:${got.sniffed.mediaType};base64,${got.data.toString('base64')}`);
        } catch {
          // A picture that will not load is left out, as it was.
        }
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    return out;
  }

  /* ---------------- tidying ---------------- */

  /** The messages by folder, refusing any whose numbers the server has since given away. */
  private async each(a: Saved, ids: string[], work: (client: ImapClient, path: string, uids: number[], validity: string) => Promise<void>): Promise<void> {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) throw bad('Pick an email first.');
    const by = new Map<string, Array<{ uid: number; validity: string }>>();
    for (const id of ids) {
      const { uid, validity, path } = placeOf(id);
      by.set(path, [...(by.get(path) ?? []), { uid, validity }]);
    }
    await this.on(
      a,
      async (client) => {
        for (const [path, list] of by) {
          await this.inFolder(client, path, async (validity) => {
            if (list.some((x) => x.validity !== validity)) throw new ProtocolError(ErrorCodes.NOT_FOUND, GONE);
            await work(client, path, list.map((x) => x.uid), validity);
          });
        }
      },
      false,
    );
    this.tell(a);
  }

  async read(accountId: string, ids: string[], read: boolean): Promise<void> {
    if (ids.every((x) => x.startsWith(OUT))) return;
    await this.each(this.find(accountId), ids, async (client, _path, uids) => {
      await (read ? client.messageFlagsAdd(uids, ['\\Seen'], { uid: true }) : client.messageFlagsRemove(uids, ['\\Seen'], { uid: true }));
    });
  }

  async flag(accountId: string, ids: string[], flagged: boolean): Promise<void> {
    await this.each(this.find(accountId), ids, async (client, _path, uids) => {
      await (flagged ? client.messageFlagsAdd(uids, ['\\Flagged'], { uid: true }) : client.messageFlagsRemove(uids, ['\\Flagged'], { uid: true }));
    });
  }

  async move(accountId: string, ids: string[], to: string): Promise<string[]> {
    const a = this.find(accountId);
    if (to !== 'inbox' && to !== 'archive' && to !== 'trash') throw bad('Mail can go to the Inbox, Archive or Trash.');
    if (ids.some((x) => x.startsWith(OUT))) {
      this.unwait(ids);
      this.tell(a);
      return [];
    }
    const target = await this.on(a, (client) => (to === 'inbox' ? Promise.resolve('INBOX') : this.pathOrMake(a, client, to)));
    const now: string[] = [];
    await this.each(a, ids, async (client, path, uids, validity) => {
      if (path === target) {
        now.push(...uids.map((u) => idOf(u, validity, path)));
        return;
      }
      const moved = await client.messageMove(uids, target, { uid: true });
      if (!moved) throw new ProtocolError(ErrorCodes.CONFLICT, 'The mail server wouldn’t move that');
      for (const u of uids) {
        const next = moved.uidMap?.get(u);
        if (next !== undefined && moved.uidValidity !== undefined) now.push(idOf(next, moved.uidValidity, target));
      }
    });
    return now;
  }

  async saveAttachment(accountId: string, id: string, part: string, where: { dir?: string | undefined; open?: boolean | undefined } = {}): Promise<{ path: string; name: string }> {
    const a = this.find(accountId);
    const at = placeOf(id);
    let dir = this.opts.downloads ?? join(homedir(), 'Downloads');
    if (where.open) {
      this.opened ??= mkdtemp(join(tmpdir(), 'lobstack-mail-'));
      dir = await this.opened;
    } else if (where.dir) {
      if (!isAbsolute(where.dir) || !(await stat(where.dir).then((s) => s.isDirectory(), () => false))) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That folder isn’t there any more.');
      dir = where.dir;
    }
    return this.on(a, (client) =>
      this.inFolder(client, at.path, async (validity) => {
        if (validity !== at.validity) throw new ProtocolError(ErrorCodes.NOT_FOUND, GONE);
        const m = await client.fetchOne(String(at.uid), { uid: true, bodyStructure: true }, { uid: true });
        const file = m ? partsOf(m.bodyStructure).attachments.find((x) => x.part === part) : undefined;
        if (!file) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That attachment isn’t in the email.');
        if (file.size > SAVE_MAX) throw bad('That attachment is bigger than 200 MB. Save it from your mail provider’s website');
        const got = await client.download(String(at.uid), part, { uid: true });
        if (!got.content) throw new ProtocolError(ErrorCodes.NOT_FOUND, GONE);
        await mkdir(dir, { recursive: true });
        const path = await claimed(dir, safeFileName(file.name));
        let size = 0;
        const limit = new Transform({
          transform(chunk: Buffer, _enc, done) {
            size += chunk.length;
            done(size > SAVE_MAX ? new Error('too big') : null, chunk);
          },
        });
        try {
          await pipeline(got.content, limit, createWriteStream(path, { flags: 'r+' }));
        } catch (err) {
          await rm(path, { force: true });
          throw err;
        }
        // Windows warns before opening something that came from outside. This is how it knows.
        if (process.platform === 'win32') await writeFile(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => undefined);
        return { path, name: path.slice(dir.length + 1) };
      }),
    );
  }

  /* ---------------- writing ---------------- */

  private async build(a: Saved, m: MailOutgoing, sending: boolean): Promise<{ raw: Buffer; to: string[]; messageId: string }> {
    const typed = (s: string | undefined, what: string): ReturnType<typeof addressesIn> => {
      try {
        return addressesIn(s, what);
      } catch (err) {
        // A draft is allowed to be half an address.
        if (sending) throw err;
        return [];
      }
    };
    const to = typed(m.to, 'To');
    const cc = typed(m.cc, 'Cc');
    const bcc = typed(m.bcc, 'Bcc');
    if (sending && to.length + cc.length + bcc.length === 0) throw bad('Who is it to? Add an email address');
    const files = m.files ?? [];
    let total = files.reduce((n, f) => n + Math.ceil((f.base64?.length ?? 0) * 0.75), 0);
    const attachments: Array<{ filename: string; content: Buffer; contentType: string }> = files.map((f) => ({ filename: safeFileName(String(f.name ?? '')), content: Buffer.from(f.base64 ?? '', 'base64'), contentType: /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : 'application/octet-stream' }));
    for (const path of m.local ?? []) {
      if (typeof path !== 'string' || !isAbsolute(path)) throw bad('That is not a file on this computer.');
      const s = await stat(path).catch(() => null);
      if (!s?.isFile()) throw new ProtocolError(ErrorCodes.NOT_FOUND, `${basename(path)} isn’t there any more`);
      total += s.size;
      if (total > MAIL_FILES_MAX) break;
      attachments.push({ filename: safeFileName(basename(path)), content: await readFile(path), contentType: 'application/octet-stream' });
    }
    for (const c of m.carry ?? []) {
      const got = await this.bytesOf(a, c.id, c.part);
      total += got.content.length;
      attachments.push(got);
    }
    if (total > MAIL_FILES_MAX) throw bad('The files are more than 18 MB together, and most mail servers refuse that. Send a link instead');
    let headers: { inReplyTo?: string; references?: string } = {};
    if (m.answers) {
      const at = placeOf(m.answers);
      const got = await this.on(a, (client) =>
        this.inFolder(client, at.path, async () => client.fetchOne(String(at.uid), { uid: true, envelope: true, headers: ['references'] }, { uid: true })),
      );
      const own = got ? got.envelope?.messageId : undefined;
      if (got && own) headers = { inReplyTo: own, references: `${headerOf(got.headers, 'references') || (got.envelope?.inReplyTo ?? '')} ${own}`.trim() };
    }
    return composed({
      from: { name: a.name, address: a.address },
      to,
      cc,
      subject: String(m.subject ?? '').replace(/[\r\n]+/g, ' ').slice(0, 900),
      text: String(m.text ?? ''),
      attachments: attachments.map((f) => (f.contentType === 'application/octet-stream' ? { filename: f.filename, content: f.content } : f)),
      ...headers,
    }, bcc);
  }

  private async bytesOf(a: Saved, id: string, part: string): Promise<{ filename: string; content: Buffer; contentType: string }> {
    if (id.startsWith(OUT)) {
      const f = this.waiting.find((w) => `${OUT}${w.id}` === id)?.message.files?.[Number(part)];
      if (!f) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That attachment isn’t in the email.');
      return { filename: safeFileName(f.name), content: Buffer.from(f.base64, 'base64'), contentType: f.type };
    }
    const at = placeOf(id);
    return this.on(a, (client) =>
      this.inFolder(client, at.path, async (validity) => {
        if (validity !== at.validity) throw new ProtocolError(ErrorCodes.NOT_FOUND, GONE);
        const m = await client.fetchOne(String(at.uid), { uid: true, bodyStructure: true }, { uid: true });
        const file = m ? partsOf(m.bodyStructure).attachments.find((x) => x.part === part) : undefined;
        if (!file) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That attachment isn’t in the email.');
        if (file.size > MAIL_FILES_MAX) throw bad(`${file.name} is too big to send on. Send a link instead`);
        const got = await client.download(String(at.uid), part, { uid: true, maxBytes: MAIL_FILES_MAX + 1 });
        const chunks: Buffer[] = [];
        if (got.content) for await (const c of got.content) chunks.push(c as Buffer);
        return { filename: safeFileName(file.name), content: Buffer.concat(chunks), contentType: file.type === 'message/rfc822' ? 'application/octet-stream' : file.type };
      }),
    );
  }

  /** A picture that came with an email. Only what its own bytes say is one. */
  async picture(accountId: string, id: string, part: string): Promise<{ type: string; base64: string }> {
    const { content } = await this.bytesOf(this.find(accountId), id, part);
    const type = pictureType(content);
    if (!type || content.length > 3 * 1024 * 1024) throw bad('That is not a picture that can be shown.');
    return { type, base64: content.toString('base64') };
  }

  /** True when it has gone; false when it waits here for the internet. */
  async send(accountId: string, m: MailOutgoing, wait = true): Promise<boolean> {
    const a = this.find(accountId);
    let made: Awaited<ReturnType<MailService['build']>>;
    try {
      made = await this.build(a, m, true);
      await this.post(a, made.to, made.raw);
    } catch (err) {
      if (!wait || !(err instanceof OutOfReach)) throw err;
      // Every address in it was read before anything was looked for, so what waits can be sent.
      for (const [typed, what] of [[m.to, 'To'], [m.cc, 'Cc'], [m.bcc, 'Bcc']] as const) addressesIn(typed, what);
      await this.keepWaiting(a, m);
      return false;
    }
    // It has gone. What is left is keeping the boxes tidy, and none of that may look like a failed send.
    await this.on(a, async (client) => {
      if (a.imap.host !== MAIL_PRESETS.gmail.imap.host) {
        const sent = await this.pathOrMake(a, client, 'sent');
        const there = await this.inFolder(client, sent, async () => (await client.search({ header: { 'message-id': made.messageId } }, { uid: true })) || []);
        if (there.length === 0) await client.append(sent, made.raw, ['\\Seen']);
      }
      if (m.answers) {
        const at = placeOf(m.answers);
        await this.inFolder(client, at.path, () => client.messageFlagsAdd([at.uid], ['\\Answered'], { uid: true }));
      }
      if (m.draftId) await this.dropDraft(a, client, m.draftId);
    }).catch((err: unknown) => log().warn('mail', 'sent, but the copy in Sent could not be kept', { code: (err as { code?: string }).code ?? null }));
    this.met.delete(a.id);
    this.tell(a);
    return true;
  }

  /** Hand a finished message to the sending server. */
  private async post(a: Saved, to: string[], raw: Buffer): Promise<void> {
    try {
      await this.wire.smtpSend(a.smtp, { ...(await this.login(a)), user: a.kind === 'icloud' ? a.address : a.user }, { from: a.address, to }, raw);
    } catch (err) {
      if (err instanceof ProtocolError) throw err;
      if (isRefusedLogin(err)) throw new ProtocolError(ErrorCodes.CONFLICT, `${refused(a.kind)}. Nothing was sent`);
      const e = err as { rejected?: string[]; responseCode?: number };
      if (e.rejected?.length) throw new ProtocolError(ErrorCodes.CONFLICT, `${a.smtp.host} won’t deliver to ${e.rejected[0]}. Nothing was sent`);
      if ((e.responseCode ?? 0) >= 400) throw new ProtocolError(ErrorCodes.CONFLICT, `${a.smtp.host} refused the email (code ${e.responseCode}). Nothing was sent`);
      const words = `${mailTrouble(err, a.smtp, 'outgoing')}. Nothing was sent`;
      throw neverReached(err) ? new OutOfReach(ErrorCodes.CONFLICT, words) : new ProtocolError(ErrorCodes.CONFLICT, words);
    }
  }

  /** The person as others see them on what they send. Null: no mail account. */
  sender(): MailAddress | null {
    const a = this.saved[0];
    return a ? { name: a.name, address: a.address } : null;
  }

  /** An invite, a change to one, or a cancelling, as calendars write to each other. */
  async invite(m: { to: MailAddress[]; subject: string; text: string; ics: string; method: 'REQUEST' | 'CANCEL' }): Promise<void> {
    const a = this.saved[0];
    if (!a) throw new ProtocolError(ErrorCodes.CONFLICT, 'Add your email first, so the invite has somewhere to come from');
    const made = await composed({
      from: { name: a.name, address: a.address },
      to: m.to.map(({ name, address }) => ({ name, address })),
      subject: m.subject.replace(/[\r\n]+/g, ' ').slice(0, 900),
      text: m.text,
      icalEvent: { method: m.method, content: m.ics, filename: 'invite.ics' },
    });
    await this.post(a, made.to, made.raw);
    await this.on(a, async (client) => {
      if (a.imap.host !== MAIL_PRESETS.gmail.imap.host) await client.append(await this.pathOrMake(a, client, 'sent'), made.raw, ['\\Seen']);
    }).catch((err: unknown) => log().warn('mail', 'an invite was sent, but not kept in Sent', { code: (err as { code?: string }).code ?? null }));
    this.tell(a);
  }

  /** A plain email in the person's name, whose answers are looked for later. Its own id. */
  async note(to: MailAddress[], subject: string, text: string): Promise<{ accountId: string; messageId: string }> {
    const a = this.saved[0];
    if (!a) throw new ProtocolError(ErrorCodes.CONFLICT, 'Add your email first, so everyone can be told');
    const made = await composed({ from: { name: a.name, address: a.address }, to: to.map(({ name, address }) => ({ name, address })), subject: subject.replace(/[\r\n]+/g, ' ').slice(0, 900), text });
    await this.post(a, made.to, made.raw);
    await this.on(a, async (client) => {
      if (a.imap.host !== MAIL_PRESETS.gmail.imap.host) await client.append(await this.pathOrMake(a, client, 'sent'), made.raw, ['\\Seen']);
    }).catch(() => undefined);
    this.tell(a);
    return { accountId: a.id, messageId: made.messageId };
  }

  /* ---------------- waiting for the internet ---------------- */

  private outboxFile(): string {
    return this.opts.file.replace(/\.json$/, '-waiting.json');
  }
  private saveWaiting(): void {
    writeFileAtomic(this.outboxFile(), JSON.stringify({ waiting: this.waiting }));
  }
  private async keepWaiting(a: Saved, m: MailOutgoing): Promise<void> {
    // A file on this computer may be gone by then: its bytes go in with it now.
    const files = [...(m.files ?? [])];
    for (const path of m.local ?? []) files.push({ name: basename(path), type: 'application/octet-stream', base64: (await readFile(path)).toString('base64') });
    // So do the files of a waiting email this one replaces.
    const carry = [];
    for (const c of m.carry ?? []) {
      if (!c.id.startsWith(OUT)) {
        carry.push(c);
        continue;
      }
      const f = await this.bytesOf(a, c.id, c.part);
      files.push({ name: f.filename, type: f.contentType, base64: f.content.toString('base64') });
    }
    const { local: _local, draftId, ...rest } = m;
    this.waiting = [...this.waiting.filter((w) => `${OUT}${w.id}` !== draftId), { id: randomUUID(), accountId: a.id, at: new Date().toISOString(), message: { ...rest, files, carry, ...(draftId && !draftId.startsWith(OUT) ? { draftId } : {}) } }];
    this.saveWaiting();
    this.opts.changed(a.id);
  }
  private unwait(ids: readonly string[]): void {
    const gone = new Set(ids);
    const left = this.waiting.filter((w) => !gone.has(`${OUT}${w.id}`));
    if (left.length === this.waiting.length) return;
    this.waiting = left;
    this.saveWaiting();
  }
  private waitingRow(a: Saved, w: Waiting): MailRow {
    let to: MailAddress[] = [];
    try {
      to = addressesIn(w.message.to, 'To');
    } catch {
      // Shown as nobody yet.
    }
    const id = `${OUT}${w.id}`;
    return { id, thread: id, ids: [id], from: { name: a.name, address: a.address }, to, subject: w.message.subject, preview: previewOf(w.message.text), at: w.at, unread: false, flagged: false, attachments: Boolean(w.message.files?.length || w.message.carry?.length), waits: true };
  }
  private waitingThread(a: Saved, id: string): MailThread {
    const w = this.waiting.find((x) => `${OUT}${x.id}` === id);
    if (!w) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That email has gone out');
    const row = this.waitingRow(a, w);
    return {
      subject: row.subject,
      messages: [{ id, mine: true, draft: true, from: row.from, to: row.to, cc: [], replyTo: [], subject: row.subject, at: row.at, text: w.message.text, html: null, blocked: false, attachments: (w.message.files ?? []).map((f, i) => ({ part: String(i), name: f.name, type: f.type, size: Math.ceil(f.base64.length * 0.75) })) }],
    };
  }

  /** Send what waits, oldest first, as far as the internet goes. */
  flush(): Promise<void> {
    this.flushing ??= (async () => {
      for (const w of [...this.waiting]) {
        if (this.stopped || !this.waiting.includes(w)) continue;
        if (!this.saved.some((a) => a.id === w.accountId)) {
          this.unwait([`${OUT}${w.id}`]);
          continue;
        }
        try {
          await this.send(w.accountId, w.message, false);
          this.unwait([`${OUT}${w.id}`]);
        } catch (err) {
          if (err instanceof OutOfReach || this.liveOf(w.accountId).state !== 'on') return;
          // The server said no to this one. It is the person's to fix, not ours to keep trying.
          const why = err instanceof Error ? err.message : String(err);
          const kept = await this.draft(w.accountId, w.message).then(() => true, () => false);
          if (!kept) return;
          this.unwait([`${OUT}${w.id}`]);
          this.opts.returned?.(w.message.subject || 'Your email', why);
        }
      }
    })()
      .catch((err: unknown) => log().warn('mail', 'sending what waited failed', { err }))
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }

  async draft(accountId: string, m: MailOutgoing): Promise<string | null> {
    const a = this.find(accountId);
    const made = await this.build(a, m, false);
    const id = await this.on(
      a,
      async (client) => {
        const path = await this.pathOrMake(a, client, 'drafts');
        const put = await client.append(path, made.raw, ['\\Draft', '\\Seen']);
        if (!put) throw new ProtocolError(ErrorCodes.CONFLICT, 'The mail server wouldn’t keep that draft');
        if (m.draftId) await this.dropDraft(a, client, m.draftId);
        if (put.uid !== undefined && put.uidValidity !== undefined) return idOf(put.uid, put.uidValidity, path);
        const found = await this.inFolder(client, path, async (validity) => {
          const uids = (await client.search({ header: { 'message-id': made.messageId } }, { uid: true })) || [];
          return uids.length ? idOf(uids.at(-1)!, validity, path) : null;
        });
        return found;
      },
      false,
    );
    this.tell(a);
    return id;
  }

  /** Only ever a draft: a message in Drafts, replaced by a newer one or sent. */
  private async dropDraft(a: Saved, client: ImapClient, id: string): Promise<void> {
    if (id.startsWith(OUT)) return this.unwait([id]);
    const at = placeOf(id);
    if (at.path !== (await this.pathOf(a, client, 'drafts')) && !/^drafts$/i.test(at.path)) return;
    await this.inFolder(client, at.path, async (validity) => {
      if (validity === at.validity) await client.messageDelete([at.uid], { uid: true });
    });
  }
}

const pictureType = (b: Buffer): string | null =>
  b.subarray(0, 4).toString('hex') === '89504e47' ? 'image/png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : b.subarray(0, 4).toString('latin1') === 'GIF8' ? 'image/gif' : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null;
/** A guest's answer to an invite, when an email carries one. */
function calendarPart(n: MessageStructureObject | undefined): MessageStructureObject | null {
  if (!n) return null;
  if (/^text\/calendar$/i.test(n.type ?? '')) return n;
  for (const c of n.childNodes ?? []) {
    const hit = calendarPart(c);
    if (hit) return hit;
  }
  return null;
}
/** What this message says itself: a question in what it answers is not its own. */
const ownWords = (words: string): string =>
  words
    .split(/\r?\n/)
    .filter((l) => !/^\s*>/.test(l) && !/^\s*On .+ wrote:\s*$/.test(l))
    .join('\n')
    .trim();

const ref = (id: string): string => `mail:${id}`;
/** Providers print app passwords in groups of four; the spaces are for reading. */
const secret = (typed: unknown): string => {
  const s = typeof typed === 'string' ? typed.trim() : '';
  return /^([a-z]{4}[ -]){3}[a-z]{4}$/i.test(s) ? (s.includes('-') ? s : s.replace(/ /g, '')) : s;
};
const refused = (kind: MailKind, host = 'The mail server'): string =>
  kind === 'other' ? `${host} answered, and didn’t take that password. Many providers want an app password here, not the one for their website` : `${MAIL_PRESETS[kind].name} didn’t take that password. ${MAIL_PRESETS[kind].password}`;

/** Messages of one conversation as one row, newest first. */
export function joined(rows: readonly MailRow[]): MailRow[] {
  const by = new Map<string, MailRow>();
  for (const r of [...rows].sort((x, y) => y.at.localeCompare(x.at))) {
    const had = by.get(r.thread);
    if (!had) by.set(r.thread, { ...r, ids: [...r.ids] });
    else {
      had.ids.push(...r.ids.filter((x) => !had.ids.includes(x)));
      had.unread ||= r.unread;
      had.flagged ||= r.flagged;
      had.attachments ||= r.attachments;
    }
  }
  return [...by.values()];
}

/** An empty file under this name, or the next free one like it. Never over something that is there. */
async function claimed(dir: string, name: string): Promise<string> {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 1000; i += 1) {
    const path = join(dir, i === 1 ? name : `${stem} (${i})${ext}`);
    try {
      await writeFile(path, '', { flag: 'wx' });
      return path;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  throw new ProtocolError(ErrorCodes.CONFLICT, 'Downloads is full of files with that name.');
}
