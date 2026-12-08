/**
 * Two apps, two data folders, one lobstack.ai (in process), and the promises
 * of docs/specs/shared-workspaces.md held end to end:
 *
 *   share → add → edit → pull; a conflict and its three answers; a loosening
 *   change arriving as a suggestion; a tightening applying; a routine arriving
 *   off and staying off; a delete arriving as a choice; an offline edit kept
 *   and sent later; a stopped workspace keeping its copy; a never-shared
 *   workspace making no request at all; and nothing private in any request.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeForPush, type Bot } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { afterEach, describe, expect, it } from 'vitest';
import { EventBus } from '../bus.js';
import { installStarterSkill, seedIfEmpty } from '../seed.js';
import { fakeLobstack, type FakeLobstack } from './__fixtures__/fakeLobstack.js';
import { BACKOFF_MS, PULL_INTERVAL_MS, PULL_JITTER_MS, SharedSync, type SyncWorkspace } from './engine.js';

const LABELS: Record<string, string> = { github: 'GitHub', linear: 'Linear' };

interface App {
  name: string;
  root: string;
  sync: SharedSync;
  ws(id: string): SyncWorkspace;
  /** The first workspace, made on "install". */
  home: string;
  timers: Array<{ fn: () => void; ms: number }>;
  runTimers(): Promise<void>;
  notices: string[];
  signedIn: boolean;
  close(): void;
  /** A second engine on the same folders: the app restarted. */
  restart(): App;
}

const opened: App[] = [];

function app(name: string, key: string, fake: FakeLobstack, rootDir?: string): App {
  const root = rootDir ?? mkdtempSync(join(tmpdir(), `shared-${name.toLowerCase()}-`));
  const handles = new Map<string, SyncWorkspace>();
  const stores: Store[] = [];
  const timers: App['timers'] = [];
  const notices: string[] = [];

  const open = (id: string, wsName: string): SyncWorkspace => {
    const dir = join(root, id);
    mkdirSync(dir, { recursive: true });
    const store = openStore({ file: join(dir, 'harness.db'), workspaceName: wsName });
    stores.push(store);
    const bus = new EventBus();
    seedIfEmpty(store, bus);
    bus.onAny((event, data) => {
      if (event === 'notice') notices.push((data as { message: string }).message);
    });
    const h = { id, store, bus, dir };
    handles.set(id, h);
    return h;
  };

  const self: App = {
    name,
    root,
    home: 'ws1',
    timers,
    notices,
    signedIn: true,
    sync: undefined as unknown as SharedSync,
    ws: (id) => handles.get(id)!,
    /** Fire the timers that are set now (not the ones they set in turn), and wait for the work. */
    async runTimers() {
      for (const t of timers.splice(0)) {
        t.fn();
        for (const id of handles.keys()) await self.sync.idle(id);
      }
    },
    close() {
      self.sync.stop();
      for (const s of stores) s.close();
    },
    restart() {
      self.close();
      return app(name, key, fake, root);
    },
  };

  self.sync = new SharedSync({
    host: {
      ids: () => [...handles.keys()],
      get: (id) => handles.get(id),
      create: (wsName) => {
        const id = `ws${handles.size + 1}`;
        const h = open(id, wsName);
        self.sync.attach(h);
        return id;
      },
      announce: () => undefined,
    },
    site: () => (self.signedIn ? { baseUrl: 'https://lobstack.test', apiKey: key } : null),
    fetch: fake.fetch,
    labelFor: (k) => LABELS[k] ?? k,
    random: () => 0.5,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => {
      const i = timers.indexOf(h as App['timers'][number]);
      if (i >= 0) timers.splice(i, 1);
    },
  });

  // Reopen whatever this folder already holds (a restart), or make the first workspace.
  const existing = ['ws1', 'ws2', 'ws3'].filter((id) => existsSync(join(root, id, 'harness.db')));
  for (const id of existing.length > 0 ? existing : ['ws1']) self.sync.attach(open(id, 'Engineering'));
  opened.push(self);
  return self;
}

afterEach(() => {
  for (const a of opened.splice(0)) {
    try {
      a.close();
    } catch {
      /* already closed */
    }
    rmSync(a.root, { recursive: true, force: true });
  }
});

