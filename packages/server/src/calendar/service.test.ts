import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CalendarEventInput } from '@harness/core';
import { memoryVault, type SecretVault } from '../vault.js';
import { calendarHandlers } from '../rpcCalendar.js';
import type { RpcDeps } from '../rpc.js';
import type { DavAccount } from './dav.js';
import { CalendarStore, type CalendarServiceOptions, type Post } from './service.js';
import { eventsBetween, readCalendar, repeatOf } from './ics.js';

const ZONE = 'America/Chicago';
const NOW = Date.UTC(2027, 2, 1);
let dir = '';
let vault: SecretVault;
let store: CalendarStore;
const made = (more: Partial<CalendarServiceOptions> = {}): CalendarStore => new CalendarStore({ dir, vault, changed: () => undefined, timers: false, now: () => NOW, ...more });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cal-'));
  vault = memoryVault();
  store = made();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const event = (more: Partial<CalendarEventInput> = {}): CalendarEventInput => ({ calendarId: store.list().calendars[0]!.id, title: 'Stand-up', allDay: false, start: '2027-03-08T09:00', end: '2027-03-08T09:30', zone: ZONE, place: '', notes: '', remind: 10, ...more });
const week = (): ReturnType<CalendarStore['events']> => store.events('2027-03-11T00:00:00Z', '2027-03-18T00:00:00Z');
const starts = async (): Promise<string[]> => (await week()).map((e) => e.start.slice(5, 16));

