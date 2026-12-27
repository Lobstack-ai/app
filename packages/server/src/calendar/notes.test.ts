import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from '../bus.js';
import { ConnectorManager } from '../connectors/manager.js';
import { FakeMail, fakeWire } from '../mail/fakeMail.js';
import { MailService } from '../mail/service.js';
import { Orchestrator } from '../orchestrator.js';
import { seedIfEmpty } from '../seed.js';
import { memoryVault } from '../vault.js';
import { MeetingNotesDesk, plainNotes } from './notes.js';
import { CalendarStore } from './service.js';

const NOW = Date.UTC(2027, 2, 8, 14);
const tls = (host: string, port: number) => ({ host, port, security: 'tls' as const });
const priya = { name: 'Priya Nair', address: 'priya@acme.example' };
const tom = { name: 'Tom Okafor', address: 'tom@acme.example' };
let dir = '';
let store: Store;
let orchestrator: Orchestrator;
let server: FakeMail;
let sent: Array<{ to: string[]; raw: string }>;
let mail: MailService;
let calendar: CalendarStore;
let notes: MeetingNotesDesk;
let bot = '';
let event = '';
let clock = NOW;
let writeUp: string | null = null;
const said: string[] = [];
const make = (): MeetingNotesDesk =>
  new MeetingNotesDesk({ file: join(dir, 'meeting-notes.json'), calendar, mail, desk: { ask: async () => writeUp }, home: (id) => (store.bots.get(id) ? { id: 'w', store, bus: new EventBus(), orchestrator } : undefined), changed: () => undefined, say: (w) => void said.push(w), documents: join(dir, 'Documents'), now: () => clock, timers: false });

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'notes-'));
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  const bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  seedIfEmpty(store, bus);
  bot = store.bots.findByName('Ops')!.id;
  server = new FakeMail();
  sent = [];
  said.length = 0;
  clock = NOW;
  writeUp = null;
  mail = new MailService({ file: join(dir, 'mail.json'), vault: memoryVault(), changed: () => undefined, wire: fakeWire(server, sent), downloads: dir, watch: false });
  await mail.add({ kind: 'other', name: 'Dana Reyes', address: 'dana@example.com', password: 'right-password', imap: tls('imap.example.com', 993), smtp: tls('smtp.example.com', 465) });
  calendar = new CalendarStore({ dir, vault: memoryVault(), changed: () => undefined, timers: false, now: () => clock, post: { from: () => ({ name: 'Dana', address: 'dana@example.com' }), own: () => ['dana@example.com'], invite: async () => undefined } });
  event = (await calendar.saveEvent({ calendarId: calendar.list().calendars[0]!.id, title: 'Acme call', allDay: false, start: '2027-03-08T09:00', end: '2027-03-08T10:00', zone: 'America/Chicago', place: '', notes: '', remind: null, guests: [priya, tom], send: true })).id!;
  notes = make();
});
afterEach(async () => {
  await orchestrator.shutdown();
  mail.stop();
  rmSync(dir, { recursive: true, force: true });
});
const asked = (): string => /Message-ID: (\S+)/i.exec(sent[0]!.raw)![1]!;
const answers = async (from: string, text: string): Promise<void> => {
  server.put('INBOX', { id: `<${from}>`, refs: asked(), from, text });
  await notes.saw(await mail.look(mail.accounts()[0]!.id, 'inbox', 10));
};

