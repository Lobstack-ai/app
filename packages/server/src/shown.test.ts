import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanAccess, guessName, shownFits, shownName, shownTitle, shownWords, type ShownAsk } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { FakeMail, fakeWire } from './mail/fakeMail.js';
import { MailService } from './mail/service.js';
import { Orchestrator } from './orchestrator.js';
import { handlers, type RpcDeps } from './rpc.js';
import { seedIfEmpty } from './seed.js';
import { ShownJobs } from './shown.js';
import { Trash } from './trash.js';
import { memoryVault } from './vault.js';

const tls = (host: string, port: number) => ({ host, port, security: 'tls' as const });
let dir = '';
let store: Store;
let orchestrator: Orchestrator;
let server: FakeMail;
let sent: Array<{ to: string[]; raw: string }>;
let mail: MailService;
let shown: ShownJobs;
let account = '';
let bot = { id: '', name: '' };
let said: string[] = [];
let paused = false;
let finance = '';
let downloads = '';
let bus: EventBus;
const make = (): ShownJobs =>
  new ShownJobs({
    file: join(dir, 'shown.json'),
    mail,
    desk: { ask: async () => 'Thanks, paid today.\n\nDana' },
    trash: () => new Trash(join(dir, 'trash')),
    home: (id) => (store.bots.get(id) ? { id: 'w', store, bus, orchestrator } : undefined),
    paused: () => paused,
    changed: () => undefined,
    say: (w) => said.push(w),
    everyMs: 3_600_000,
  });

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'shown-')));
  finance = join(dir, 'Finance');
  downloads = join(dir, 'Downloads');
  mkdirSync(finance);
  mkdirSync(downloads);
  said = [];
  paused = false;
  store = openStore({ file: ':memory:', workspaceName: 'Test' });
  bus = new EventBus();
  const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
  await runtime.start();
  orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: dir, attachmentDir: dir });
  seedIfEmpty(store, bus);
  bot = store.bots.findByName('Ops')!;
  store.bots.update(bot.id, { access: { ...cleanAccess({}), mail: 'save', files: 'save', send: 'ask' } });
  server = new FakeMail();
  server.box('Archive', '\\Archive');
  server.box('Trash', '\\Trash');
  sent = [];
  mail = new MailService({ file: join(dir, 'mail.json'), vault: memoryVault(), changed: () => undefined, wire: fakeWire(server, sent), downloads, watch: false });
  account = (await mail.add({ kind: 'other', name: 'Dana Reyes', address: 'dana@example.com', password: 'right-password', imap: tls('imap.example.com', 993), smtp: tls('smtp.example.com', 465) })).id;
  shown = make();
});
afterEach(async () => {
  shown.stop();
  await orchestrator.shutdown();
  mail.stop();
  rmSync(dir, { recursive: true, force: true });
});
const bill = (n: number, more = {}): number => server.put('INBOX', { id: `<b${n}@x>`, from: 'billing@figma.example', subject: `Your December receipt 5501${n}`, text: 'Paid.', at: new Date(Date.now() - n * 3_600_000), file: { name: `receipt-${n}.pdf`, body: 'pdf' }, ...more });
const job = (more: Partial<ShownAsk> = {}): ShownAsk => ({ botId: bot.id, mail: { accountId: account, from: { name: 'Figma', address: 'billing@figma.example' }, subject: 'Your December receipt 55011', at: new Date().toISOString() }, folder: null, when: 'word', steps: [{ k: 'save', file: 'receipt-1.pdf', dir: finance, nm: 'sn' }, { k: 'archive' }], ask: 3, not: [], ...more });
const fresh = async (n: number): Promise<void> => {
  const uid = bill(n);
  await shown.arrived(account, (await mail.look(account, 'inbox', 20)).filter((f) => f.uid === uid));
};
const pending = () => store.approvals.listPending();
const inArchive = (): number => server.boxes.get('Archive')!.list.length;