/** Brandon's workspace: Coder (GitHub, a custom connector, a skill, notes), Scribe, a routine that is on. */
function brandonsBots(store: Store): { coder: Bot; scribe: Bot } {
  const github = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {}, credentialRef: 'con_secret_ref' });
  const internal = store.connectors.create({
    kind: 'http-mcp',
    label: 'Internal tools',
    transport: 'http',
    config: { url: 'https://mcp.internal.example/sse' },
    credentialRef: 'con_internal_ref',
  });
  const review = installStarterSkill(store, 'code-review')!.skill;
  const coder = store.bots.create({
    name: 'Coder',
    role: 'reviews pull requests',
    systemPrompt: 'You review code.',
    approvalPolicy: 'ask_on_write',
    connectorIds: [github.id, internal.id],
    skillIds: [review.id],
  });
  store.bots.update(coder.id, { budgetUsd: 20, profileMd: '- Brandon keeps his notes private' });
  const scribe = store.bots.create({ name: 'Scribe', role: 'writes notes', systemPrompt: 'Take notes.', connectorIds: [] });
  store.routines.create({
    botId: coder.id,
    name: 'Morning review',
    instructionMd: 'Review yesterday’s pull requests.',
    toolAllowlist: ['github/list_pull_requests'],
    scheduleCron: '0 9 * * 1-5',
  });
  store.workspace.update({ knowledgeMd: '# Lobstack\nWe ship small.' });
  return { coder: store.bots.findByName('Coder')!, scribe };
}

const bot = (a: App, ws: string, name: string): Bot | undefined =>
  a.ws(ws).store.bots.list().find((b) => b.name === name);

/** Brandon shares; Maaz adds. Returns both apps and Maaz's workspace id. */
async function sharedPair(opts: { maazRole?: 'member' | 'viewer' | 'admin' } = {}) {
  const fake = fakeLobstack();
  const brandon = app('Brandon', fake.person('Brandon', 'owner'), fake);
  const maaz = app('Maaz', fake.person('Maaz', opts.maazRole ?? 'member'), fake);
  brandonsBots(brandon.ws('ws1').store);
  const view = await brandon.sync.share('ws1', fake.teamId);
  const available = await maaz.sync.available();
  const maazWs = await maaz.sync.add(available[0]!.id);
  return { fake, brandon, maaz, maazWs, sharedId: view.shared!.id };
}

/* ------------------------------------------------------------------ */