describe('the person’s calendars', () => {
  it('are refused to anyone who is not at this computer, every method', async () => {
    const sam = { caller: { name: 'Sam', role: 'admin', kind: 'person' }, calendar: store } as unknown as RpcDeps;
    for (const [name, handler] of Object.entries(calendarHandlers)) {
      await expect((handler as (p: unknown, d: RpcDeps) => Promise<unknown>)({}, sam), name).rejects.toThrow(/someone else's computer/);
    }
  });

  it('start with two empty ones, and never an event', async () => {
    expect(store.list().calendars.map((c) => c.name)).toEqual(['Work', 'Personal']);
    expect(await week()).toEqual([]);
  });

  it('take the events of a file, zones and repeats and all, once', async () => {
    const zone = 'BEGIN:VTIMEZONE\r\nTZID:America/Chicago\r\nBEGIN:STANDARD\r\nDTSTART:20261101T020000\r\nTZOFFSETFROM:-0500\r\nTZOFFSETTO:-0600\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:20270314T020000\r\nTZOFFSETFROM:-0600\r\nTZOFFSETTO:-0500\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE';
    const file = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Old//EN\r\nMETHOD:PUBLISH\r\n${zone}\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART;TZID=America/Chicago:20270311T090000\r\nDTEND;TZID=America/Chicago:20270311T100000\r\nRRULE:FREQ=DAILY;COUNT=2\r\nSUMMARY:Gym\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b\r\nDTSTART:20270315T150000Z\r\nDTEND:20270315T160000Z\r\nSUMMARY:Call\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    expect(store.bring(file)).toBe(2);
    expect(await starts()).toEqual(['03-11T15:00', '03-12T15:00', '03-15T15:00']);
    expect(store.bring(file)).toBe(0);
    expect((await week()).length).toBe(3);
    expect(() => store.bring('hello')).toThrow();
  });

  it('keep nine o’clock at nine o’clock when the clocks change', async () => {
    await store.saveEvent(event({ repeat: 'weekdays' }));
    // Central time went from UTC-6 to UTC-5 on Sunday the 14th.
    expect(await starts()).toEqual(['03-11T15:00', '03-12T15:00', '03-15T14:00', '03-16T14:00', '03-17T14:00']);
  });

  it('change just one of a repeating event, take one out, and put it back', async () => {
    await store.saveEvent(event({ repeat: 'weekdays' }));
    const tuesday = (await week())[3]!;
    await store.saveEvent(event({ id: tuesday.id, scope: 'this', start: '2027-03-16T11:00', end: '2027-03-16T12:00' }));
    expect(await starts()).toEqual(['03-11T15:00', '03-12T15:00', '03-15T14:00', '03-16T16:00', '03-17T14:00']);
    const { undo } = await store.deleteEvent((await week())[4]!.id, 'this');
    expect(await starts()).toHaveLength(4);
    await store.undo(undo);
    expect(await starts()).toHaveLength(5);
    await expect(store.undo(undo)).rejects.toThrow(/can’t be undone/);
  });

  it('change every one, and what was changed or skipped stays so', async () => {
    await store.saveEvent(event({ repeat: 'weekdays' }));
    await store.deleteEvent((await week())[4]!.id, 'this');
    await store.saveEvent(event({ id: (await week())[3]!.id, scope: 'this', title: 'Longer', start: '2027-03-16T09:00', end: '2027-03-16T10:00' }));
    await store.saveEvent(event({ id: (await week())[1]!.id, scope: 'all', start: '2027-03-12T10:00', end: '2027-03-12T10:30' }));
    const got = await week();
    expect(got.map((e) => e.start.slice(5, 16))).toEqual(['03-11T16:00', '03-12T16:00', '03-15T15:00', '03-16T14:00', ]);
    expect(got[3]!.title).toBe('Longer');
  });

  it('move a weekly event to another day, all of it', async () => {
    await store.saveEvent(event({ repeat: 'weekly' }));
    const [monday] = await week();
    await store.saveEvent(event({ id: monday!.id, scope: 'all', start: '2027-03-16T09:00', end: '2027-03-16T09:30' }));
    expect(await starts()).toEqual(['03-16T14:00']);
    expect((await week())[0]!.repeat).toBe('weekly');
  });

  it('hold whole days, whatever zone the computer is in', async () => {
    await store.saveEvent(event({ allDay: true, title: 'Trip', start: '2027-03-13', end: '2027-03-15' }));
    expect(await week()).toMatchObject([{ allDay: true, start: '2027-03-13', end: '2027-03-15', repeats: false }]);
    await store.saveEvent(event({ id: (await week())[0]!.id, scope: 'all', title: 'Trip', start: '2027-03-13T08:00', end: '2027-03-13T09:00' }));
    expect(await week()).toMatchObject([{ allDay: false, start: '2027-03-13T14:00:00.000Z' }]);
  });

  it('refuse what is not an event', async () => {
    await expect(store.saveEvent(event({ end: '2027-03-08T08:00' }))).rejects.toThrow(/ends after it starts/);
    await expect(store.saveEvent(event({ zone: 'Mars/Base' }))).rejects.toThrow(/time zone/);
    await expect(store.deleteEvent('nonsense', 'all')).rejects.toThrow(/not an event/);
  });

  it('are still there after a restart, and a file that will not open is never written over', async () => {
    await store.saveEvent(event());
    store = made();
    expect(await store.events('2027-03-08T00:00:00Z', '2027-03-09T00:00:00Z')).toHaveLength(1);
    const file = join(dir, 'calendars', `${store.list().calendars[0]!.id}.json`);
    writeFileSync(file, '{ half');
    store = made();
    await expect(store.saveEvent(event())).rejects.toThrow(/could not be read/);
    expect(readFileSync(file, 'utf8')).toBe('{ half');
  });
});

/** A CalDAV server in memory, with versions. */
class Dav implements DavAccount {
  objectsAt = new Map<string, { etag: number; ics: string }>();
  n = 0;
  list = [{ url: 'https://dav.example/home/', name: 'Home', color: '#ff2968ff' }];
  async calendars() { return this.list; }
  async objects(c: string) { return [...this.objectsAt].filter(([u]) => u.startsWith(c)).map(([url, o]) => ({ url, etag: String(o.etag), ics: o.ics })); }
  async object(_c: string, url: string) { const o = this.objectsAt.get(url); return o ? { url, etag: String(o.etag), ics: o.ics } : null; }
  async create(c: string, name: string, ics: string) { const url = c + name; this.objectsAt.set(url, { etag: ++this.n, ics }); return { status: 201, url }; }
  async update(o: { url: string; etag: string | null }, ics: string) {
    if (String(this.objectsAt.get(o.url)?.etag) !== o.etag) return { status: 412 };
    this.objectsAt.set(o.url, { etag: ++this.n, ics });
    return { status: 204 };
  }
  async remove(o: { url: string }) { this.objectsAt.delete(o.url); return { status: 204 }; }
}

describe('a calendar account', () => {
  const login = { service: 'other' as const, username: 'dana', password: 'a-long-password', url: 'https://dav.example' };
  it('reads and writes its server, and keeps the password in the vault', async () => {
    const dav = new Dav();
    store = made({ dav: async () => dav });
    const l = await store.addAccount(login);
    const home = l.calendars.find((c) => c.kind === 'account')!;
    expect(home).toMatchObject({ name: 'Home', color: '#FF2968', readOnly: false });
    expect(readFileSync(join(dir, 'calendars.json'), 'utf8')).not.toContain('a-long-password');
    await store.saveEvent(event({ calendarId: home.id }));
    expect([...dav.objectsAt.values()][0]!.ics).toContain('BEGIN:VTIMEZONE');
    const [e] = await store.events('2027-03-08T00:00:00Z', '2027-03-09T00:00:00Z');
    /* Changed on a phone in the meantime: refused, and shown as it now is. */
    const [url, had] = [...dav.objectsAt][0]!;
    dav.objectsAt.set(url, { etag: 99, ics: had.ics.replace('Stand-up', 'From the phone') });
    await expect(store.saveEvent(event({ id: e!.id, calendarId: home.id, title: 'Mine' }))).rejects.toThrow(/changed somewhere else/);
    expect((await store.events('2027-03-08T00:00:00Z', '2027-03-09T00:00:00Z'))[0]!.title).toBe('From the phone');
    await store.removeAccount(l.accounts[0]!.id);
    expect(store.list()).toMatchObject({ accounts: [], calendars: [{ kind: 'here' }, { kind: 'here' }] });
    expect(dav.objectsAt.size).toBe(1);
  });

  it('will not send a password without encryption', async () => {
    await expect(store.addAccount({ ...login, url: 'http://dav.example' })).rejects.toThrow(/https/);
  });
});

const FEED = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:School', 'BEGIN:VEVENT', 'UID:a', 'DTSTAMP:20260101T000000Z', 'DTSTART;TZID=Central Standard Time:20270311T150000', 'DTEND;TZID=Central Standard Time:20270311T160000', 'RRULE:FREQ=WEEKLY;BYDAY=TH;COUNT=4', 'SUMMARY:Choir', 'X-KEEP:me', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');

