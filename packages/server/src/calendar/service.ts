/**
 * The person's own calendars.
 *
 * Three kinds, one shape: every event is a piece of iCalendar text. One made
 * here is kept in `me/calendars/`; an account's is on its CalDAV server, with
 * a copy here so the calendar opens without the internet; a link's is read
 * from its address and never written. Passwords, and the addresses of links
 * (a private calendar's address is a password by another name), are in the
 * vault.
 */

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  CALENDAR_COLORS,
  CALENDAR_SERVICES,
  ErrorCodes,
  ProtocolError,
  type CalendarAccountInput,
  type CalendarBusy,
  type CalendarEvent,
  type CalendarEventInput,
  type CalendarInfo,
  type CalendarList,
  type CalendarService as Service,
} from '@harness/core';
import { log } from '../logger.js';
import { rememberExactSecretForRedaction, writeFileAtomic, type SecretVault } from '../vault.js';
import { realDav, type DavAccount, type DavLogin } from './dav.js';
import { answerIn, changedEvent, eachEvent, eventsBetween, invitation, newEvent, preparedWith, readCalendar, toldAll, withAnswer, withoutSlot, type Host, type ReadCalendar } from './ics.js';

interface SavedCalendar {
  id: string;
  kind: CalendarInfo['kind'];
  name: string;
  color: string;
  hidden: boolean;
  readOnly: boolean;
  accountId: string | null;
  /** An account's calendar: where it is on its server. */
  url: string | null;
}
interface SavedAccount {
  id: string;
  service: Service;
  username: string;
  url: string;
}
interface Item {
  ics: string;
  etag: string | null;
  /** Changed here while its server couldn't be reached. Sent when it can. */
  ours?: boolean;
}
interface Held {
  items: Map<string, Item>;
  /** Deleted here while its server couldn't be reached, by its name there and the version we had. */
  gone: Map<string, string | null>;
  syncedAt: string | null;
  problem: string | null;
}
interface Range {
  from: number;
  to: number;
}

export interface CalendarServiceOptions {
  /** `me/`: `calendars.json`, and `calendars/` with each one's events. */
  dir: string;
  vault: SecretVault;
  changed: () => void;
  dav?: DavLogin;
  /** Reads a link. */
  fetch?: typeof fetch;
  now?: () => number;
  /** Off in tests that count requests. */
  timers?: boolean;
  /** The person's own mail, for invites. */
  post?: Post;
}
/** Sending invites, in the person's own name (mail/service.ts). */
export interface Post {
  /** Who invites come from, or null when there is no mail account. */
  from(): Host | null;
  /** Every address that is the person. */
  own(): string[];
  invite(m: { to: Host[]; subject: string; text: string; ics: string; method: 'REQUEST' | 'CANCEL' }): Promise<void>;
}

const DAY = 86_400_000;
const LINK_MAX = 20 * 1024 * 1024;
const EVERY = 15 * 60_000;
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i;
const bad = (m: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, m);
const conflict = (m: string): ProtocolError => new ProtocolError(ErrorCodes.CONFLICT, m);
const accountRef = (id: string): string => `calendar:${id}`;

/** One time of one event, in a word a window can hand back. */
const idOf = (calendarId: string, key: string, uid: string, slot: string): string => Buffer.from(JSON.stringify([calendarId, key, uid, slot])).toString('base64url');
function placeOf(id: string): { calendarId: string; key: string; uid: string; slot: string } {
  try {
    const got = JSON.parse(Buffer.from(String(id), 'base64url').toString()) as unknown;
    if (Array.isArray(got) && got.length === 4 && got.every((x) => typeof x === 'string')) {
      const [calendarId, key, uid, slot] = got as [string, string, string, string];
      return { calendarId, key, uid, slot };
    }
  } catch {
    // Said below.
  }
  throw bad('That is not an event here.');
}

function secureUrl(typed: string, what: string): string {
  let url: URL;
  try {
    url = new URL(typed.trim().replace(/^webcals?:/i, 'https:'));
  } catch {
    throw bad(`That isn’t ${what}. It starts with https://`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL.test(url.hostname))) throw bad(`${what[0]!.toUpperCase()}${what.slice(1)} has to start with https://, so nobody can read it on the way`);
  return url.href;
}