describe('what the person did, in words', () => {
  const m = { from: { name: 'Figma Billing', address: 'b@figma.example' }, subject: 'Your December receipt 55018', at: '2026-12-20T10:00:00Z' };
  it('sees the pattern in a name they typed', () => {
    expect(guessName('Figma December', m)).toBe('sm');
    expect(guessName('figma dec', m)).toBe('sm');
    expect(guessName('Figma 55018', m)).toBe('sn');
    expect(guessName('Figma', m)).toBe('s');
    expect(guessName('Office costs', m)).toBe('lit');
  });
  it('names a file without anything a folder can’t hold', () => {
    expect(shownName({ k: 'save', file: 'a.pdf', dir: '/', nm: 'sm' }, 'r.pdf', m)).toBe('Figma December.pdf');
    expect(shownName({ k: 'save', file: 'a.pdf', dir: '/', nm: 's' }, 'r.pdf', { ...m, from: { name: '../../etc/x', address: 'a@b' } })).toBe('....etcx.pdf');
  });
  it('says it the way a person would', () => {
    expect(shownWords(job())).toBe('save its PDF in Finance as sender and number, then archive it');
    expect(shownTitle(job())).toBe('When an email with a bill or receipt arrives, save its PDF in Finance as sender and number, then archive it');
  });
  it('leaves alone what the person wrote, an answer, and who they unticked', () => {
    const f = { from: { name: 'F', address: 'f@x' }, subject: 'Invoice 9', files: [], mine: false };
    expect(shownFits(job(), f)).toBe(true);
    expect(shownFits(job(), { ...f, mine: true })).toBe(false);
    expect(shownFits(job(), { ...f, subject: 'Re: Invoice 9' })).toBe(false);
    expect(shownFits(job({ not: ['f@x'] }), f)).toBe(false);
  });
});

describe('trying it, and doing these now', () => {
  it('says what would happen and changes nothing', async () => {
    bill(1);
    bill(2, { file: undefined });
    server.put('INBOX', { id: '<old@x>', subject: 'Receipt', at: new Date(Date.now() - 20 * 86_400_000) });
    const lines = await shown.try(job());
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ from: 'billing@figma.example', bad: null, out: [{ words: 'billing 55011.pdf goes in Finance' }, { words: 'Goes to Archive' }] });
    expect(lines[1]!.bad).toBe('No file attached');
    expect(readdirSync(finance)).toEqual([]);
    expect(inArchive()).toBe(0);
    expect(await shown.counts(job())).toMatchObject({ word: 2, att: 1, from: 2 });
  });
  it('does only the ones picked, leaves a receipt, and puts it all back', async () => {
    bill(1);
    bill(2);
    const [one] = await shown.try(job());
    const { done, lines, back } = await shown.now(job(), [one!.ref]);
    expect(done).toMatchObject({ state: 'done', words: 'Filed the email from billing@figma.example and saved its file' });
    expect(readdirSync(finance)).toEqual(['billing 55011.pdf']);
    expect(inArchive()).toBe(1);
    expect(lines.find((l) => l.ref === one!.ref)?.out.every((o) => o.idle)).toBe(true);
    expect(store.runs.listByThread(done.threadId!).at(-1)?.status).toBe('done');
    expect(await shown.back(back!)).toEqual({ failed: null });
    expect(readdirSync(finance)).toEqual([]);
    expect(inArchive()).toBe(0);
    await expect(shown.back(back!)).rejects.toThrow(/nothing left/);
  });
});