describe('a calendar by link', () => {
  it('is read, never written, and its address is kept like a password', async () => {
    store = made({ fetch: (async () => new Response(FEED)) as typeof fetch });
    await store.addLink('webcal://cal.example/private-abc123/basic.ics');
    expect(store.list().calendars.at(-1)).toMatchObject({ kind: 'link', name: 'School', readOnly: true });
    expect(readFileSync(join(dir, 'calendars.json'), 'utf8')).not.toContain('abc123');
    const [choir] = await store.events('2027-03-18T00:00:00Z', '2027-03-20T00:00:00Z');
    expect(choir).toMatchObject({ title: 'Choir', start: '2027-03-18T20:00:00.000Z', repeat: null, readOnly: true });
    await expect(store.deleteEvent(choir!.id, 'all')).rejects.toThrow(/read only/);
  });
  it('says when the address is a page', async () => {
    store = made({ fetch: (async () => new Response('<html>')) as typeof fetch });
    await expect(store.addLink('https://cal.example/')).rejects.toThrow(/opens a page/);
    await expect(store.addLink('http://cal.example/a.ics')).rejects.toThrow(/https/);
  });
});

describe('reading how something repeats', () => {
  it('knows the choices however another app wrote them', () => {
    const thursday = null;
    expect(repeatOf('FREQ=WEEKLY;WKST=SU;BYDAY=FR,MO,TU,WE,TH', thursday)).toBe('weekdays');
    expect(repeatOf('FREQ=DAILY;INTERVAL=1', thursday)).toBe('daily');
    expect(repeatOf('FREQ=WEEKLY;COUNT=4', thursday)).toBeNull();
    expect(repeatOf(undefined, thursday)).toBe('');
  });
  it('does not stop at an event it cannot read', () => {
    const got = eventsBetween(readCalendar(FEED), new Date('2027-03-01'), new Date('2027-05-01'));
    expect(got).toHaveLength(4);
  });
});