function trouble(err: unknown, host: string): string {
  const e = err as { message?: string; cause?: { code?: string }; name?: string } | null;
  const code = e?.cause?.code ?? '';
  if (/\b401\b|\b403\b|credential|unauthor/i.test(e?.message ?? '')) return `${host} didn’t take that name and password`;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return `There is no server called ${host}, or this computer is offline`;
  if (code === 'ECONNREFUSED') return `${host} isn’t answering`;
  if (/CERT|SELF_SIGNED|UNABLE_TO/.test(code)) return `${host} can’t prove it is who it says it is, so nothing was sent to it`;
  if (e?.name === 'TimeoutError' || /timeout/i.test(code)) return `${host} didn’t answer in time`;
  return `${host} couldn’t show its calendars`;
}
/** It could not be reached at all, which is not the same as it saying no. */
const outOfReach = (err: unknown): boolean => {
  const e = err as { cause?: { code?: string }; name?: string; message?: string } | null;
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|UND_ERR/.test(e?.cause?.code ?? '') || e?.name === 'TimeoutError' || /fetch failed/i.test(e?.message ?? '');
};

export class CalendarStore {
  private calendars: SavedCalendar[] = [];
  private accounts: SavedAccount[] = [];
  private readonly held = new Map<string, Held>();
  private readonly read = new WeakMap<Item, ReadCalendar | null>();
  private readonly logins = new Map<string, Promise<DavAccount>>();
  private readonly problems = new Map<string, string>();
  private readonly syncing = new Map<string, Promise<void>>();
  private readonly undos = new Map<string, Array<{ calendarId: string; key: string; before: string | null }>>();
  private range: Range;
  private broken = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly now: () => number;

  constructor(private readonly opts: CalendarServiceOptions) {
    this.now = opts.now ?? Date.now;
    this.range = { from: this.now() - 400 * DAY, to: this.now() + 800 * DAY };
    let had = false;
    try {
      if (existsSync(this.file())) {
        const got = JSON.parse(readFileSync(this.file(), 'utf8')) as { calendars?: SavedCalendar[]; accounts?: SavedAccount[] };
        this.calendars = got.calendars ?? [];
        this.accounts = got.accounts ?? [];
        had = true;
      }
    } catch (err) {
      had = true;
      this.broken = true;
      log().warn('calendar', 'the list of calendars could not be read', { err });
    }
    if (!had) {
      this.calendars = [this.fresh('Work', CALENDAR_COLORS[0]), this.fresh('Personal', CALENDAR_COLORS[1])];
      // Written down now: an event kept in one of them has to find it again after a restart.
      try {
        this.save();
      } catch (err) {
        log().warn('calendar', 'the list of calendars could not be written', { err });
      }
    }
  }

