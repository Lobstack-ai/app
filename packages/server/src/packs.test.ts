import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parsePack, serialisePack, type Pack, type PackItemOf } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyPack,
  fileLinkStore,
  memoryLinkStore,
  packDiffers,
  packFromWorkspace,
  restorePack,
  type PackDeps,
  type PackLinkStore,
} from './packs.js';
import { installStarterSkill } from './seed.js';
import type { SecretVault } from './vault.js';

function memoryVault(): SecretVault & { entries: Map<string, Record<string, string>> } {
  const entries = new Map<string, Record<string, string>>();
  return {
    entries,
    put: async (ref, s) => void entries.set(ref, s),
    get: async (ref) => entries.get(ref) ?? {},
    remove: async (ref) => void entries.delete(ref),
    has: async (ref) => entries.has(ref),
  };
}

interface Machine {
  store: Store;
  links: PackLinkStore;
  vault: ReturnType<typeof memoryVault>;
  deps: PackDeps;
}

function machine(person: string, workspaceName = 'Engineering'): Machine {
  const store = openStore({ file: ':memory:', workspaceName });
  const links = memoryLinkStore();
  const vault = memoryVault();
  let tick = 0;
  return {
    store,
    links,
    vault,
    deps: { store, links, vault, person, appVersion: '0.9.2', now: () => new Date(Date.UTC(2026, 8, 29, 12, 0, tick++)).toISOString() },
  };
}

/** Dan's workspace: two bots, a custom connector, skills, a routine and a trigger. */
function dansWorkspace(m: Machine): { coder: string; scribe: string } {
  const { store } = m;
  const github = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: {}, credentialRef: 'con_secret_ref' });
  const linear = store.connectors.create({ kind: 'linear', label: 'Linear', transport: 'http', config: {} });
  const internal = store.connectors.create({
    kind: 'http-mcp',
    label: 'Internal tools',
    transport: 'http',
    config: { url: 'https://mcp.internal.example/sse' },
    credentialRef: 'con_internal_ref',
  });
  const review = installStarterSkill(store, 'code-review')!.skill;
  const { skill: house } = store.skills.upsert({
    slug: 'house-style',
    title: 'House style',
    description: 'How we write.',
    body: 'Short sentences.',
    version: '1.0.0',
    author: 'Dan',
    license: 'MIT',
    category: 'Writing',
    tags: ['style'],
    source: 'paste',
  });
  const coder = store.bots.create({
    name: 'Coder',
    role: 'writes code',
    systemPrompt: 'You write code.',
    approvalPolicy: 'ask_on_write',
    connectorIds: [github.id, linear.id, internal.id],
    skillIds: [review.id, house.id],
  });
  store.bots.update(coder.id, { budgetUsd: 20, profileMd: '- Dan likes tabs' });
  const scribe = store.bots.create({ name: 'Scribe', role: 'writes notes', systemPrompt: 'Take notes.', connectorIds: [linear.id] });
  store.routines.create({
    botId: coder.id,
    name: 'Daily report',
    instructionMd: 'Write the report.',
    toolAllowlist: ['github/list_issues'],
    scheduleCron: '0 9 * * 1-5',
  });
  store.triggers.create({
    botId: coder.id,
    name: 'CI failed',
    kind: 'ci_failed',
    instructionMd: 'Look at the failure.',
    secretRef: 'trigger:dans-secret',
    repoFilter: 'lobstack/app',
  });
  store.workspace.update({ knowledgeMd: '# Lobstack\nWe ship.' });
  return { coder: coder.id, scribe: scribe.id };
}

/** Through the file and back, the way a person moves it. */
function viaFile(pack: Pack): Pack {
  const parsed = parsePack(serialisePack(pack));
  if (!parsed.ok) throw new Error(parsed.problem);
  return parsed.pack;
}

function botItem(pack: Pack, name: string): PackItemOf<'bot'> {
  const item = pack.items.find((i) => i.kind === 'bot' && i.data.name === name);
  if (!item || item.kind !== 'bot') throw new Error(`no bot ${name}`);
  return item;
}