describe('guests', () => {
  const letters: Array<Parameters<Post['invite']>[0]> = [];
  const post: Post = { from: () => ({ name: 'Dana', address: 'dana@example.com' }), own: () => ['dana@example.com'], invite: async (m) => void letters.push(m) };
  const priya = { name: 'Priya Nair', address: 'priya@acme.example' };
  const day = (): ReturnType<CalendarStore['events']> => store.events('2027-03-08T00:00:00Z', '2027-03-09T00:00:00Z');
  const reply = (uid: string, address: string, said = 'ACCEPTED'): string => ['BEGIN:VCALENDAR', 'METHOD:REPLY', 'BEGIN:VEVENT', `UID:${uid}`, `ATTENDEE;PARTSTAT=${said}:mailto:${address}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  beforeEach(() => {
    letters.length = 0;
    store = made({ post });
  });

  it('hear nothing until the person says send, and are told once', async () => {
    const { id, told } = await store.saveEvent(event({ guests: [priya] }));
    expect([told, letters.length]).toEqual([0, 0]);
    expect((await day())[0]).toMatchObject({ yours: true, guests: [{ ...priya, answer: 'out' }] });
    expect(await store.tellGuests(id!)).toBe(1);
    expect(letters[0]).toMatchObject({ method: 'REQUEST', subject: 'Invitation: Stand-up', to: [{ address: priya.address }] });
    expect(letters[0]!.ics).not.toContain('X-LOBSTACK');
    expect(letters[0]!.ics).not.toContain('VALARM');
    expect((await day())[0]!.guests[0]!.answer).toBe('waiting');
  });

  it('answer for themselves, and nobody else', async () => {
    await store.saveEvent(event({ guests: [priya], send: true }));
    const uid = /UID:(\S+)/.exec(letters[0]!.ics)![1]!;
    expect(await store.takeAnswer(reply(uid, priya.address), 'someone@else.example')).toBe(false);
    expect((await day())[0]!.guests[0]!.answer).toBe('waiting');
    expect(await store.takeAnswer(reply(uid, priya.address), 'Priya@acme.example')).toBe(true);
    expect((await day())[0]!.guests[0]!.answer).toBe('yes');
    expect(await store.takeAnswer(reply('other', priya.address), priya.address)).toBe(false);
  });

  it('are told when it is off, only if the person says so and only if they knew', async () => {
    await store.saveEvent(event({ guests: [priya] }));
    expect(await store.deleteEvent((await day())[0]!.id, 'all', true)).toMatchObject({ told: 0 });
    await store.saveEvent(event({ guests: [priya], send: true }));
    const { undo, told } = await store.deleteEvent((await day())[0]!.id, 'all', true);
    expect(told).toBe(1);
    expect(letters.at(-1)).toMatchObject({ method: 'CANCEL', subject: 'Canceled: Stand-up' });
    expect(letters.at(-1)!.ics).toContain('STATUS:CANCELLED');
    await store.undo(undo);
    expect(await day()).toHaveLength(1);
  });

  it('are only free or busy where a calendar of theirs is here', async () => {
    const feed = FEED.replace('X-WR-CALNAME:School', 'X-WR-CALNAME:Priya Nair');
    store = made({ post, fetch: (async () => new Response(feed)) as typeof fetch });
    await store.addLink('https://cal.example/p.ics');
    const got = store.busy([priya, { name: 'Tom', address: 'tom@acme.example' }], '2027-03-18T00:00:00Z', '2027-03-20T00:00:00Z');
    expect(got).toEqual({ 'priya@acme.example': [{ start: '2027-03-18T20:00:00.000Z', end: '2027-03-18T21:00:00.000Z' }], 'tom@acme.example': null });
  });

  it('and who gets it ready is asked an hour before, once', async () => {
    const at = Date.parse('2027-03-08T14:30:00Z');
    store = made({ post, now: () => at });
    await store.saveEvent(event({ notes: 'Mine', prep: { botId: 'b1', name: 'Scout' } }));
    const [e] = store.toPrepare();
    expect(e).toMatchObject({ prep: { botId: 'b1', name: 'Scout', done: false } });
    await store.prepared(e!.id, 'Ask about the price');
    expect(store.toPrepare()).toEqual([]);
    expect((await day())[0]!.notes).toBe('Mine\n\nAsk about the price');
  });
});

describe('a calendar account without the internet', () => {
  it('keeps changes here and sends them when its server answers', async () => {
    const dav = new Dav();
    let away = false;
    const gone = (): never => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); };
    store = made({ dav: async () => (away ? gone() : new Proxy(dav, { get: (d, k) => (typeof d[k as keyof Dav] === 'function' ? (...a: unknown[]) => (away ? gone() : (d[k as keyof Dav] as (...x: unknown[]) => unknown).apply(d, a)) : d[k as keyof Dav]) })) });
    const home = (await store.addAccount({ service: 'other', username: 'dana', password: 'a-long-password', url: 'https://dav.example' })).calendars.find((c) => c.kind === 'account')!;
    await store.saveEvent(event({ calendarId: home.id, title: 'Old' }));
    away = true;
    const day = (): ReturnType<CalendarStore['events']> => store.events('2027-03-08T00:00:00Z', '2027-03-09T00:00:00Z');
    const [old] = await day();
    await store.saveEvent(event({ calendarId: home.id, title: 'New' }));
    await store.deleteEvent(old!.id, 'all');
    expect((await day()).map((e) => e.title)).toEqual(['New']);
    expect([...dav.objectsAt.values()][0]!.ics).toContain('Old');
    away = false;
    await store.refresh();
    expect([...dav.objectsAt.values()].map((o) => /SUMMARY:(.*)/.exec(o.ics)![1]!.trim())).toEqual(['New']);
    expect((await day()).map((e) => e.title)).toEqual(['New']);
    expect(store.list().calendars.find((c) => c.id === home.id)!.problem).toBeNull();
  });
});