  start(): void {
    if (this.opts.timers === false) return;
    void this.refresh().catch(() => undefined);
    this.timer = setInterval(() => void this.refresh().catch(() => undefined), EVERY);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /* ---------------- what is kept ---------------- */

  private file(): string {
    return join(this.opts.dir, 'calendars.json');
  }
  private eventsFile(id: string): string {
    return join(this.opts.dir, 'calendars', `${id}.json`);
  }
  private fresh(name: string, color: string): SavedCalendar {
    return { id: randomUUID(), kind: 'here', name, color, hidden: false, readOnly: false, accountId: null, url: null };
  }
  private save(): void {
    // Never over a list that would not open: the calendars in it may still be saved by hand.
    if (this.broken) throw conflict('The list of your calendars could not be read, so nothing was changed');
    writeFileAtomic(this.file(), `${JSON.stringify({ calendars: this.calendars, accounts: this.accounts }, null, 2)}\n`);
  }

  private holding(id: string): Held {
    let h = this.held.get(id);
    if (h) return h;
    h = { items: new Map(), gone: new Map(), syncedAt: null, problem: null };
    try {
      if (existsSync(this.eventsFile(id))) {
        const got = JSON.parse(readFileSync(this.eventsFile(id), 'utf8')) as { syncedAt?: string | null; items?: Record<string, Item>; gone?: Record<string, string | null> };
        h.items = new Map(Object.entries(got.items ?? {}));
        h.gone = new Map(Object.entries(got.gone ?? {}));
        h.syncedAt = got.syncedAt ?? null;
      }
    } catch (err) {
      h.problem = 'The events kept on this computer could not be read';
      log().warn('calendar', 'a calendar file could not be read', { err });
    }
    this.held.set(id, h);
    return h;
  }

  private keep(id: string): void {
    const h = this.holding(id);
    // A file that would not open is never written over: what is in it may still be saved by hand.
    if (h.problem?.startsWith('The events kept')) throw conflict(h.problem);
    mkdirSync(join(this.opts.dir, 'calendars'), { recursive: true });
    writeFileAtomic(this.eventsFile(id), JSON.stringify({ syncedAt: h.syncedAt, items: Object.fromEntries(h.items), ...(h.gone.size ? { gone: Object.fromEntries(h.gone) } : {}) }));
  }

  private find(id: string): SavedCalendar {
    const c = this.calendars.find((x) => x.id === id);
    if (!c) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That calendar isn’t here any more.');
    return c;
  }

  private tell(): void {
    this.opts.changed();
  }

  /* ---------------- calendars ---------------- */

  list(): CalendarList {
    return {
      calendars: this.calendars.map((c) => {
        const h = c.kind === 'here' ? null : this.holding(c.id);
        return { id: c.id, kind: c.kind, name: c.name, color: c.color, hidden: c.hidden, readOnly: c.readOnly, accountId: c.accountId, syncedAt: h?.syncedAt ?? null, problem: h?.problem ?? null };
      }),
      accounts: this.accounts.map((a) => ({ id: a.id, service: a.service, username: a.username, problem: this.problems.get(a.id) ?? null })),
    };
  }

  private nextColor(): string {
    return CALENDAR_COLORS.find((x) => !this.calendars.some((c) => c.color === x)) ?? CALENDAR_COLORS[this.calendars.length % CALENDAR_COLORS.length]!;
  }

  add(name: string, color?: string): CalendarList {
    this.calendars = [...this.calendars, this.fresh(plain(name), hex(color) ?? this.nextColor())];
    this.save();
    this.tell();
    return this.list();
  }

  change(p: { id: string; name?: string | undefined; color?: string | undefined; hidden?: boolean | undefined }): CalendarList {
    const c = this.find(p.id);
    if (p.name !== undefined) c.name = plain(p.name);
    if (p.color !== undefined) c.color = hex(p.color) ?? c.color;
    if (p.hidden !== undefined) c.hidden = p.hidden === true;
    this.save();
    this.tell();
    return this.list();
  }

  async remove(id: string): Promise<CalendarList> {
    const c = this.find(id);
    if (c.kind === 'account') throw bad('Remove the account to take its calendars away, or untick this one to hide it');
    this.calendars = this.calendars.filter((x) => x.id !== id);
    this.save();
    this.forget(id);
    if (c.kind === 'link') await this.opts.vault.remove(accountRef(id));
    this.tell();
    return this.list();
  }

  private forget(id: string): void {
    this.held.delete(id);
    rmSync(this.eventsFile(id), { force: true });
  }

  /* ---------------- accounts and links ---------------- */

  async addAccount(input: CalendarAccountInput): Promise<CalendarList> {
    const service: Service = input?.service in CALENDAR_SERVICES ? input.service : 'other';
    const username = String(input?.username ?? '').trim();
    const password = String(input?.password ?? '').trim();
    if (!username || !password) throw bad('Type the name and the password for it');
    const url = service === 'other' ? secureUrl(input.url ?? '', 'the calendar server’s address') : CALENDAR_SERVICES[service].url;
    if (this.accounts.some((a) => a.url === url && a.username.toLowerCase() === username.toLowerCase())) throw conflict(`${username} is already here.`);
    const id = randomUUID();
    rememberExactSecretForRedaction(password);
    let found: Awaited<ReturnType<DavAccount['calendars']>>;
    let dav: DavAccount;
    try {
      dav = await (this.opts.dav ?? realDav)({ url, username, password });
      found = await dav.calendars();
    } catch (err) {
      const words = trouble(err, new URL(url).host);
      throw conflict(service !== 'other' && /didn’t take/.test(words) ? `${words}. ${CALENDAR_SERVICES[service].password}` : words);
    }
    if (found.length === 0) throw conflict(`${new URL(url).host} let you in, but there are no calendars there`);
    await this.opts.vault.put(accountRef(id), { password });
    this.accounts = [...this.accounts, { id, service, username, url }];
    this.logins.set(id, Promise.resolve(dav));
    this.join(id, found);
    this.save();
    await Promise.all(this.calendars.filter((c) => c.accountId === id).map((c) => this.sync(c)));
    this.tell();
    return this.list();
  }

  /** The account's calendars as they are now: new ones in, gone ones out, and the person's ticks kept. */
  private join(accountId: string, found: Awaited<ReturnType<DavAccount['calendars']>>): void {
    const urls = new Set(found.map((f) => f.url));
    for (const c of this.calendars.filter((x) => x.accountId === accountId && !urls.has(x.url ?? ''))) this.forget(c.id);
    this.calendars = this.calendars.filter((c) => c.accountId !== accountId || urls.has(c.url ?? ''));
    for (const f of found) {
      if (this.calendars.some((c) => c.accountId === accountId && c.url === f.url)) continue;
      this.calendars.push({ id: randomUUID(), kind: 'account', name: f.name.slice(0, 80) || 'Calendar', color: hex(f.color ?? undefined) ?? this.nextColor(), hidden: false, readOnly: false, accountId, url: f.url });
    }
  }

  async removeAccount(accountId: string): Promise<CalendarList> {
    if (!this.accounts.some((a) => a.id === accountId)) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That account isn’t here any more.');
    for (const c of this.calendars.filter((x) => x.accountId === accountId)) this.forget(c.id);
    this.calendars = this.calendars.filter((c) => c.accountId !== accountId);
    this.accounts = this.accounts.filter((a) => a.id !== accountId);
    this.logins.delete(accountId);
    this.problems.delete(accountId);
    this.save();
    await this.opts.vault.remove(accountRef(accountId));
    this.tell();
    return this.list();
  }

  async addLink(typed: string, name?: string): Promise<CalendarList> {
    const url = secureUrl(typed ?? '', 'a calendar’s address');
    const ics = await this.readLink(url).catch((err: unknown) => {
      throw err instanceof ProtocolError ? err : conflict(trouble(err, new URL(url).host).replace('its calendars', 'that calendar'));
    });
    const c: SavedCalendar = { ...this.fresh((name?.trim() || readCalendar(ics).name || new URL(url).host).slice(0, 80), this.nextColor()), kind: 'link', readOnly: true };
    await this.opts.vault.put(accountRef(c.id), { url });
    this.calendars = [...this.calendars, c];
    this.save();
    const h = this.holding(c.id);
    h.items = new Map([['link', { ics, etag: null }]]);
    h.syncedAt = new Date(this.now()).toISOString();
    this.keep(c.id);
    this.tell();
    return this.list();
  }

  private async readLink(url: string): Promise<string> {
    const res = await (this.opts.fetch ?? fetch)(url, { redirect: 'follow', signal: AbortSignal.timeout(30_000), headers: { accept: 'text/calendar, */*;q=0.5' } });
    if (!res.ok) throw conflict(res.status === 404 || res.status === 410 ? 'There is no calendar at that address any more' : `That address answered with an error (${res.status})`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (res.body) {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.length;
        if (size > LINK_MAX) throw conflict('That calendar is bigger than 20 MB');
        chunks.push(chunk);
      }
    }
    const text = Buffer.concat(chunks).toString('utf8').replace(/^\ufeff/, '');
    try {
      readCalendar(text);
    } catch {
      throw conflict('That address opens a page, not a calendar. Look for a link that ends in .ics');
    }
    return text;
  }

  private login(accountId: string): Promise<DavAccount> {
    const had = this.logins.get(accountId);
    if (had) return had;
    const a = this.accounts.find((x) => x.id === accountId)!;
    const p = (async () => {
      const { password } = await this.opts.vault.get(accountRef(a.id));
      if (!password) throw conflict('The password for this account isn’t on this computer. Remove the account and add it again');
      rememberExactSecretForRedaction(password);
      return (this.opts.dav ?? realDav)({ url: a.url, username: a.username, password });
    })();
    this.logins.set(accountId, p);
    p.catch(() => this.logins.delete(accountId));
    return p;
  }

  /** Read one calendar again from where it lives. Two asks at once are one read. */
  private sync(c: SavedCalendar): Promise<void> {
    if (c.kind === 'here') return Promise.resolve();
    const had = this.syncing.get(c.id);
    if (had) return had;
    const p = (async () => {
      const h = this.holding(c.id);
      try {
        const items = new Map<string, Item>();
        if (c.kind === 'link') {
          const { url } = await this.opts.vault.get(accountRef(c.id));
          if (!url) throw conflict('Its address isn’t on this computer any more. Remove it and add it again');
          items.set('link', { ics: await this.readLink(url), etag: null });
        } else {
          const dav = await this.login(c.accountId!);
          await this.pushOurs(c, dav);
          for (const o of await dav.objects(c.url!, { start: new Date(this.range.from).toISOString(), end: new Date(this.range.to).toISOString() })) items.set(o.url, { ics: o.ics, etag: o.etag });
        }
        if (!this.calendars.includes(c)) return;
        // The same text keeps the reading of it.
        for (const [key, item] of items) {
          const old = h.items.get(key);
          if (old && old.ics === item.ics) {
            old.etag = item.etag;
            items.set(key, old);
          }
        }
        h.items = items;
        h.syncedAt = new Date(this.now()).toISOString();
        h.problem = null;
        this.keep(c.id);
      } catch (err) {
        h.problem = err instanceof ProtocolError ? err.message : trouble(err, c.kind === 'link' ? 'Its address' : new URL(c.url!).host);
        if (c.accountId) this.logins.delete(c.accountId);
      }
    })().finally(() => this.syncing.delete(c.id));
    this.syncing.set(c.id, p);
    return p;
  }

  /** What was changed here without the internet goes to the server. One that also changed there stays as it is there. */
  private async pushOurs(c: SavedCalendar, dav: DavAccount): Promise<void> {
    const h = this.holding(c.id);
    for (const [url, etag] of h.gone) {
      await dav.remove({ url, etag });
      h.gone.delete(url);
    }
    for (const [key, item] of h.items) {
      if (!item.ours) continue;
      const r = item.etag ? await dav.update({ url: key, etag: item.etag }, item.ics) : await dav.create(c.url!, key.slice(key.lastIndexOf('/') + 1), item.ics);
      if (r.status === 412) log().warn('calendar', 'an event changed offline had changed on its server too; the server’s stays');
      delete item.ours;
    }
    this.keep(c.id);
  }

  async refresh(): Promise<CalendarList> {
    if (!this.calendars.some((c) => c.kind !== 'here') && this.accounts.length === 0) return this.list();
    for (const a of this.accounts) {
      try {
        const dav = await this.login(a.id);
        const before = JSON.stringify(this.calendars);
        this.join(a.id, await dav.calendars());
        if (JSON.stringify(this.calendars) !== before) this.save();
        this.problems.delete(a.id);
      } catch (err) {
        this.problems.set(a.id, err instanceof ProtocolError ? err.message : trouble(err, new URL(a.url).host));
        this.logins.delete(a.id);
      }
    }
    await Promise.all(this.calendars.map((c) => (c.accountId && this.problems.has(c.accountId) ? undefined : this.sync(c))));
    this.tell();
    return this.list();
  }

  /* ---------------- events ---------------- */

  private reading(item: Item): ReadCalendar | null {
    let r = this.read.get(item);
    if (r === undefined) {
      try {
        r = readCalendar(item.ics);
      } catch {
        r = null;
      }
      this.read.set(item, r);
    }
    return r;
  }

  async events(from: string, to: string): Promise<CalendarEvent[]> {
    const a = new Date(from);
    const b = new Date(to);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a || b.getTime() - a.getTime() > 400 * DAY) throw bad('Ask for up to a year at a time.');
    // Looking further than what was read: read that too.
    if (a.getTime() < this.range.from || b.getTime() > this.range.to) {
      this.range = { from: Math.min(this.range.from, a.getTime() - 100 * DAY), to: Math.max(this.range.to, b.getTime() + 100 * DAY) };
      await Promise.all(this.calendars.filter((c) => c.kind === 'account').map((c) => this.sync(c)));
    }
    return this.between(a, b, this.calendars.filter((c) => !c.hidden));
  }