describe('from then on', () => {
  it('leaves what was there, asks three times, then does it by itself', async () => {
    bill(9);
    const j = await shown.keep(job());
    await shown.arrived(account, await mail.look(account, 'inbox', 20));
    expect(pending()).toHaveLength(0);
    for (const n of [1, 2, 3]) {
      await fresh(n);
      const [a] = pending();
      expect(a).toMatchObject({ target: 'shown_job', irreversible: false, intention: `billing@figma.example: Your December receipt 5501${n}` });
      expect(existsSync(join(finance, `billing 5501${n}.pdf`))).toBe(false);
      await orchestrator.decideApproval(a!.id, 'approve_once');
      expect(existsSync(join(finance, `billing 5501${n}.pdf`))).toBe(true);
    }
    expect(said).toEqual(['Ops has done this right 3 times. It won’t ask any more']);
    await fresh(4);
    expect(pending()).toHaveLength(0);
    expect(inArchive()).toBe(4);
    const now = shown.list().find((x) => x.id === j.id)!;
    expect(now.log[0]).toMatchObject({ state: 'done', back: true });
    await shown.back(now.log[0]!.id);
    expect(inArchive()).toBe(3);
    /* Put back is put back: it isn't filed a second time. */
    await shown.arrived(account, await mail.look(account, 'inbox', 20));
    expect(inArchive()).toBe(3);
  });
  it('does nothing on a no, and goes on asking', async () => {
    const j = await shown.keep(job());
    await fresh(1);
    await orchestrator.decideApproval(pending()[0]!.id, 'deny');
    expect(inArchive()).toBe(0);
    expect(shown.list()[0]).toMatchObject({ id: j.id, ask: 3, log: [{ state: 'no' }] });
  });
  it('asks again after a restart', async () => {
    await shown.keep(job());
    await fresh(1);
    const [was] = pending();
    store.approvals.decide(was!.id, 'expired', 'policy');
    shown.stop();
    shown = make();
    shown.start();
    await shown.try(job());
    await expect.poll(() => pending().length).toBe(1);
    expect(pending()[0]!.id).not.toBe(was!.id);
  });
  it('stands still while agents are paused, or it is off', async () => {
    const j = await shown.keep(job({ ask: 0 }));
    paused = true;
    await fresh(1);
    paused = false;
    await shown.set(j.id, { on: false });
    await fresh(2);
    expect(inArchive()).toBe(0);
    await shown.set(j.id, { on: true });
    await shown.arrived(account, await mail.look(account, 'inbox', 20));
    expect(inArchive()).toBe(0);
  });
  it('writes an answer, and never sends it without a yes', async () => {
    await shown.keep(job({ ask: 0, steps: [{ k: 'reply', text: 'Thanks, paid.' }] }));
    expect(shown.list()[0]!.ask).toBe(99);
    await fresh(1);
    expect(sent).toHaveLength(0);
    const [a] = pending();
    expect(a).toMatchObject({ target: 'send_email', irreversible: true });
    await orchestrator.decideApproval(a!.id, 'approve_once');
    expect(sent[0]!.to).toEqual(['billing@figma.example']);
  });
  it('moves a whole file that lands in a folder, not one still coming', async () => {
    await shown.keep(job({ mail: null, folder: downloads, when: 'pdf', steps: [{ k: 'move', dir: finance }], ask: 0 }));
    const old = new Date(Date.now() - 10_000);
    for (const n of ['a.pdf', 'b.txt', 'c.pdf.crdownload']) (writeFileSync(join(downloads, n), 'x'), utimesSync(join(downloads, n), old, old));
    writeFileSync(join(downloads, 'just-now.pdf'), 'x');
    await shown.lookInFolders();
    expect(readdirSync(finance)).toEqual(['a.pdf']);
    expect(readdirSync(downloads).sort()).toEqual(['b.txt', 'c.pdf.crdownload', 'just-now.pdf']);
  });
});

describe('what it refuses', () => {
  it('what this agent may not do, before and after it was turned on', async () => {
    const allow = (mail: 'read' | 'save'): unknown => store.bots.update(bot.id, { access: { ...cleanAccess({}), mail, files: 'save' } });
    allow('read');
    await expect(shown.keep(job())).rejects.toThrow('Ops can’t file emails yet. Allow it first');
    allow('save');
    await shown.keep(job({ ask: 0 }));
    allow('read');
    await fresh(1);
    expect(inArchive()).toBe(0);
  });
  it('a folder of the computer, its own folder, and steps that don’t go together', async () => {
    const no = (x: ShownAsk): Promise<unknown> => shown.keep(x).then(() => 'saved', (e: Error) => e.message);
    expect(await no(job({ steps: [{ k: 'save', file: 'a.pdf', dir: '/etc', nm: 'own' }] }))).toMatch(/part of the computer/);
    expect(await no(job({ mail: null, folder: downloads, when: 'any', steps: [{ k: 'move', dir: downloads }] }))).toMatch(/folder it comes from/);
    expect(await no(job({ steps: [{ k: 'move', dir: finance }] }))).toMatch(/don’t go together/);
    expect(await no(job({ when: 'pdf' }))).toMatch(/can start it/);
    expect(await no(job({ steps: [] }))).toMatch(/no steps/);
  });
  it('anyone but the owner', async () => {
    const deps = { shown, caller: { kind: 'person', memberId: 'm' } } as unknown as RpcDeps;
    await expect(handlers['shown.list']({}, deps)).rejects.toThrow(/someone else/);
    await expect(handlers['shown.now']({ job: job(), refs: [] }, deps)).rejects.toThrow(/someone else/);
  });
});
