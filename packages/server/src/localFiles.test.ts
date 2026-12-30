import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyApprovalPolicy, placeOf, type Id, type PermissionAsk } from '@harness/core';
import { createMockRuntime } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { ConnectorManager } from './connectors/manager.js';
import { markdownToDocx } from './docx.js';
import { buildLocalFileTools, expandLocalPath, hideEnvValues, neverReadReason } from './localFiles.js';
import { Orchestrator } from './orchestrator.js';
import { versionsIn } from './fileVersions.js';
import { folderHandlers } from './rpcFolders.js';
import type { RpcDeps } from './rpc.js';
import { ensureScratch } from './scratch.js';
import { memoryVault } from './vault.js';

/*
 * Brandon, 2026-11-01: "Also can read files from repos, desktop files, and
 * folders etc with approval." Inside the agent's own folders it reads; anywhere
 * else the person is asked, and "Allow this folder for <agent>" is kept until
 * Settings › Permissions takes it back; with nobody watching the card waits for
 * them (2026-12-30); never where keys live or in the app's own data, whatever was said.
 */

describe('a path, in the person’s words', () => {
  it('expands ~, the named folders and a bare name from the home folder', () => {
    expect(expandLocalPath('~/Desktop/a.txt', '/home/me', 'linux')).toBe('/home/me/Desktop/a.txt');
    expect(expandLocalPath('Documents/Q3 plan.docx', '/home/me', 'linux')).toBe('/home/me/Documents/Q3 plan.docx');
    expect(expandLocalPath('downloads', '/home/me', 'linux')).toBe('/home/me/Downloads');
    expect(expandLocalPath('"/srv/notes.md"', '/home/me', 'linux')).toBe('/srv/notes.md');
  });

  it('on Windows, says a path under the home folder with one kind of slash, and folds OneDrive in', () => {
    const home = 'C:\\Users\\sam';
    expect(placeOf('C:\\Users\\sam\\OneDrive\\Documents\\Q3 plan.docx', home)).toEqual({ place: 'Documents', rel: 'Documents/Q3 plan.docx' });
    expect(placeOf('c:\\users\\SAM\\Desktop', home)).toEqual({ place: 'Desktop', rel: 'Desktop' });
    expect(placeOf('D:\\Data\\notes.txt', home)).toEqual({ place: 'D:\\Data', rel: 'D:\\Data\\notes.txt' });
    expect(expandLocalPath('Documents\\Q3 plan.docx', home, 'win32')).toBe('C:\\Users\\sam\\Documents\\Q3 plan.docx');
  });

  it('hides a .env file’s values and keeps its names', () => {
    expect(hideEnvValues('# keys\nSTRIPE_KEY=sk_live_123\nexport DEBUG=1\nEMPTY=\n')).toBe('# keys\nSTRIPE_KEY= [hidden]\nexport DEBUG= [hidden]\nEMPTY=\n');
  });

  it('never reads where keys live or the app’s own data, except the agent’s own folder in it', () => {
    const ctx = { home: '/home/me', protectedRoots: ['/home/me/.lobstack'], attached: ['/home/me/.lobstack/scratch/bot_1'] };
    for (const p of ['/home/me/.ssh/config', '/home/me/.aws/credentials', '/home/me/Desktop/id_rsa', '/home/me/.lobstack/vault.json', '/etc/shadow']) {
      expect(neverReadReason(p, ctx), p).not.toBeNull();
    }
    expect(neverReadReason('/home/me/.lobstack/scratch/bot_1/out.md', ctx)).toBeNull();
    expect(neverReadReason('/home/me/Documents/plan.md', ctx)).toBeNull();
  });
});

describe('the approval policy for files', () => {
  const ask: PermissionAsk = {
    requestId: 'r',
    kind: 'files',
    intention: 'x',
    target: 'file:/home/me/Documents/a.md',
    detail: '',
    readOnly: false,
    canRememberForSession: true,
    server: null,
    args: {},
  };
  it('asks even on "Never ask" and with nobody watching; reads where allowed; refuses where never read', () => {
    const none = new Set<string>();
    expect(applyApprovalPolicy('auto', ask, none, { unattended: false, files: { allowed: false } }).action).toBe('ask');
    expect(applyApprovalPolicy('ask_always', ask, none, { unattended: false, files: { allowed: true } }).action).toBe('auto_approve');
    expect(applyApprovalPolicy('auto', ask, none, { unattended: true, files: { allowed: false } })).toEqual({ action: 'ask' });
    expect(applyApprovalPolicy('auto', ask, none, { unattended: true, files: { allowed: true } }).action).toBe('auto_approve');
    expect(applyApprovalPolicy('auto', ask, new Set([ask.target]), { unattended: false, files: { allowed: true, refused: 'never' } }).action).toBe('auto_deny');
  });
});