  private between(a: Date, b: Date, from: readonly SavedCalendar[], only?: string): CalendarEvent[] {
    const me = new Set((this.opts.post?.own() ?? []).map((x) => x.toLowerCase()));
    const out: CalendarEvent[] = [];
    for (const c of from) {
      for (const [key, item] of this.holding(c.id).items) {
        if (only !== undefined && key !== only) continue;
        const r = this.reading(item);
        if (!r) continue;
        for (const { uid, slot, organizer, guests, ...e } of eventsBetween(r, a, b)) {
          out.push({
            ...e,
            id: idOf(c.id, key, uid, slot),
            calendarId: c.id,
            readOnly: c.readOnly,
            guests: guests.filter((g) => !me.has(g.address.toLowerCase())),
            yours: !c.readOnly && (!organizer || me.has(organizer.toLowerCase())),
          });
        }
      }
    }
    return out.sort((x, y) => x.start.localeCompare(y.start) || x.title.localeCompare(y.title));
  }

  private writable(id: string): SavedCalendar {
    const c = this.find(id);
    if (c.readOnly) throw bad(`${c.name} is read only here. Change it where it comes from`);
    return c;
  }

  /** Keep this text under this key, wherever the calendar lives. Null takes it away. */
  private async put(c: SavedCalendar, key: string | null, ics: string | null): Promise<string> {
    const h = this.holding(c.id);
    if (c.kind === 'here') {
      const k = key ?? randomUUID();
      if (ics === null) h.items.delete(k);
      else h.items.set(k, { ics, etag: null });
      this.keep(c.id);
      return k;
    }
    let dav: DavAccount;
    let status = 0;
    let at = key ?? '';
    try {
      dav = await this.login(c.accountId!);
      const had = key ? h.items.get(key) : undefined;
      if (ics === null) status = (await dav.remove({ url: at, etag: had?.etag ?? null })).status;
      else if (had && key) status = (await dav.update({ url: key, etag: had.etag }, ics)).status;
      else {
        const made = await dav.create(c.url!, key ? key.slice(key.lastIndexOf('/') + 1) : `${randomUUID()}.ics`, ics);
        status = made.status;
        at = made.url;
      }
    } catch (err) {
      this.logins.delete(c.accountId!);
      if (!outOfReach(err)) throw conflict(`${trouble(err, new URL(c.url!).host)}. Nothing was changed`);
      // Kept here, and sent when the server answers again.
      const had = key ? h.items.get(key) : undefined;
      at = key ?? new URL(`${randomUUID()}.ics`, c.url!).href;
      if (ics === null) {
        h.items.delete(at);
        if (had?.etag) h.gone.set(at, had.etag);
      } else {
        h.items.set(at, { ics, etag: had?.etag ?? h.gone.get(at) ?? null, ours: true });
        h.gone.delete(at);
      }
      h.problem = trouble(err, new URL(c.url!).host);
      this.keep(c.id);
      return at;
    }
    if (status === 412 || (status === 404 && ics !== null)) {
      await this.sync(c);
      this.tell();
      throw conflict('That event was changed somewhere else first. This is how it is now');
    }
    if (status === 403) throw conflict(`${c.name} doesn’t let you change it`);
    if (status >= 400 && !(status === 404 && ics === null)) throw conflict(`The calendar server refused that (code ${status}). Nothing was changed`);
    if (ics === null) h.items.delete(at);
    else {
      // The server may have changed it on the way in, and only it knows the new version's name.
      const now = await dav.object(c.url!, at).catch(() => null);
      h.items.set(now?.url ?? at, { ics: now?.ics ?? ics, etag: now?.etag ?? null });
      if (now && now.url !== at) at = now.url;
    }
    this.keep(c.id);
    return at;
  }