describe('share, add, edit, pull', () => {
  it('shares a workspace and a teammate gets the same bots, without anything private', async () => {
    const { fake, brandon, maaz, maazWs, sharedId } = await sharedPair();

    const stored = fake.items(sharedId);
    expect(stored.map((i) => `${i.kind}:${i.data.name ?? i.data.slug ?? i.data.label ?? 'knowledge'}`).sort()).toEqual(
      [
        'bot:Coder',
        'bot:Scribe',
        // The starter bots Brandon's first workspace came with are his bots too.
        ...brandon.ws('ws1').store.bots.list().filter((b) => !['Coder', 'Scribe'].includes(b.name)).map((b) => `bot:${b.name}`),
        'connector:Internal tools',
        'knowledge:knowledge',
        'routine:Morning review',
        ...brandon.ws('ws1').store.skills.list().map((s) => `skill:${s.slug}`),
      ].sort(),
    );
    expect(stored.every((i) => i.version === 1 && i.editedBy === 'Brandon')).toBe(true);

    // Maaz: the same bots, and none of the starters his new workspace came with.
    const names = maaz.ws(maazWs).store.bots.list().map((b) => b.name).sort();
    expect(names).toEqual(brandon.ws('ws1').store.bots.list().map((b) => b.name).sort());
    const coder = bot(maaz, maazWs, 'Coder')!;
    expect(coder.systemPrompt).toBe('You review code.');
    expect(coder.approvalPolicy).toBe('ask_on_write');
    expect(coder.profileMd).toBe('');
    expect(maaz.ws(maazWs).store.workspace.get().knowledgeMd).toBe('# Lobstack\nWe ship small.');

    // Nothing private went anywhere: not notes, not credential refs, not local ids.
    const sent = fake.requests.map((r) => r.body).join('\n');
    for (const secret of ['Brandon keeps his notes private', 'con_secret_ref', 'con_internal_ref', 'connectorIds', 'profileMd']) {
      expect(sent).not.toContain(secret);
    }
    for (const row of brandon.ws('ws1').store.bots.list()) expect(sent).not.toContain(row.id);

    // Adding pushed nothing back: the starters were archived, not shared.
    expect(fake.requests.filter((r) => r.person === 'Maaz' && r.method === 'PUT')).toHaveLength(0);
    await maaz.sync.syncNow(maazWs);
    expect(fake.requests.filter((r) => r.person === 'Maaz' && r.method === 'PUT')).toHaveLength(0);
    expect(fake.items(sharedId)).toHaveLength(stored.length);
  });

  it('says what is missing on this computer, and never installs a custom connector by itself', async () => {
    const { maaz, maazWs } = await sharedPair();
    const view = await maaz.sync.view(maazWs);
    expect(view.shared?.team.name).toBe('Lobstack Eng');
    expect(view.shared?.role).toBe('member');
    expect(view.needs).toContain('Coder needs GitHub: connect yours');
    expect(view.needs).toContain('1 schedule is off on this computer');
    expect(maaz.ws(maazWs).store.connectors.list().filter((c) => c.kind === 'http-mcp')).toHaveLength(0);
    const add = view.suggestions.find((s) => s.field === 'add')!;
    expect(add.message).toMatch(/custom connector, Internal tools: https:\/\/mcp\.internal\.example\/sse\. Check it before you add it\./);
    // "Add it" installs it, without a token.
    const after = await maaz.sync.answer(maazWs, add.id, true);
    expect(maaz.ws(maazWs).store.connectors.list().filter((c) => c.kind === 'http-mcp')).toHaveLength(1);
    expect(after.suggestions.find((s) => s.id === add.id)).toBeUndefined();
  });

  it('pushes an edit on save and the other app pulls it, with who and when', async () => {
    const { fake, brandon, maaz, maazWs, sharedId } = await sharedPair();
    const coder = bot(maaz, maazWs, 'Coder')!;
    maaz.ws(maazWs).store.bots.update(coder.id, { systemPrompt: 'You review code, kindly.' });
    maaz.ws(maazWs).bus.emit('bot.updated', { bot: maaz.ws(maazWs).store.bots.require(coder.id) });
    await maaz.runTimers(); // the push after a save

    const put = fake.requests.filter((r) => r.person === 'Maaz' && r.method === 'PUT');
    expect(put).toHaveLength(1);
    expect(JSON.parse(put[0]!.body).baseVersion).toBe(1);
    const stored = fake.items(sharedId).find((i) => i.kind === 'bot' && i.data.name === 'Coder')!;
    expect(stored.version).toBe(2);
    expect(stored.editedBy).toBe('Maaz');

    await brandon.sync.syncNow('ws1');
    expect(bot(brandon, 'ws1', 'Coder')!.systemPrompt).toBe('You review code, kindly.');
    const info = (await brandon.sync.view('ws1')).items[`bot:${bot(brandon, 'ws1', 'Coder')!.id}`]!;
    expect(info.editedBy).toBe('Maaz');
    expect(info.version).toBe(2);
    expect(info.waiting).toBe(false);
  });

  it('pulls on open and every five minutes, with jitter, and backs off 1, 2, 4, 8, 15 minutes on failure', async () => {
    const { fake, maaz, maazWs } = await sharedPair();
    maaz.timers.splice(0);
    maaz.sync.start();
    expect(maaz.timers.map((t) => t.ms)).toContain(0); // on open
    await maaz.runTimers();
    expect(maaz.sync.delayFor(maazWs)).toBe(PULL_INTERVAL_MS + PULL_JITTER_MS / 2);

    fake.offline = true;
    const seen: number[] = [];
    for (let i = 0; i < 6; i++) {
      maaz.timers.splice(0);
      maaz.sync.touch(maazWs);
      await maaz.runTimers();
      seen.push(maaz.sync.delayFor(maazWs));
    }
    expect(seen).toEqual([...BACKOFF_MS, BACKOFF_MS[4]]);
    expect((await maaz.sync.view(maazWs)).shared?.problem).toMatch(/^Offline\./);
    fake.offline = false;
    maaz.timers.splice(0);
    maaz.sync.touch(maazWs);
    await maaz.runTimers();
    expect(maaz.sync.failures(maazWs)).toBe(0);
    expect((await maaz.sync.view(maazWs)).shared?.problem).toBeNull();
  });
});

