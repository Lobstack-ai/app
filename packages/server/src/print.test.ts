import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pagesOf, sheetsFor, type Approval, type Id } from '@harness/core';
import type { Renderer } from '@harness/browser/render';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import type { ComputerDriver } from './computer/index.js';
import { lpArgs, readCups2 } from './computer/cups.js';
import type { PrintHow } from './computer/more.js';
import { ConnectorManager } from './connectors/manager.js';
import { Orchestrator } from './orchestrator.js';
import { pageOf, PrintDesk } from './print.js';
import { AgentPrinters, type Printing } from './printAgents.js';
import { handlers, type RpcDeps } from './rpc.js';
import { memoryVault } from './vault.js';

/** Paper can't be taken back: what is shown is what prints, and an agent always asks. */

describe('which pages, and how many sheets', () => {
  it('reads "1-3, 5" and leaves out what is not there', () => {
    expect(pagesOf('1-3, 5', 6)).toEqual([0, 1, 2, 4]);
    expect(pagesOf('5, 2 – 3, 2, 0, x, 9', 6)).toEqual([1, 2, 4]);
    expect(pagesOf('', 6)).toEqual([]);
  });
  it('counts paper, not pages', () => {
    expect(sheetsFor(6, 1, 1, false)).toBe(6);
    expect(sheetsFor(6, 1, 2, true)).toBe(6);
    expect(sheetsFor(5, 2, 1, true)).toBe(2);
    expect(sheetsFor(1, 1, 3, true)).toBe(3);
  });
});

describe('a file as a page', () => {
  it('lays out what it can, never as markup, and says so when it can’t', () => {
    expect(pageOf('a.pdf', Buffer.from('%PDF-1.7 x'))).toBeNull();
    expect(pageOf('a.txt', Buffer.from('<script>x</script>'))).toContain('&lt;script&gt;');
    expect(pageOf('t.csv', Buffer.from('name,"a, b"\nSam,"say ""hi"""'))).toMatch(/<th>a, b<\/th>.*<td>say &quot;hi&quot;<\/td>/s);
    expect(pageOf('p.png', Buffer.from([1, 2]))).toContain('data:image/png;base64,AQI=');
    expect(() => pageOf('x.docx', Buffer.from('PK'))).toThrow(/Save it as a PDF/);
    expect(() => pageOf('x.bin', Buffer.from([0, 1]))).toThrow(/isn’t something that prints/);
  });
});

describe('CUPS', () => {
  it('knows color and both sides from what the printer says, and claims nothing it doesn’t', () => {
    expect(readCups2('ColorModel/Color Mode: Gray *RGB\nDuplex/2-Sided: *None DuplexNoTumble')).toEqual({ color: true, duplex: true });
    expect(readCups2('ColorModel/Output Mode: *Gray')).toEqual({ color: false });
    expect(readCups2('')).toEqual({});
  });
  it('hands over the choices, and a name that can’t be an option', () => {
    const a = lpArgs('Office', '/tmp/x.pdf', { name: '-o evil; rm', copies: 2, color: false, duplex: true, paper: 'A4', land: true });
    expect(a).toEqual(expect.arrayContaining(['media=A4', 'sides=two-sided-short-edge', 'print-color-mode=monochrome']));
    expect(a.slice(-2)).toEqual(['--', '/tmp/x.pdf']);
    expect(a[a.indexOf('-t') + 1]).toBe('-o evil rm');
  });
});