  private remember(steps: Array<{ calendarId: string; key: string; before: string | null }>): string {
    const token = randomUUID();
    this.undos.set(token, steps);
    if (this.undos.size > 20) this.undos.delete(this.undos.keys().next().value!);
    return token;
  }

  async saveEvent(raw: CalendarEventInput): Promise<{ undo: string; id: string | null; told: number }> {
    const input = checked(raw);
    const to = this.writable(input.calendarId);
    const host = this.opts.post?.from() ?? null;
    if (input.send && input.guests?.length && !host) throw conflict('Add your email first, so the invite has somewhere to come from');
    const done = async (undo: string, cal: SavedCalendar, key: string, uid: string, slot: string): Promise<{ undo: string; id: string | null; told: number }> => {
      let id = idOf(cal.id, key, uid, slot);
      try {
        id = this.one(id).event.id;
      } catch {
        // Moved further than a month from where it was: it has the id it had.
      }
      this.tell();
      return { undo, id, told: input.send ? await this.tellGuests(id) : 0 };
    };
    if (!input.id) {
      const uid = `${randomUUID()}@lobstack`;
      const key = await this.put(to, null, newEvent(input, uid, host));
      return done(this.remember([{ calendarId: to.id, key, before: null }]), to, key, uid, '');
    }
    const at = placeOf(input.id);
    const from = this.writable(at.calendarId);
    const item = this.holding(from.id).items.get(at.key);
    if (!item) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That event isn’t there any more.');
    let ics: string;
    try {
      ics = changedEvent(item.ics, at.uid, at.slot, input.scope === 'all' ? 'all' : 'this', input, host);
    } catch (err) {
      log().warn('calendar', 'an event could not be changed', { err });
      throw conflict('That event is written in a way this calendar can’t change. Change it where it was made');
    }
    const before = item.ics;
    if (from.id !== to.id && (input.scope === 'all' || !at.slot)) {
      // Into the new one first: if that fails, nothing is lost.
      const key = await this.put(to, null, ics);
      await this.put(from, at.key, null);
      return done(this.remember([{ calendarId: from.id, key: at.key, before }, { calendarId: to.id, key, before: null }]), to, key, at.uid, at.slot);
    }
    const key = await this.put(from, at.key, ics);
    return done(this.remember([{ calendarId: from.id, key, before }]), from, key, at.uid, at.slot);
  }