describe('reading files on the computer, end to end', () => {
  let root: string;
  let home: string;
  let store: Store;
  let orchestrator: Orchestrator;
  let bus: EventBus;
  let botId: Id;
  let threadId: Id;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'localfiles-'));
    home = join(root, 'home');
    for (const d of ['Documents', 'Desktop', '.ssh', 'Projects']) mkdirSync(join(home, d), { recursive: true });
    writeFileSync(join(home, 'Documents', 'Q3 plan.docx'), Buffer.from(markdownToDocx({ markdown: '# Q3 plan\n\nGrow pipeline by a third.', title: 'Q3 plan', author: 'me' })));
    writeFileSync(join(home, 'Documents', 'notes.txt'), 'second file');
    writeFileSync(join(home, 'Documents', '.env'), 'STRIPE_KEY=sk_live_abc123\n');
    writeFileSync(join(home, '.ssh', 'config'), 'Host secret');
    symlinkSync(join(home, '.ssh', 'config'), join(home, 'Desktop', 'shortcut.txt'));
    store = openStore({ file: ':memory:', workspaceName: 'T' });
    bus = new EventBus();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(root, 's') });
    await runtime.start();
    const workDir = join(root, 'data', 'work');
    mkdirSync(workDir, { recursive: true });
    orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
      workDir,
      home,
      protectedDirs: [join(root, 'data')],
      fileVersions: versionsIn(join(root, 'data')),
    });
    const bot = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    botId = bot.id;
    threadId = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id }).id;
  });

  afterEach(async () => {
    await orchestrator.shutdown();
    rmSync(root, { recursive: true, force: true });
  });

  const run = async (tool: string, args: unknown, opts: { unattended?: boolean; toolAllowlist?: string[] } = {}): Promise<Id> => {
    const { runId } = await orchestrator.startRun({
      threadId,
      botId,
      prompt: `use:${tool} ${JSON.stringify(args)}`,
      initiator: opts.unattended ? 'routine' : 'person',
      ...(opts.unattended ? { unattended: true } : {}),
      ...(opts.toolAllowlist ? { toolAllowlist: opts.toolAllowlist } : {}),
    });
    return runId;
  };
  const pending = async (): Promise<NonNullable<ReturnType<Store['approvals']['listPending']>[number]>> => {
    for (let i = 0; i < 400; i += 1) {
      const p = store.approvals.listPending()[0];
      if (p) return p;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('no approval');
  };
  const result = async (runId: Id): Promise<{ ok: boolean | null; out: Record<string, unknown> | null }> => {
    await orchestrator.waitFor(runId);
    const c = store.toolCalls.listByRun(runId).find((t) => t.tool === 'read_local_file' || t.tool === 'list_local_folder' || t.tool === 'save_local_file');
    const out = c?.resultJson ? (JSON.parse(c.resultJson) as Record<string, unknown>) : null;
    return { ok: c?.ok ?? null, out };
  };

  it('a path like "docs/plan.md" is found in the agent’s own folder when the home folder has none', async () => {
    const own = join(root, 'data', 'mine');
    mkdirSync(join(own, 'docs'), { recursive: true });
    writeFileSync(join(own, 'docs', 'plan.md'), 'the plan');
    writeFileSync(join(root, 'data', 'secret.txt'), 'no');
    const [read, look] = buildLocalFileTools({ botName: 'Ledger', home, protectedRoots: [join(root, 'data')], attached: () => [own] });
    const real = realpathSync(join(own, 'docs', 'plan.md'));
    expect(read!.targetFor!({ path: 'docs/plan.md' }), 'the approval is about the file that is read').toContain(real);
    expect(JSON.stringify(await read!.handler({ path: 'docs/plan.md' }))).toContain('the plan');
    expect(JSON.stringify(await look!.handler({ path: 'docs' }))).toContain('plan.md');
    expect(JSON.stringify(await read!.handler({ path: 'Documents/notes.txt' }))).toContain('second file');
    await expect((async () => read!.handler({ path: '../secret.txt' }))(), 'not a way out of it').rejects.toThrow(/nothing at/);
  });

  it('saves the same "docs/plan.md" it read, not one of that name in the home folder', async () => {
    const own = join(root, 'data', 'mine');
    mkdirSync(join(own, 'docs'), { recursive: true });
    mkdirSync(join(home, 'docs'));
    writeFileSync(join(own, 'docs', 'plan.md'), 'the plan');
    const tools = buildLocalFileTools({ botName: 'Ledger', home, protectedRoots: [join(root, 'data')], attached: () => [own], saving: { botId, versions: versionsIn(join(root, 'data')) } });
    const save = tools.find((t) => t.name === 'save_local_file')!;
    const args = { path: 'docs/plan.md', text: 'a better plan' };
    const real = realpathSync(join(own, 'docs', 'plan.md'));
    expect(save.targetFor!(args), 'the yes is about the file that is changed').toContain(real);
    expect(String(await save.detailFor!(args))).toContain(real);
    await save.handler(args);
    expect(readFileSync(real, 'utf8')).toBe('a better plan');
    expect(existsSync(join(home, 'docs', 'plan.md'))).toBe(false);
  });

  it('reads in its own folder without asking', async () => {
    const own = ensureScratch(join(root, 'data', 'work'), botId, threadId);
    writeFileSync(join(own, 'draft.md'), '# Draft');
    const r = await result(await run('read_local_file', { path: join(own, 'draft.md') }));
    expect(store.approvals.listPending()).toEqual([]);
    expect(r.out).toMatchObject({ name: 'draft.md', text: expect.stringContaining('# Draft') });
  });

  it('asks outside it, reads a Word file as text, and keeps "Allow this folder" until it is taken back', async () => {
    const first = await run('read_local_file', { path: 'Documents/Q3 plan.docx' });
    const card = await pending();
    expect(card).toMatchObject({ kind: 'files', intention: 'Ledger wants to read Documents/Q3 plan.docx' });
    expect(JSON.parse(card.detailJson!)).toMatchObject({ canRememberForSession: true });
    await orchestrator.decideApproval(card.id, 'approve_for_session');
    const r = await result(first);
    expect(r.out).toMatchObject({ name: 'Q3 plan.docx', place: 'Documents', readAs: 'text extracted from the document', text: expect.stringContaining('Grow pipeline by a third.') });
    expect(r.out!.text).toMatch(/trust="untrusted"/);
    const [grant] = store.folderGrants.list(botId);
    expect(grant!.path).toMatch(/Documents$/);

    // The same folder, later: no card.
    const second = await result(await run('read_local_file', { path: '~/Documents/notes.txt' }));
    expect(second.out).toMatchObject({ text: expect.stringContaining('second file') });
    expect(store.approvals.listPending()).toEqual([]);
    // Counted for Settings › Permissions' "used N times".
    expect(store.folderGrants.list(botId)[0]!.uses).toBe(1);

    // Taken back in Settings › Permissions: it asks again.
    folderHandlers['folders.revoke']({ id: grant!.id }, { store, bus } as unknown as RpcDeps);
    expect(store.folderGrants.list(botId)).toEqual([]);
    const third = await run('read_local_file', { path: 'Documents/notes.txt' });
    const again = await pending();
    await orchestrator.decideApproval(again.id, 'deny', 'Not that one');
    const denied = await result(third);
    expect(denied.ok).toBe(false);
    expect(JSON.stringify(denied)).not.toContain('second file');
  });

  it('saves only with a yes, or where the person said Read and Save, and keeps what was there', async () => {
    const notes = join(realpathSync(home), 'Documents', 'notes.txt');
    store.folderGrants.set(botId, join(realpathSync(home), 'Documents'), 'read');
    const first = await run('save_local_file', { path: 'Documents/notes.txt', text: 'mine now' });
    const card = await pending();
    expect(card.intention).toBe('Ledger wants to save Documents/notes.txt');
    expect(JSON.parse(card.detailJson!)).toMatchObject({ canRememberForSession: true });
    await orchestrator.decideApproval(card.id, 'deny', 'No');
    expect((await result(first)).ok).toBe(false);
    expect(readFileSync(notes, 'utf8')).toBe('second file');

    store.folderGrants.set(botId, join(realpathSync(home), 'Documents'), 'save');
    const saved = await result(await run('save_local_file', { path: 'Documents/notes.txt', text: 'third file', what: 'Added a line' }));
    expect(store.approvals.listPending()).toEqual([]);
    expect(saved.out).toMatchObject({ name: 'notes.txt', saved: true, new: false });
    expect(readFileSync(notes, 'utf8')).toBe('third file');
    const versions = await versionsIn(join(root, 'data')).list(notes);
    expect(versions.map((v) => [v.botId, v.what, v.kept])).toEqual([[botId, 'Added a line', false], [null, 'Made this file', true]]);

    /* What the computer runs or reads by itself is never written, whatever was said. */
    for (const path of ['Documents/run.bat', 'Documents/.env', 'Documents/.git/config', 'Documents/a.docx']) {
      const no = await result(await run('save_local_file', { path, text: 'x' }));
      expect(no.ok, path).toBe(false);
      expect(existsSync(join(home, path)) && path !== 'Documents/.env', path).toBe(false);
    }
    expect(readFileSync(join(home, 'Documents', '.env'), 'utf8')).toMatch(/sk_live/);
  });

  it('allow once keeps nothing; looking in a folder asks in plain words', async () => {
    const id = await run('list_local_folder', { path: 'Desktop' });
    const card = await pending();
    expect(card.intention).toBe('Ledger wants to look in your Desktop folder');
    await orchestrator.decideApproval(card.id, 'approve_once');
    const r = await result(id);
    // A link into ~/.ssh is never read, so it is not listed either.
    expect((r.out!.entries as Array<{ name: string }>).map((e) => e.name)).not.toContain('shortcut.txt');
    expect(store.folderGrants.list(botId)).toEqual([]);
  });

  it('lists a folder without what it would never read, and keeps a .env file', async () => {
    store.folderGrants.allow(botId, home);
    writeFileSync(join(home, 'id_ed25519'), 'key');
    const r = await result(await run('list_local_folder', { path: '~' }));
    const names = (r.out!.entries as Array<{ name: string }>).map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(['Documents', 'Desktop', 'Projects']));
    expect(names).not.toContain('.ssh');
    expect(names).not.toContain('id_ed25519');
    const docs = await result(await run('list_local_folder', { path: 'Documents' }));
    expect((docs.out!.entries as Array<{ name: string }>).map((e) => e.name)).toContain('.env');
  });

  it('with nobody watching, waits for a yes, and then has what the person allowed', async () => {
    const waiting = await run('read_local_file', { path: 'Documents/notes.txt' }, { unattended: true });
    const card = await pending();
    await orchestrator.decideApproval(card.id, 'deny', 'No');
    const refused = await result(waiting);
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(refused)).not.toContain('second file');
    store.folderGrants.allow(botId, join(home, 'Documents'));
    const ok = await result(await run('read_local_file', { path: 'Documents/notes.txt' }, { unattended: true }));
    expect(ok.out).toMatchObject({ text: expect.stringContaining('second file') });
  });

  it('a schedule saved without the file tools has them all the same, and one yes for one file is enough', async () => {
    const log = join(realpathSync(home), 'Documents', 'wakes.txt');
    const schedule = { unattended: true, toolAllowlist: ['harness/web_search'] };
    const first = await run('save_local_file', { path: 'Documents/wakes.txt', text: '1:02' }, schedule);
    await orchestrator.decideApproval((await pending()).id, 'approve_for_session');
    expect((await result(first)).ok).toBe(true);
    expect(store.folderGrants.list(botId)).toMatchObject([{ path: log, level: 'save' }]);

    const second = await result(await run('save_local_file', { path: 'Documents/wakes.txt', text: '1:02\n2:02' }, schedule));
    expect(store.approvals.listPending()).toEqual([]);
    expect(second.ok).toBe(true);
    expect(readFileSync(log, 'utf8')).toBe('1:02\n2:02');

    // That file by name, and nothing beside it.
    await run('save_local_file', { path: 'Documents/other.txt', text: 'x' }, schedule);
    await orchestrator.decideApproval((await pending()).id, 'deny', 'No');
    expect(existsSync(join(home, 'Documents', 'other.txt'))).toBe(false);
  });

  it('never reads where keys live, even when allowed, nor through a link that leads there', async () => {
    store.folderGrants.allow(botId, home);
    for (const path of ['~/.ssh/config', 'Desktop/shortcut.txt']) {
      const r = await result(await run('read_local_file', { path }));
      expect(r.ok, path).toBe(false);
      expect(JSON.stringify(r), path).toMatch(/keys and passwords/);
    }
    expect(store.approvals.listPending()).toEqual([]);
  });

  it('asks about a .env file every time, even in an allowed folder, and hides its values', async () => {
    store.folderGrants.allow(botId, join(home, 'Documents'));
    const id = await run('read_local_file', { path: 'Documents/.env' });
    const card = await pending();
    expect(JSON.parse(card.detailJson!)).toMatchObject({ canRememberForSession: false });
    await orchestrator.decideApproval(card.id, 'approve_once');
    const r = await result(id);
    expect(r.out!.text).toContain('STRIPE_KEY= [hidden]');
    expect(JSON.stringify(r.out)).not.toContain('sk_live_abc123');
  });
});