let dan: Machine;
let maaz: Machine;

beforeEach(() => {
  dan = machine('Dan');
  maaz = machine('Maaz');
});

afterEach(() => {
  dan.store.close();
  maaz.store.close();
});

describe('packFromWorkspace', () => {
  it('writes kinds and slugs, never local ids, secrets or notes', () => {
    dansWorkspace(dan);
    const pack = packFromWorkspace(dan.deps);
    const text = serialisePack(pack);

    for (const row of [
      ...dan.store.bots.list(),
      ...dan.store.connectors.list(),
      ...dan.store.skills.list(),
      ...dan.store.routines.list(),
      ...dan.store.triggers.list(),
    ]) {
      expect(text).not.toContain(row.id);
    }
    for (const secret of ['con_secret_ref', 'con_internal_ref', 'dans-secret', 'Dan likes tabs']) {
      expect(text).not.toContain(secret);
    }

    const coder = botItem(pack, 'Coder');
    expect(coder.data.connectorKinds).toEqual(['github', 'linear']);
    expect(coder.data.skillSlugs).toEqual(['code-review', 'house-style']);
    expect(coder.data.customConnectors).toHaveLength(1);
    expect(coder.data.budgetUsd).toBe(20);
    expect(coder.editedBy).toBe('Dan');
    expect(pack.items.map((i) => i.kind).sort()).toEqual(
      ['bot', 'bot', 'connector', 'knowledge', 'routine', 'skill', 'skill', 'trigger'].sort(),
    );
    expect(parsePack(text).ok).toBe(true);
  });

  it('keeps ids and versions when nothing changed, and bumps only what did', () => {
    const { coder } = dansWorkspace(dan);
    const first = packFromWorkspace(dan.deps);
    const again = packFromWorkspace(dan.deps);
    expect(again.items).toEqual(first.items);

    dan.store.bots.update(coder, { systemPrompt: 'You write careful code.' });
    const third = packFromWorkspace(dan.deps);
    const versions = (p: Pack): Record<string, number> => Object.fromEntries(p.items.map((i) => [i.id, i.version]));
    const bumped = Object.entries(versions(third)).filter(([id, v]) => versions(first)[id] !== v);
    expect(bumped).toEqual([[botItem(first, 'Coder').id, 2]]);
  });

  it('exports chosen bots with only what they use', () => {
    const { scribe } = dansWorkspace(dan);
    const pack = packFromWorkspace(dan.deps, { botIds: [scribe] });
    expect(pack.items.map((i) => `${i.kind}:${'name' in i.data ? i.data.name : ''}`)).toEqual(['bot:Scribe']);
  });
});