  /* ---------------- guests ---------------- */

  /** One time of an event, as it is now. */
  one(id: string): { calendar: SavedCalendar; at: ReturnType<typeof placeOf>; item: Item; event: CalendarEvent } {
    const at = placeOf(id);
    const calendar = this.find(at.calendarId);
    const item = this.holding(calendar.id).items.get(at.key);
    const first = item && this.reading(item)?.events.find((e) => e.uid === at.uid)?.start;
    const around = at.slot ? new Date(at.slot).getTime() : first instanceof Date ? first.getTime() : Number.NaN;
    // A changed time of it can sit a month from where it was meant to be.
    const near = item && !Number.isNaN(around) ? this.between(new Date(around - 40 * DAY), new Date(around + 40 * DAY), [calendar], at.key).filter((e) => placeOf(e.id).uid === at.uid) : [];
    const event = near.find((e) => e.id === id) ?? (at.slot ? undefined : near[0]);
    if (!item || !event) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That event isn’t there any more.');
    return { calendar, at, item, event };
  }

  /** Email the guests this event as it is now. How many were told. */
  async tellGuests(id: string): Promise<number> {
    const { calendar, at, item, event } = this.one(id);
    const post = this.opts.post;
    if (!event.guests.length) return 0;
    if (!event.yours) throw bad('Only the person whose meeting it is can tell its guests');
    if (!post?.from()) throw conflict('Add your email first, so the invite has somewhere to come from');
    const fresh = event.guests.every((g) => g.answer === 'out');
    await post.invite({ to: event.guests, subject: `${fresh ? 'Invitation' : 'Updated'}: ${event.title}`, text: `${event.title}\n${whenOf(event)}${event.place ? `\n${event.place}` : ''}${event.notes ? `\n\n${event.notes}` : ''}`, ics: invitation(item.ics, at.uid, at.slot, 'REQUEST'), method: 'REQUEST' });
    if (event.guests.some((g) => g.answer === 'out')) await this.put(calendar, at.key, toldAll(item.ics, at.uid, at.slot));
    this.tell();
    return event.guests.length;
  }