describe('printing, in the service', () => {
  let root: string;
  let store: Store;
  let orchestrator: Orchestrator;
  let deps: RpcDeps;
  let printing: Printing;
  let sent: Array<{ id: string; bytes: string; how: PrintHow }>;
  let botId: Id;
  let threadId: Id;

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'print-')));
    for (const d of ['home/Documents', 'data/work']) mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, 'home/Documents/plan.txt'), 'the plan');
    writeFileSync(join(root, 'home/Documents/done.pdf'), '%PDF-1.4 mine');
    sent = [];
    const more = {
      printers: async () => ({ printers: [{ id: 'Office', name: 'Office', where: '', status: 'Ready', bad: false, main: true, jobs: [], duplex: true }], scanners: [] }),
      print: async (id: string, file: string, how: PrintHow) => void sent.push({ id, bytes: readFileSync(file, 'latin1'), how }),
    };
    const renderer = { pdf: async (html: string) => ({ ok: true, value: Buffer.from(`%PDF-1.4 ${html.length}`) }) } as unknown as Renderer;
    printing = { desk: new PrintDesk(() => renderer), agents: new AgentPrinters(join(root, 'data/me/printers.json')), computer: () => ({ more }) as unknown as ComputerDriver };
    store = openStore({ file: ':memory:', workspaceName: 'T' });
    const bus = new EventBus();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(root, 's') });
    await runtime.start();
    orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), { workDir: join(root, 'data/work'), home: join(root, 'home'), protectedDirs: [join(root, 'data')], printing });
    deps = { store, bus, orchestrator, printing, computer: { more }, config: { dataDir: join(root, 'data') } } as unknown as RpcDeps;
    const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    botId = bot.id;
    threadId = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId }).id;
  });
  afterEach(async () => {
    await orchestrator.shutdown();
    rmSync(root, { recursive: true, force: true });
  });

  it('prints and saves exactly the pages it showed', async () => {
    const made = await handlers['print.make']({ path: join(root, 'home/Documents/done.pdf') }, deps);
    expect(Buffer.from(made.pdf, 'base64').toString()).toBe('%PDF-1.4 mine');
    await handlers['print.send']({ id: made.id, name: made.name, printer: 'Office', copies: 200, color: true, duplex: false, paper: 'A4', land: false }, deps);
    expect(sent).toMatchObject([{ id: 'Office', bytes: '%PDF-1.4 mine', how: { copies: 99, paper: 'A4', name: 'done.pdf' } }]);
    const { path } = await handlers['print.save']({ id: made.id, name: 'done', folder: join(root, 'home/Documents') }, deps);
    expect(path).not.toBe(join(root, 'home/Documents/done.pdf'));
    expect(readFileSync(path, 'latin1')).toBe('%PDF-1.4 mine');
  });

  it('is the owner’s, never reads Lobstack’s own data, and takes only its own ids', async () => {
    const mate = { ...deps, caller: { kind: 'member', name: 'Sam' } } as unknown as RpcDeps;
    await expect(async () => handlers['print.make']({ html: 'x', name: 'x' }, mate)).rejects.toThrow(/someone else's computer/);
    writeFileSync(join(root, 'data/vault.json'), '{}');
    await expect(handlers['print.make']({ path: join(root, 'data/vault.json') }, deps)).rejects.toThrow(/own data/);
    await expect(handlers['print.send']({ id: '../../etc/passwd', name: 'x', printer: 'Office', copies: 1, color: false, duplex: false, paper: 'A4', land: false }, deps)).rejects.toThrow(/aren’t here any more/);
    await expect(handlers['print.side']({ jpeg: Buffer.from('nope').toString('base64') }, deps)).rejects.toThrow(/could not be read/);
  });

  const ask = async (args: unknown): Promise<{ runId: Id; card: Approval | undefined }> => {
    const { runId } = await orchestrator.startRun({ threadId, botId, prompt: `use:print_file ${JSON.stringify(args)}` });
    for (let i = 0; i < 300 && !store.approvals.listPending().length && !['done', 'failed'].includes(store.runs.require(runId).status); i += 1) await new Promise((r) => setTimeout(r, 5));
    return { runId, card: store.approvals.listPending()[0] };
  };

  it('asks for every print, even on "Never ask", and shows the pages', async () => {
    printing.agents.set('Office', true);
    const { runId, card } = await ask({ path: join(root, 'home/Documents/plan.txt'), copies: 2 });
    expect(card).toMatchObject({ intention: 'Print plan.txt', detail: 'Printer: Office\nCopies: 2\nColor: Black and white' });
    expect(JSON.parse(card!.detailJson!)).toMatchObject({ canRememberForSession: false });
    expect(await handlers['print.asked']({ approvalId: card!.id }, deps)).toMatchObject({ name: 'plan.txt', printer: 'Office', copies: 2, color: false, ok: true });
    expect(sent).toEqual([]);
    await orchestrator.decideApproval(card!.id, 'approve_once');
    await orchestrator.waitFor(runId);
    expect(sent).toMatchObject([{ id: 'Office', how: { copies: 2, color: false, duplex: true } }]);
    // One yes, one print.
    expect((await ask({ path: join(root, 'home/Documents/plan.txt') })).card).toBeDefined();
  });

  it('prints nothing on a printer that is off for agents, even with a yes', async () => {
    const { runId, card } = await ask({ path: join(root, 'home/Documents/plan.txt') });
    expect(await handlers['print.asked']({ approvalId: card!.id }, deps)).toMatchObject({ ok: false });
    await orchestrator.decideApproval(card!.id, 'approve_once');
    await orchestrator.waitFor(runId);
    expect(sent).toEqual([]);
    await handlers['machine.printer']({ id: 'Office', what: 'agents' }, deps);
    expect(new AgentPrinters(join(root, 'data/me/printers.json')).may('Office')).toBe(true);
    expect((await handlers['machine.printers']({}, deps)).printers[0]).toMatchObject({ agents: true });
  });

  it('never prints what an agent may never read', async () => {
    printing.agents.set('Office', true);
    writeFileSync(join(root, 'data/vault.json'), '{}');
    expect((await ask({ path: join(root, 'data/vault.json') })).card).toBeUndefined();
    expect(sent).toEqual([]);
  });
});