describe('meeting notes', () => {
  it('start only when everyone was told and every one of them said yes', async () => {
    const n = await notes.tellEveryone(event, bot, 'Ops will write down what is decided. Okay?');
    expect(sent[0]!.to).toEqual([priya.address, tom.address]);
    expect(n).toMatchObject({ state: 'told', people: [{ ok: null }, { ok: null }] });
    await expect(notes.act(n.id, 'start')).rejects.toThrow('Waiting for Priya and Tom');
    await answers(priya.address, 'Yes, fine by me');
    await answers(tom.address, 'Hm, what is this?');
    await expect(notes.act(n.id, 'start')).rejects.toThrow('Waiting for Tom');
    await answers('stranger@x.example', 'Yes');
    await expect(notes.act(n.id, 'start')).rejects.toThrow('Waiting for Tom');
    expect(() => notes.line(n.id, 'Me', 'Hello')).toThrow(/paused/);
    notes.answer(n.id, tom.address, true);
    expect(await notes.act(n.id, 'start')).toMatchObject({ state: 'live' });
    expect(said).toEqual(['Everyone is okay with notes in Acme call']);
  });

  it('stay off after one no, and stop at once when somebody changes their mind', async () => {
    const n = await notes.tellEveryone(event, bot, 'Okay?');
    await answers(tom.address, 'No thanks');
    notes.answer(n.id, priya.address, true);
    await expect(notes.act(n.id, 'start')).rejects.toThrow('Tom said no');
    notes.answer(n.id, tom.address, true);
    await notes.act(n.id, 'start');
    expect(notes.answer(n.id, priya.address, false).state).toBe('told');
    expect(() => notes.line(n.id, 'Me', 'Hello')).toThrow(/paused/);
  });

  it('write down words, count only the time they were on, and are written up', async () => {
    const n = await notes.tellEveryone(event, bot, 'Okay?');
    for (const p of [priya, tom]) notes.answer(n.id, p.address, true);
    await notes.act(n.id, 'start');
    notes.line(n.id, 'Priya Nair', 'let’s go with forty seats');
    notes.line(n.id, 'Tom Okafor', "I'll send the contract by Friday.");
    clock += 60_000;
    await notes.act(n.id, 'pause');
    clock += 600_000;
    // Closed and opened again: paused, not listening.
    await notes.act(n.id, 'go');
    notes = make();
    expect(notes.list()[0]).toMatchObject({ state: 'paused', ranMs: 60_000, lines: [{ text: 'Let’s go with forty seats' }, {}] });
    writeUp = '{"summary":"Forty seats, contract on Friday.","decisions":["Forty seats"],"todos":[{"task":"Send the contract by Friday","who":"Tom"}]}';
    await notes.act(n.id, 'stop');
    await vi.waitFor(() => expect(notes.list()[0]).toMatchObject({ state: 'done', busy: false, sum: 'Forty seats, contract on Friday.' }));
    const { doc } = await notes.saveDoc(n.id);
    expect(readFileSync(doc!.path, 'utf8')).toContain('- [ ] Tom: Send the contract by Friday');
  });

  it('are emailed only after a yes in Approvals, and can be asked again after a no', async () => {
    const n = await notes.tellEveryone(event, bot, 'Okay?');
    for (const p of [priya, tom]) notes.answer(n.id, p.address, true);
    await notes.act(n.id, 'start');
    notes.line(n.id, 'Priya Nair', 'We agreed on May');
    await notes.act(n.id, 'stop');
    await vi.waitFor(() => expect(notes.list()[0]!.busy).toBe(false));
    expect(notes.send(n.id).sent).toBe(true);
    expect(sent).toHaveLength(1);
    await orchestrator.decideApproval(store.approvals.listPending()[0]!.id, 'deny');
    expect(notes.list()[0]!.sent).toBe(false);
    notes.send(n.id);
    await orchestrator.decideApproval(store.approvals.listPending()[0]!.id, 'approve_once');
    expect(sent[1]!.to).toEqual([priya.address, tom.address]);
    expect(sent[1]!.raw).toContain('Notes from Acme call');
  });

  it('leave nothing behind when nothing was said, or when they are thrown away', async () => {
    const n = await notes.tellEveryone(event, bot, 'Okay?');
    for (const p of [priya, tom]) notes.answer(n.id, p.address, true);
    await notes.act(n.id, 'start');
    expect(await notes.act(n.id, 'stop')).toBeNull();
    expect(JSON.parse(readFileSync(join(dir, 'meeting-notes.json'), 'utf8'))).toEqual({ notes: [] });
    expect(existsSync(join(dir, 'Documents'))).toBe(false);
  });

  it('read decisions and tasks from the lines when no model can', () => {
    expect(plainNotes([{ who: 'Priya Nair', text: "Then let's use the May date." }, { who: 'Tom Okafor', text: "Good, I'll book the room" }], 'Dana')).toEqual({ sum: 'One decision and one thing to do, from Priya and Tom', decided: ['Use the May date'], todo: [{ text: 'Book the room', who: 'Tom Okafor', done: false, givenTo: null }] });
  });
});