  /** A guest's calendar app answered by email. False when it isn't about an event here. */
  async takeAnswer(ics: string, from: string): Promise<boolean> {
    const a = answerIn(ics);
    // Everyone answers for themselves.
    if (!a || a.address.toLowerCase() !== from.toLowerCase()) return false;
    for (const c of this.calendars) {
      if (c.readOnly) continue;
      for (const [key, item] of this.holding(c.id).items) {
        if (!item.ics.includes(a.uid)) continue;
        const next = withAnswer(item.ics, a);
        if (!next) continue;
        await this.put(c, key, next);
        this.tell();
        return true;
      }
    }
    return false;
  }

  /** What an agent wrote for a meeting goes in its notes. */
  async prepared(id: string, notes: string): Promise<void> {
    const { calendar, at, item } = this.one(id);
    await this.put(calendar, at.key, preparedWith(item.ics, at.uid, at.slot, notes));
    this.tell();
  }

  /** Meetings about to start that somebody is still to get ready for. */
  toPrepare(withinMs = 60 * 60_000): CalendarEvent[] {
    const now = this.now();
    return this.between(new Date(now), new Date(now + withinMs), this.calendars.filter((c) => !c.readOnly)).filter((e) => e.prep && !e.prep.done && !e.allDay && new Date(e.start).getTime() > now);
  }