describe('applyPack', () => {
  it('round-trips a workspace to another machine', async () => {
    dansWorkspace(dan);
    maaz.store.connectors.create({ kind: 'github', label: 'My GitHub', transport: 'stdio', config: {} });
    const pack = viaFile(packFromWorkspace(dan.deps));

    const result = await applyPack(maaz.deps, pack, { labelFor: (k) => ({ github: 'GitHub', linear: 'Linear' })[k] ?? k });

    const bots = maaz.store.bots.list();
    expect(bots.map((b) => b.name).sort()).toEqual(['Coder', 'Scribe']);
    const coder = bots.find((b) => b.name === 'Coder')!;
    // GitHub maps to Maaz's own connector; Linear is missing and said so.
    const github = maaz.store.connectors.list().find((c) => c.kind === 'github')!;
    expect(coder.connectorIds).toEqual([github.id]);
    expect(result.needs.map((n) => n.line)).toEqual(['2 agents need Linear: connect yours']);
    // Skills by slug, created here.
    expect(maaz.store.skills.list().map((s) => s.slug).sort()).toEqual(['code-review', 'house-style']);
    expect(coder.skillIds).toHaveLength(2);
    expect(coder.budgetUsd).toBe(20);
    expect(coder.profileMd).toBe('');
    // Every bot has its DM.
    expect(maaz.store.channels.list().filter((c) => c.kind === 'dm')).toHaveLength(2);
    // The custom connector is offered, not installed.
    expect(maaz.store.connectors.list().some((c) => c.kind === 'http-mcp')).toBe(false);
    expect(result.suggestions.find((s) => s.field === 'add')?.message).toContain('https://mcp.internal.example/sse');
    // Routines and triggers arrive off; the trigger has a secret of its own.
    expect(maaz.store.routines.list().map((r) => [r.name, r.enabled, r.nextRunAt])).toEqual([['Daily report', false, null]]);
    const trigger = maaz.store.triggers.list()[0]!;
    expect(trigger.enabled).toBe(false);
    expect(trigger.secretRef).not.toBe('trigger:dans-secret');
    expect((await maaz.vault.get(trigger.secretRef)).secret).toMatch(/.{20,}/);
    expect(result.switchedOff.sort()).toEqual(['CI failed', 'Daily report']);
    // The knowledge page.
    expect(maaz.store.workspace.get().knowledgeMd).toBe('# Lobstack\nWe ship.');

    // And back out again: the same ids, and the same content apart from what stays local.
    const back = packFromWorkspace(maaz.deps);
    for (const item of pack.items) {
      if (item.kind === 'connector') continue;
      const mine = back.items.find((i) => i.id === item.id);
      expect(mine, item.kind).toBeDefined();
      if (item.kind === 'bot') {
        expect(mine!.data).toEqual({
          ...item.data,
          connectorKinds: item.data.connectorKinds.filter((k) => k === 'github'),
          customConnectors: [],
        });
      } else if (item.kind === 'routine' || item.kind === 'trigger') {
        expect(mine!.data).toEqual({ ...item.data, enabled: false });
      } else {
        expect(mine!.data).toEqual(item.data);
      }
    }
  });

  it('is idempotent: the same file twice changes nothing the second time', async () => {
    dansWorkspace(dan);
    const pack = viaFile(packFromWorkspace(dan.deps));
    await applyPack(maaz.deps, pack);
    const before = {
      bots: maaz.store.bots.list(),
      skills: maaz.store.skills.list(),
      routines: maaz.store.routines.list(),
      triggers: maaz.store.triggers.list(),
      channels: maaz.store.channels.list(),
    };
    const second = await applyPack(maaz.deps, pack);
    expect(second.entries.every((e) => e.action === 'unchanged' || e.action === 'choice')).toBe(true);
    expect(second.entries.filter((e) => e.action === 'choice').map((e) => e.kind)).toEqual(['connector']);
    expect(second.changed.bots).toEqual([]);
    expect({
      bots: maaz.store.bots.list(),
      skills: maaz.store.skills.list(),
      routines: maaz.store.routines.list(),
      triggers: maaz.store.triggers.list(),
      channels: maaz.store.channels.list(),
    }).toEqual(before);
  });

  it('a dry run says what would happen and changes nothing', async () => {
    dansWorkspace(dan);
    const pack = viaFile(packFromWorkspace(dan.deps));
    const preview = await applyPack(maaz.deps, pack, { dryRun: true });
    expect(maaz.store.bots.list()).toEqual([]);
    expect(maaz.store.skills.list()).toEqual([]);
    expect(maaz.store.triggers.list()).toEqual([]);
    expect(maaz.store.workspace.get().knowledgeMd).toBe('');
    expect(maaz.links.load().links).toEqual([]);
    expect(maaz.vault.entries.size).toBe(0);
    expect(preview.changed.bots).toEqual([]);

    const real = await applyPack(maaz.deps, pack);
    expect(real.entries).toEqual(preview.entries);
    expect(real.suggestions).toEqual(preview.suggestions);
    expect(real.needs).toEqual(preview.needs);
  });

  it('never makes a bot here ask less: "Never ask" arrives as a suggestion', async () => {
    const { coder } = dansWorkspace(dan);
    await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));

    dan.store.bots.update(coder, { approvalPolicy: 'auto', role: 'writes and ships code' });
    const v2 = viaFile(packFromWorkspace(dan.deps));
    const result = await applyPack(maaz.deps, v2);

    const mine = maaz.store.bots.findByName('Coder')!;
    expect(mine.approvalPolicy).toBe('ask_on_write');
    expect(mine.role).toBe('writes and ships code');
    const s = result.suggestions.find((x) => x.field === 'approvalPolicy')!;
    expect(s.message).toBe('Dan set Coder to Never ask.');
    expect([s.applyLabel, s.keepLabel]).toEqual(['Apply here', 'Keep asking']);
    expect(result.accepted).toEqual([]);
  });

  it('applies "Never ask" only when the person says yes', async () => {
    const { coder } = dansWorkspace(dan);
    await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    dan.store.bots.update(coder, { approvalPolicy: 'auto' });
    const v2 = viaFile(packFromWorkspace(dan.deps));
    const id = (await applyPack(maaz.deps, v2, { dryRun: true })).suggestions.find((x) => x.field === 'approvalPolicy')!.id;

    const result = await applyPack(maaz.deps, v2, { accept: [id] });
    expect(result.accepted).toEqual([id]);
    expect(maaz.store.bots.findByName('Coder')!.approvalPolicy).toBe('auto');
  });

  it('tightening applies straight away', async () => {
    const { coder } = dansWorkspace(dan);
    await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    dan.store.bots.update(coder, { approvalPolicy: 'ask_always', budgetUsd: 5 });
    const result = await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    const mine = maaz.store.bots.findByName('Coder')!;
    expect(mine.approvalPolicy).toBe('ask_always');
    expect(mine.budgetUsd).toBe(5);
    expect(result.suggestions.filter((s) => s.itemKind === 'bot')).toEqual([]);
  });

  it('asks about a connector kind once it could be bound here', async () => {
    const { coder } = dansWorkspace(dan);
    await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    // Maaz connects Linear. Dan's next edit names it, as it always did.
    const linear = maaz.store.connectors.create({ kind: 'linear', label: 'Linear', transport: 'http', config: {} });
    dan.store.bots.update(coder, { role: 'still writes code' });
    const result = await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    const s = result.suggestions.find((x) => x.itemKind === 'bot' && x.field === 'connectorKinds')!;
    expect(s.message).toBe('Dan gave Coder 1 more connector: linear.');
    expect(maaz.store.bots.findByName('Coder')!.connectorIds).not.toContain(linear.id);
    // "Apply here", pressed later: the same version again, with that one answer.
    maaz.store.bots.update(maaz.store.bots.findByName('Coder')!.id, { role: 'edited here since' });
    await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)), { accept: [s.id] });
    const after = maaz.store.bots.findByName('Coder')!;
    expect(after.connectorIds).toContain(linear.id);
    // Only the answer applied; the edit made here since was not overwritten.
    expect(after.role).toBe('edited here since');
  });

  it('holds a higher budget, a wider tool list and a routine turned on', async () => {
    const { coder } = dansWorkspace(dan);
    // Dan's routine is on already; Maaz's arrives off.
    await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    const routine = dan.store.routines.list()[0]!;
    dan.store.routines.update(routine.id, { toolAllowlist: [], instructionMd: 'Write a shorter report.' });
    dan.store.bots.update(coder, { budgetUsd: 100 });

    const result = await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    const mine = maaz.store.routines.list()[0]!;
    expect(mine.instructionMd).toBe('Write a shorter report.');
    expect(mine.toolAllowlist).toEqual(['github/list_issues']);
    expect(mine.enabled).toBe(false);
    expect(maaz.store.bots.findByName('Coder')!.budgetUsd).toBe(20);
    expect(result.suggestions.map((s) => s.message).sort()).toEqual(
      [
        'Dan let Daily report use any tool.',
        'Dan raised Coder’s budget to $100 a month.',
        'Dan turned Daily report on.',
        // Not added last time, so offered again: a custom connector is only ever added by a yes.
        'Dan uses a custom connector, Internal tools: https://mcp.internal.example/sse. Check it before you add it.',
      ].sort(),
    );
  });

  it('adds a custom connector only when accepted, without its token, and binds it', async () => {
    dansWorkspace(dan);
    const pack = viaFile(packFromWorkspace(dan.deps));
    const add = (await applyPack(maaz.deps, pack, { dryRun: true })).suggestions.find((s) => s.field === 'add')!;
    await applyPack(maaz.deps, pack, { accept: [add.id] });

    const custom = maaz.store.connectors.list().find((c) => c.kind === 'http-mcp')!;
    expect(custom.label).toBe('Internal tools');
    expect(JSON.parse(custom.configJson)).toEqual({ url: 'https://mcp.internal.example/sse' });
    expect(custom.credentialRef).toBeNull();
    expect(maaz.store.bots.findByName('Coder')!.connectorIds).toContain(custom.id);
  });

  it('links a skill that is already here and the same, and asks about one that differs', async () => {
    dansWorkspace(dan);
    installStarterSkill(maaz.store, 'code-review');
    maaz.store.skills.upsert({
      slug: 'house-style',
      title: 'House style',
      description: 'How Maaz writes.',
      body: 'Long sentences.',
      version: '1.0.0',
      author: 'Maaz',
      license: 'MIT',
      category: 'Writing',
      tags: [],
      source: 'paste',
    });
    const pack = viaFile(packFromWorkspace(dan.deps));
    const result = await applyPack(maaz.deps, pack);
    const byName = Object.fromEntries(result.entries.filter((e) => e.kind === 'skill').map((e) => [e.name, e.action]));
    expect(byName).toEqual({ 'Review what a linter cannot': 'unchanged', 'House style': 'choice' });
    expect(maaz.store.skills.bySlug('house-style')!.body).toBe('Long sentences.');
    const replace = result.suggestions.find((s) => s.field === 'replace')!;
    expect(replace.message).toBe('House style is already here, and Dan’s is different.');
    // Coder still gets both skills: bots match skills by slug.
    expect(maaz.store.bots.findByName('Coder')!.skillIds).toHaveLength(2);
    expect(maaz.store.skills.list()).toHaveLength(2);
  });

  it('fetches a skill a bot names from the library when nobody sent it', async () => {
    dansWorkspace(dan);
    const pack = viaFile(packFromWorkspace(dan.deps));
    const withoutSkills: Pack = { ...pack, items: pack.items.filter((i) => i.kind !== 'skill') };
    const result = await applyPack(maaz.deps, withoutSkills);
    expect(result.fromLibrary).toEqual(['code-review']);
    expect(result.missingSkills).toEqual(['house-style']);
    expect(maaz.store.bots.findByName('Coder')!.skillIds).toHaveLength(1);
  });

  it('creates a "Never ask" bot asking before it changes anything', async () => {
    const { coder } = dansWorkspace(dan);
    dan.store.bots.update(coder, { approvalPolicy: 'auto' });
    const result = await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    expect(maaz.store.bots.findByName('Coder')!.approvalPolicy).toBe('ask_on_write');
    expect(result.suggestions.find((s) => s.field === 'approvalPolicy')!.message).toBe('Dan set Coder to Never ask.');
  });

  it('gives a bot a new name when the name is taken here', async () => {
    dansWorkspace(dan);
    maaz.store.bots.create({ name: 'Coder', role: 'mine', systemPrompt: '' });
    const result = await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    expect(maaz.store.bots.list().map((b) => b.name).sort()).toEqual(['Coder', 'Coder 2', 'Scribe']);
    expect(result.entries.find((e) => e.kind === 'bot' && e.name === 'Coder')!.detail).toMatch(/Coder 2/);
    // Its routine went to the new bot, not to Maaz's own Coder.
    const coder2 = maaz.store.bots.findByName('Coder 2')!;
    expect(maaz.store.routines.list()[0]!.botId).toBe(coder2.id);
  });

  it('a delete is a choice and removes nothing unless accepted', async () => {
    dansWorkspace(dan);
    const pack = viaFile(packFromWorkspace(dan.deps));
    await applyPack(maaz.deps, pack);
    const scribe = botItem(pack, 'Scribe');
    const tombstone: Pack = { ...pack, items: [{ ...scribe, version: scribe.version + 1, deleted: true }] };

    const held = await applyPack(maaz.deps, tombstone, { dryRun: true });
    const del = held.suggestions.find((s) => s.field === 'delete')!;
    expect(del.message).toBe('Dan deleted Scribe.');
    expect([del.applyLabel, del.keepLabel]).toEqual(['Delete here', 'Keep it']);
    expect(maaz.store.bots.findByName('Scribe')!.archived).toBe(false);

    await applyPack(maaz.deps, tombstone, { accept: [del.id] });
    expect(maaz.store.bots.list().map((b) => b.name)).toEqual(['Coder']);
  });

  it('keeps the knowledge page here and asks, when both have written one', async () => {
    dansWorkspace(dan);
    maaz.store.workspace.update({ knowledgeMd: '# Maaz notes' });
    const result = await applyPack(maaz.deps, viaFile(packFromWorkspace(dan.deps)));
    expect(maaz.store.workspace.get().knowledgeMd).toBe('# Maaz notes');
    expect(result.suggestions.find((s) => s.itemKind === 'knowledge')!.message).toBe(
      'Dan’s knowledge page is different from the one here.',
    );
  });

  it('keeps templates that arrive and sends them on', async () => {
    dansWorkspace(dan);
    const pack = viaFile(packFromWorkspace(dan.deps));
    pack.items.push({
      kind: 'template',
      id: 'shr_tpl_triage',
      version: 1,
      editedBy: 'Dan',
      editedAt: '2026-09-29T12:00:00.000Z',
      data: {
        name: 'Triage',
        role: 'sorts what came in',
        blurb: 'Sorts the inbox.',
        systemPrompt: 'Sort it.',
        approvalPolicy: 'ask_on_write',
        connectorKinds: ['gmail'],
        skillSlugs: [],
      },
    });
    await applyPack(maaz.deps, pack);
    expect(packFromWorkspace(maaz.deps).items.find((i) => i.kind === 'template')?.id).toBe('shr_tpl_triage');
  });
});