describe('the guard: a teammate can never make your bots ask you less', () => {
  it('a loosening change arrives as a suggestion; Apply here applies it', async () => {
    const { fake, brandon, sharedId } = await sharedPair();
    const coderItem = fake.items(sharedId).find((i) => i.kind === 'bot' && i.data.name === 'Coder')!;
    fake.edit(sharedId, coderItem.id, 'Maaz', (d) => ({ ...d, approvalPolicy: 'auto', budgetUsd: 0 }));

    const view = await brandon.sync.syncNow('ws1');
    expect(bot(brandon, 'ws1', 'Coder')!.approvalPolicy).toBe('ask_on_write');
    expect(bot(brandon, 'ws1', 'Coder')!.budgetUsd).toBe(20);
    const approval = view.suggestions.find((s) => s.field === 'approvalPolicy')!;
    expect(approval.message).toBe('Maaz set Coder to Never ask.');
    expect([approval.applyLabel, approval.keepLabel]).toEqual(['Apply here', 'Keep asking']);
    expect(view.suggestions.find((s) => s.field === 'budgetUsd')?.message).toBe('Maaz took the budget cap off Coder.');

    const after = await brandon.sync.answer('ws1', approval.id, true);
    expect(bot(brandon, 'ws1', 'Coder')!.approvalPolicy).toBe('auto');
    expect(after.suggestions.map((s) => s.field)).toEqual(['budgetUsd']);
    // Answering is not an edit: nothing is pushed back.
    await brandon.sync.syncNow('ws1');
    expect(fake.requests.filter((r) => r.person === 'Brandon' && r.method === 'PUT')).toHaveLength(0);
  });

  it('Keep asking keeps it here, and a later edit here does not undo the teammate’s setting for everyone', async () => {
    const { fake, brandon, sharedId } = await sharedPair();
    const coderItem = fake.items(sharedId).find((i) => i.kind === 'bot' && i.data.name === 'Coder')!;
    fake.edit(sharedId, coderItem.id, 'Maaz', (d) => ({ ...d, approvalPolicy: 'auto' }));
    const view = await brandon.sync.syncNow('ws1');
    const s = view.suggestions.find((x) => x.field === 'approvalPolicy')!;
    const kept = await brandon.sync.answer('ws1', s.id, false);
    expect(kept.suggestions).toHaveLength(0);
    expect(bot(brandon, 'ws1', 'Coder')!.approvalPolicy).toBe('ask_on_write');

    brandon.ws('ws1').store.bots.update(bot(brandon, 'ws1', 'Coder')!.id, { systemPrompt: 'Review carefully.' });
    await brandon.sync.syncNow('ws1');
    const stored = fake.items(sharedId).find((i) => i.id === coderItem.id)!;
    expect(stored.data.systemPrompt).toBe('Review carefully.');
    expect(stored.data.approvalPolicy).toBe('auto');
  });

  it('a tightening change applies straight away', async () => {
    const { fake, brandon, sharedId } = await sharedPair();
    const coderItem = fake.items(sharedId).find((i) => i.kind === 'bot' && i.data.name === 'Coder')!;
    fake.edit(sharedId, coderItem.id, 'Maaz', (d) => ({ ...d, approvalPolicy: 'ask_always', budgetUsd: 5 }));
    const view = await brandon.sync.syncNow('ws1');
    expect(bot(brandon, 'ws1', 'Coder')!.approvalPolicy).toBe('ask_always');
    expect(bot(brandon, 'ws1', 'Coder')!.budgetUsd).toBe(5);
    expect(view.suggestions).toHaveLength(0);
  });

  it('a routine arrives off, and no pull or push ever switches it on or off for someone else', async () => {
    const { fake, brandon, maaz, maazWs, sharedId } = await sharedPair();
    const routine = maaz.ws(maazWs).store.routines.list()[0]!;
    expect(routine.enabled).toBe(false);
    expect(brandon.ws('ws1').store.routines.list()[0]!.enabled).toBe(true);

    // Brandon changes the instructions: they arrive, and it stays off.
    const br = brandon.ws('ws1').store.routines.list()[0]!;
    brandon.ws('ws1').store.routines.update(br.id, { instructionMd: 'Review and summarise.' });
    await brandon.sync.syncNow('ws1');
    await maaz.sync.syncNow(maazWs);
    expect(maaz.ws(maazWs).store.routines.require(routine.id).instructionMd).toBe('Review and summarise.');
    expect(maaz.ws(maazWs).store.routines.require(routine.id).enabled).toBe(false);

    // Maaz edits his (off) copy: the push must not switch Brandon's off.
    maaz.ws(maazWs).store.routines.update(routine.id, { name: 'Morning code review' });
    await maaz.sync.syncNow(maazWs);
    const stored = fake.items(sharedId).find((i) => i.kind === 'routine')!;
    expect(stored.data.enabled).toBe(true);
    expect(stored.data.name).toBe('Morning code review');
    await brandon.sync.syncNow('ws1');
    expect(brandon.ws('ws1').store.routines.require(br.id).enabled).toBe(true);
    expect(brandon.ws('ws1').store.routines.require(br.id).name).toBe('Morning code review');
  });

  it('a delete arrives as a choice', async () => {
    const { brandon, maaz, maazWs } = await sharedPair();
    brandon.ws('ws1').store.bots.archive(bot(brandon, 'ws1', 'Scribe')!.id);
    await brandon.sync.syncNow('ws1');

    const view = await maaz.sync.syncNow(maazWs);
    expect(bot(maaz, maazWs, 'Scribe')).toBeDefined();
    const del = view.suggestions.find((s) => s.field === 'delete')!;
    expect(del.message).toBe('Brandon deleted Scribe.');
    expect([del.applyLabel, del.keepLabel]).toEqual(['Delete here', 'Keep it']);
    await maaz.sync.answer(maazWs, del.id, true);
    expect(bot(maaz, maazWs, 'Scribe')).toBeUndefined();
  });

  it('a member cannot delete for the team: the bot goes from this computer only', async () => {
    const { fake, maaz, maazWs, sharedId } = await sharedPair();
    maaz.ws(maazWs).store.bots.archive(bot(maaz, maazWs, 'Scribe')!.id);
    await maaz.sync.syncNow(maazWs);
    expect(fake.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
    expect(fake.items(sharedId).find((i) => i.data.name === 'Scribe')!.deleted).toBe(false);
    expect(maaz.notices.some((n) => /removed from this computer only/.test(n))).toBe(true);
    // And a later change to it does not bring it back here.
    fake.edit(sharedId, fake.items(sharedId).find((i) => i.data.name === 'Scribe')!.id, 'Brandon', (d) => ({ ...d, role: 'x' }));
    await maaz.sync.syncNow(maazWs);
    expect(bot(maaz, maazWs, 'Scribe')).toBeUndefined();
  });
});

describe('conflicts', () => {
  async function clash() {
    const pair = await sharedPair();
    const { brandon, maaz, maazWs } = pair;
    brandon.ws('ws1').store.bots.update(bot(brandon, 'ws1', 'Coder')!.id, { systemPrompt: 'Brandon’s version.' });
    await brandon.sync.syncNow('ws1');
    maaz.ws(maazWs).store.bots.update(bot(maaz, maazWs, 'Coder')!.id, { systemPrompt: 'Maaz’s version.' });
    const view = await maaz.sync.syncNow(maazWs);
    return { ...pair, view };
  }

  it('a push from an old version is a conflict with all three choices, and nothing is overwritten', async () => {
    const { maaz, maazWs, view } = await clash();
    expect(view.conflicts).toHaveLength(1);
    const c = view.conflicts[0]!;
    expect(c.name).toBe('Coder');
    expect(c.message).toMatch(/^Brandon changed Coder/);
    expect(c.canKeepBoth).toBe(true);
    // The pull did not overwrite Maaz's unsent edit.
    expect(bot(maaz, maazWs, 'Coder')!.systemPrompt).toBe('Maaz’s version.');
    expect(view.shared?.waiting).toBe(1);
  });

  it('keep theirs', async () => {
    const { maaz, maazWs, view } = await clash();
    const after = await maaz.sync.resolve(maazWs, view.conflicts[0]!.itemId, 'theirs');
    expect(bot(maaz, maazWs, 'Coder')!.systemPrompt).toBe('Brandon’s version.');
    expect(after.conflicts).toHaveLength(0);
    expect(after.shared?.waiting).toBe(0);
  });

  it('keep mine', async () => {
    const { fake, brandon, maaz, maazWs, view, sharedId } = await clash();
    await maaz.sync.resolve(maazWs, view.conflicts[0]!.itemId, 'mine');
    const stored = fake.items(sharedId).find((i) => i.id === view.conflicts[0]!.itemId)!;
    expect(stored.version).toBe(3);
    expect(stored.data.systemPrompt).toBe('Maaz’s version.');
    await brandon.sync.syncNow('ws1');
    expect(bot(brandon, 'ws1', 'Coder')!.systemPrompt).toBe('Maaz’s version.');
  });

  it('keep both', async () => {
    const { fake, brandon, maaz, maazWs, view, sharedId } = await clash();
    await maaz.sync.resolve(maazWs, view.conflicts[0]!.itemId, 'both');
    expect(bot(maaz, maazWs, 'Coder')!.systemPrompt).toBe('Brandon’s version.');
    expect(bot(maaz, maazWs, 'Coder (mine)')!.systemPrompt).toBe('Maaz’s version.');
    const bots = fake.items(sharedId).filter((i) => i.kind === 'bot').map((i) => i.data.name);
    expect(bots).toContain('Coder');
    expect(bots).toContain('Coder (mine)');
    await brandon.sync.syncNow('ws1');
    expect(bot(brandon, 'ws1', 'Coder (mine)')).toBeDefined();
  });
});

describe('offline, stopped, never shared', () => {
  it('an offline edit is kept, survives a restart, and is sent when back online', async () => {
    const { fake, maaz, maazWs, sharedId } = await sharedPair();
    fake.offline = true;
    maaz.ws(maazWs).store.bots.update(bot(maaz, maazWs, 'Coder')!.id, { role: 'reviews and ships' });
    await expect(maaz.sync.syncNow(maazWs)).rejects.toThrow();
    expect((await maaz.sync.view(maazWs)).shared?.waiting).toBe(1);

    const again = maaz.restart();
    expect((await again.sync.view(maazWs)).shared?.waiting).toBe(1);
    fake.offline = false;
    await again.sync.syncNow(maazWs);
    expect((await again.sync.view(maazWs)).shared?.waiting).toBe(0);
    expect(fake.items(sharedId).find((i) => i.data.name === 'Coder')!.data.role).toBe('reviews and ships');
  });

  it('when sharing is stopped, every app keeps its copy and stops pulling', async () => {
    const { fake, brandon, maaz, maazWs, sharedId } = await sharedPair();
    await brandon.sync.stopSharing('ws1');
    expect(fake.workspaces().find((w) => w.id === sharedId)!.stoppedAt).not.toBeNull();
    expect((await brandon.sync.view('ws1')).shared).toBeNull();

    const before = fake.requests.length;
    const view = await maaz.sync.syncNow(maazWs);
    expect(view.shared).toBeNull();
    expect(bot(maaz, maazWs, 'Coder')).toBeDefined();
    expect(maaz.notices.some((n) => /was stopped\. Your copy stays on this computer\./.test(n))).toBe(true);
    await maaz.sync.syncNow(maazWs);
    expect(fake.requests.length).toBe(before + 1); // the one 410, then nothing
  });

  it('leaving keeps the copy here and hides it from the list', async () => {
    const { maaz, maazWs } = await sharedPair();
    await maaz.sync.leave(maazWs);
    expect((await maaz.sync.view(maazWs)).shared).toBeNull();
    expect(bot(maaz, maazWs, 'Coder')).toBeDefined();
    expect(await maaz.sync.available()).toHaveLength(0);
  });

  it('a workspace that was never shared makes no request at all', async () => {
    const fake = fakeLobstack();
    const solo = app('Solo', fake.person('Solo', 'owner'), fake);
    brandonsBots(solo.ws('ws1').store);
    solo.sync.start();
    const ws = solo.ws('ws1');
    ws.bus.emit('bot.updated', { bot: ws.store.bots.list()[0]! });
    solo.sync.saved('ws1');
    await solo.runTimers();
    expect(fake.requests).toHaveLength(0);
    expect((await solo.sync.view('ws1')).shared).toBeNull();
  });

  it('signed out, a shared workspace makes no request and says why', async () => {
    const { fake, maaz, maazWs } = await sharedPair();
    maaz.signedIn = false;
    const before = fake.requests.length;
    maaz.sync.touch(maazWs);
    await maaz.runTimers();
    expect(fake.requests.length).toBe(before);
    expect((await maaz.sync.view(maazWs)).shared?.problem).toBe('Log In with Lobstack to keep Engineering in step.');
  });

  it('a viewer receives changes and never pushes', async () => {
    const { fake, brandon, maaz, maazWs } = await sharedPair({ maazRole: 'viewer' });
    maaz.ws(maazWs).store.bots.update(bot(maaz, maazWs, 'Coder')!.id, { role: 'mine only' });
    brandon.ws('ws1').store.bots.update(bot(brandon, 'ws1', 'Scribe')!.id, { role: 'writes minutes' });
    await brandon.sync.syncNow('ws1');
    const view = await maaz.sync.syncNow(maazWs);
    expect(fake.requests.filter((r) => r.person === 'Maaz' && r.method !== 'GET')).toHaveLength(0);
    expect(bot(maaz, maazWs, 'Scribe')!.role).toBe('writes minutes');
    expect(view.shared?.waiting).toBe(0);
  });
});

describe('history and restore', () => {
  it('lists versions newest first and restores one for everybody', async () => {
    const { fake, brandon, maaz, maazWs, sharedId } = await sharedPair();
    const coder = bot(maaz, maazWs, 'Coder')!;
    maaz.ws(maazWs).store.bots.update(coder.id, { systemPrompt: 'Second.' });
    await maaz.sync.syncNow(maazWs);
    maaz.ws(maazWs).store.bots.update(coder.id, { systemPrompt: 'Third.' });
    await maaz.sync.syncNow(maazWs);
    const itemId = (await maaz.sync.view(maazWs)).items[`bot:${coder.id}`]!.itemId;
    const history = await maaz.sync.history(maazWs, itemId);
    expect(history.map((v) => [v.version, v.editedBy])).toEqual([
      [3, 'Maaz'],
      [2, 'Maaz'],
      [1, 'Brandon'],
    ]);
    await maaz.sync.restore(maazWs, itemId, 1);
    expect(bot(maaz, maazWs, 'Coder')!.systemPrompt).toBe('You review code.');
    expect(fake.items(sharedId).find((i) => i.id === itemId)!.version).toBe(4);
    await brandon.sync.syncNow('ws1');
    expect(bot(brandon, 'ws1', 'Coder')!.systemPrompt).toBe('You review code.');
  });
});

describe('mergeForPush', () => {
  it('sends only the fields changed here, and keeps connectors this computer never had', () => {
    const server = { name: 'Coder', approvalPolicy: 'auto', connectorKinds: ['github', 'linear'], budgetUsd: 50 };
    const base = { name: 'Coder', approvalPolicy: 'ask_on_write', connectorKinds: ['github'], budgetUsd: 50 };
    const mine = { name: 'Coder 2', approvalPolicy: 'ask_on_write', connectorKinds: [], budgetUsd: 50 };
    expect(mergeForPush('bot', server, base, mine)).toEqual({
      name: 'Coder 2',
      approvalPolicy: 'auto',
      connectorKinds: ['linear'],
      budgetUsd: 50,
    });
  });
});