  /**
   * When people are busy. Only from a calendar they share with this one, which
   * is to say one that is here under their name or address; null for the rest.
   */
  busy(people: ReadonlyArray<{ name: string; address: string }>, from: string, to: string): CalendarBusy {
    const a = new Date(from);
    const b = new Date(to);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a || b.getTime() - a.getTime() > 60 * DAY) throw bad('Ask for up to two months at a time.');
    const out: CalendarBusy = {};
    for (const p of people.slice(0, 60)) {
      const names = new Set([p.address.toLowerCase(), p.name.trim().toLowerCase()].filter(Boolean));
      const theirs = this.calendars.filter((c) => c.kind !== 'here' && names.has(c.name.trim().toLowerCase()));
      out[p.address] = theirs.length ? this.between(a, b, theirs).filter((e) => !e.allDay).map(({ start, end }) => ({ start, end })) : null;
    }
    return out;
  }

  /** Events from an .ics file, into a calendar on this computer. One that is there already is left alone. */
  bring(text: string): number {
    const mine = this.calendars.filter((x) => x.kind === 'here');
    const c = mine.find((x) => x.name === 'Personal') ?? mine[0];
    if (!c) throw conflict('Add a calendar on this computer first');
    const h = this.holding(c.id);
    const had = new Set([...h.items.values()].flatMap((x) => [...readCalendar(x.ics).lines.keys()]));
    const came = eachEvent(text).filter((x) => !had.has(x.uid));
    for (const x of came) h.items.set(randomUUID(), { ics: x.ics, etag: null });
    if (came.length > 0) {
      this.keep(c.id);
      this.tell();
    }
    return came.length;
  }

  async deleteEvent(id: string, scope: 'this' | 'all', tell = false): Promise<{ undo: string; told: number }> {
    const at = placeOf(id);
    const c = this.writable(at.calendarId);
    const item = this.holding(c.id).items.get(at.key);
    if (!item) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That event isn’t there any more.');
    const before = item.ics;
    const guests = tell ? this.one(id).event.guests.filter((g) => g.answer !== 'out') : [];
    if (guests.length) {
      const post = this.opts.post;
      if (!post?.from()) throw conflict('Add your email first, so there is an address to tell them from');
      const { event } = this.one(id);
      await post.invite({ to: guests, subject: `Canceled: ${event.title}`, text: `${event.title}\n${whenOf(event)}\n\nThis is off.`, ics: invitation(item.ics, at.uid, scope === 'all' ? '' : at.slot, 'CANCEL'), method: 'CANCEL' });
    }
    const key = await this.put(c, at.key, at.slot && scope !== 'all' ? withoutSlot(item.ics, at.uid, at.slot) : null);
    this.tell();
    return { undo: this.remember([{ calendarId: c.id, key, before }]), told: guests.length };
  }

  async undo(token: string): Promise<void> {
    const steps = this.undos.get(token);
    if (!steps) throw conflict('That can’t be undone any more');
    this.undos.delete(token);
    for (const s of steps) await this.put(this.find(s.calendarId), s.key, s.before);
    this.tell();
  }
}

// eslint-disable-next-line no-control-regex
const plain = (name: string): string => String(name ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 80) || 'Calendar';
// eslint-disable-next-line no-control-regex
const plainName = (name: unknown): string => String(name ?? '').replace(/[\u0000-\u001f"]/g, ' ').trim().slice(0, 100);
const hex = (c: string | undefined): string | null => (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c ?? '') ? c!.slice(0, 7).toUpperCase() : null);

/** "Thursday, December 24, 2:00 to 3:00 PM", for the words of an invite. */
function whenOf(e: CalendarEvent): string {
  if (e.allDay) return new Date(`${e.start}T00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const s = new Date(e.start);
  const clock = (d: Date): string => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `${s.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}, ${clock(s)} to ${clock(new Date(e.end))}`;
}

const GUEST = /^[^\s@<>"(),;:]+@[^\s@<>"(),;:]+$/;

function checked(e: CalendarEventInput): CalendarEventInput {
  const shape = e?.allDay ? /^\d{4}-\d\d-\d\d$/ : /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/;
  if (!shape.test(e?.start ?? '') || !shape.test(e?.end ?? '') || (e.allDay ? e.end <= e.start : e.end < e.start)) throw bad('An event ends after it starts.');
  try {
    new Intl.DateTimeFormat('en', { timeZone: e.zone });
  } catch {
    throw bad('That is not a time zone.');
  }
  const repeats = ['', 'daily', 'weekdays', 'weekly', 'two', 'monthly', 'yearly'];
  if (e.repeat !== undefined && !repeats.includes(e.repeat)) throw bad('That is not a way to repeat.');
  if (e.guests) {
    if (!Array.isArray(e.guests) || e.guests.length > 100) throw bad('That is more than 100 guests. Make two events');
    for (const g of e.guests) if (!GUEST.test(String(g?.address ?? ''))) throw bad(`“${String(g?.address ?? g?.name ?? '').slice(0, 80)}” isn’t an email address`);
  }
  const guests = e.guests?.map((g) => ({ name: plainName(g.name), address: g.address }));
  const prep = e.prep ? { botId: String(e.prep.botId).replace(/[^\w-]/g, ''), name: plainName(e.prep.name) || 'An agent' } : e.prep;
  const remind = e.remind === null || e.remind === undefined ? null : Math.max(0, Math.min(40_320, Math.round(Number(e.remind) || 0)));
  return { ...e, title: String(e.title ?? '').slice(0, 500), place: String(e.place ?? '').slice(0, 1_000), notes: String(e.notes ?? '').slice(0, 20_000), remind, ...(guests ? { guests } : {}), ...(prep !== undefined ? { prep } : {}) };
}