describe('going back to a pack made here (backups)', () => {
  it('undoes newer edits, looser and tighter, and brings back what was deleted', async () => {
    const dan = machine('Dan');
    const { coder, scribe } = dansWorkspace(dan);
    const then = viaFile(packFromWorkspace(dan.deps));
    const before = dan.store.bots.get(coder)!;
    dan.store.bots.update(coder, { systemPrompt: 'Something else', approvalPolicy: before.approvalPolicy === 'auto' ? 'ask_always' : 'auto' });
    dan.store.bots.update(scribe, { archived: true });
    expect(packDiffers(dan.deps, then)).toBe(2);
    await restorePack(dan.deps, then);
    expect(dan.store.bots.get(coder)).toMatchObject({ systemPrompt: before.systemPrompt, approvalPolicy: before.approvalPolicy });
    expect(dan.store.bots.list().map((b) => b.name).sort()).toEqual(then.items.flatMap((i) => (i.kind === 'bot' ? [i.data.name] : [])).sort());
    expect(packDiffers(dan.deps, viaFile(packFromWorkspace(dan.deps)))).toBe(0);
  });
});

describe('fileLinkStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'packs-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps links in the workspace folder, so ids survive a restart', () => {
    dansWorkspace(dan);
    const file = join(dir, 'shared-items.json');
    const deps = { ...dan.deps, links: fileLinkStore(file) };
    const first = packFromWorkspace(deps);
    const second = packFromWorkspace({ ...deps, links: fileLinkStore(file) });
    expect(second.items.map((i) => i.id)).toEqual(first.items.map((i) => i.id));
    expect(JSON.parse(readFileSync(file, 'utf8')).lobstackLinks).toBe(1);
  });

  it('treats a damaged file as no links rather than failing', () => {
    const file = join(dir, 'shared-items.json');
    writeFileSync(file, '{nope');
    expect(fileLinkStore(file).load()).toEqual({ links: [], templates: [] });
  });
});
