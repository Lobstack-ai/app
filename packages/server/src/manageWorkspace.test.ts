import { describe, expect, it } from 'vitest';
import { applyApprovalPolicy, type Artifact, type Bot, type LocalToolSpec, type PermissionAsk } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { buildLibraryTools } from './libraryTools.js';
import { buildRoutineTools, ROUTINE_TOOLS } from './routineTools.js';
import { buildSkillTools, SKILL_TOOLS } from './skillTools.js';
import { buildTableTools } from './tableTools.js';

/*
 * A bot managing the workspace (2026-10-01): a table's shape, its own
 * routines, skills, and the files it can read. Each change runs the same code
 * the screens do; these hold the tools to the reach and the approvals they
 * promise.
 */

function world(): { store: Store; bus: EventBus; events: string[] } {
  const store = openStore({ file: ':memory:', workspaceName: 'Agency' });
  const bus = new EventBus();
  const events: string[] = [];
  bus.onAny((e) => events.push(e));
  return { store, bus, events };
}

const byName = (tools: LocalToolSpec[]) => new Map(tools.map((t) => [t.name, t] as const));

/** Run a tool the way an engine does: the card first (which may refuse), then the handler. */
async function call(tool: LocalToolSpec, args: unknown): Promise<{ card: string; result: unknown }> {
  const card = tool.detailFor ? await tool.detailFor(args) : '';
  const result = await tool.handler(args);
  return { card, result };
}

const ask = (tool: LocalToolSpec, args: unknown): PermissionAsk => ({
  requestId: 'rq',
  kind: tool.kind ?? (tool.readOnly ? 'read' : 'custom_tool'),
  intention: tool.intentionFor?.(args) ?? tool.name,
  target: tool.targetFor?.(args) ?? tool.name,
  detail: '',
  readOnly: tool.readOnly,
  canRememberForSession: true,
  server: null,
  args,
});

describe('the setup approval kind', () => {
  it('asks on every policy, ignores an earlier "always allow", and refuses with nobody watching', () => {
    const a: PermissionAsk = { ...ask({ name: 'x', description: '', parameters: {}, readOnly: false, kind: 'setup', handler: async () => null }, {}), target: 't' };
    for (const policy of ['auto', 'ask_on_write', 'ask_always'] as const) {
      expect(applyApprovalPolicy(policy, a, new Set(['t']), { unattended: false }).action, policy).toBe('ask');
      expect(applyApprovalPolicy(policy, a, new Set(), { unattended: true }).action, policy).toBe('auto_deny');
    }
    // Even a tool that wrongly claimed to be read-only.
    expect(applyApprovalPolicy('auto', { ...a, readOnly: true }, new Set(), { unattended: false }).action).toBe('ask');
  });
});

describe('table shape', () => {
  function setup() {
    const w = world();
    const bot = w.store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const leads = w.store.tables.create({ name: 'Leads', createdBy: 'person', columns: [{ name: 'Name', type: 'text' }] });
    w.store.tables.setAccess(leads.id, bot.id, 'write');
    const tools = byName(buildTableTools({ store: w.store, bus: w.bus, bot }));
    return { ...w, bot, leads, tools };
  }

  it('adds typed columns to a table it may change, and refuses a name already there', async () => {
    const { store, tools, leads, events } = setup();
    const add = tools.get('add_columns')!;
    expect(add.kind).toBeUndefined(); // an ordinary write: the bot's own approval setting
    const { card } = await call(add, {
      table: 'Leads',
      columns: [
        { name: 'Website', type: 'url' },
        { name: 'Status', type: 'select', options: ['New', 'Ready to send', 'Sent'] },
      ],
    });
    expect(card).toContain('Now: Name (text)');
    expect(card).toContain('- Status (select: New | Ready to send | Sent)');
    const t = store.tables.require(leads.id);
    expect(t.columns.map((c) => `${c.name}:${c.type}`)).toEqual(['Name:text', 'Website:url', 'Status:select']);
    expect(events).toContain('table.changed');
    expect(() => add.detailFor!({ table: 'Leads', columns: [{ name: 'status', type: 'text' }] })).toThrow(/already has a column called "status"/);
  });

  it('renames a column and changes choices, but will not drop a choice a row still uses', async () => {
    const { store, tools, leads } = setup();
    store.tables.addColumn(leads.id, { name: 'Status', type: 'select', options: ['New', 'Sent'] });
    store.tables.addRows(leads.id, [{ Name: 'Acme', Status: 'Sent' }]);
    const upd = tools.get('update_column')!;
    expect(upd.kind).toBe('setup');
    const { card } = await call(upd, { table: 'Leads', column: 'name', new_name: 'Company' });
    expect(card).toContain('Column: Name → Company');
    await call(upd, { table: 'Leads', column: 'Status', options: ['New', 'Sent', 'Replied'] });
    expect(store.tables.require(leads.id).columns.find((c) => c.name === 'Status')!.options).toEqual(['New', 'Sent', 'Replied']);
    await expect(upd.handler({ table: 'Leads', column: 'Status', options: ['New'] })).rejects.toThrow(/Rows still use "Sent"/);
    expect(() => upd.detailFor!({ table: 'Leads', column: 'Company', options: ['a'] })).toThrow(/not a choice column/);
  });

  it('removes a column, renames and deletes the table, each saying what it will cost first', async () => {
    const { store, tools, leads } = setup();
    store.tables.addColumn(leads.id, { name: 'Notes', type: 'text' });
    store.tables.addRows(leads.id, [{ Name: 'Acme', Notes: 'warm' }, { Name: 'Globex' }]);
    const rm = await call(tools.get('remove_column')!, { table: 'Leads', column: 'Notes' });
    expect(rm.card).toContain('1 of 2 rows have a value in it');
    expect(store.tables.require(leads.id).columns.map((c) => c.name)).toEqual(['Name']);

    store.tables.create({ name: 'Tickets', createdBy: 'person', columns: [{ name: 'T', type: 'text' }] });
    expect(() => tools.get('update_table')!.detailFor!({ table: 'Leads', new_name: 'tickets' })).toThrow(/already a table called/);
    await call(tools.get('update_table')!, { table: 'Leads', new_name: 'Prospects', description: 'Agencies to contact' });
    expect(store.tables.require(leads.id).name).toBe('Prospects');

    const del = await call(tools.get('delete_table')!, { table: 'Prospects' });
    expect(del.card).toContain('2 rows');
    expect(del.card).toContain('cannot be undone');
    expect(store.tables.find('Prospects')).toBeUndefined();
  });

  it('changes nothing on a table it may only read, or one not shared with it', () => {
    const { store, bot, tools } = setup();
    const ro = store.tables.create({ name: 'Payroll', createdBy: 'person', columns: [{ name: 'Who', type: 'text' }] });
    store.tables.setAccess(ro.id, bot.id, 'read');
    store.tables.create({ name: 'Secret', createdBy: 'person', columns: [{ name: 'X', type: 'text' }] });
    for (const name of ['add_columns', 'update_column', 'remove_column', 'update_table', 'delete_table']) {
      const t = tools.get(name)!;
      expect(() => t.detailFor!({ table: 'Payroll', column: 'Who', new_name: 'y', columns: [{ name: 'z', type: 'text' }] }), name).toThrow(/not change it/);
      expect(() => t.detailFor!({ table: 'Secret', column: 'X', new_name: 'y', columns: [{ name: 'z', type: 'text' }] }), name).toThrow(/No table called "Secret" is shared with you/);
    }
  });
});

describe('routines', () => {
  function setup() {
    const w = world();
    const me = w.store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const other = w.store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const mine = w.store.routines.create({ botId: me.id, name: 'Morning research', instructionMd: 'Research the 5 newest leads.', toolAllowlist: [], sourceThreadId: null, scheduleCron: '30 7 * * 1-5', timezone: 'America/Chicago' });
    const theirs = w.store.routines.create({ botId: other.id, name: 'Payouts', instructionMd: 'Reconcile.', toolAllowlist: [], sourceThreadId: null, scheduleCron: null, timezone: 'America/Chicago' });
    const tools = byName(buildRoutineTools({ store: w.store, bus: w.bus, botId: me.id }));
    return { ...w, me, mine, theirs, tools };
  }

  it('lists only its own routines, and the changing ones are setup', async () => {
    const { tools } = setup();
    expect([...tools.keys()].sort()).toEqual([...ROUTINE_TOOLS].sort());
    const listed = (await tools.get('list_routines')!.handler({})) as { routines: Array<{ name: string }> };
    expect(listed.routines.map((r) => r.name)).toEqual(['Morning research']);
    expect(tools.get('list_routines')!.readOnly).toBe(true);
    expect(tools.get('update_routine')!.kind).toBe('setup');
    expect(tools.get('delete_routine')!.kind).toBe('setup');
  });

  it('changes the schedule, re-arms the next run, pauses, and refuses a bad schedule before asking', async () => {
    const { store, tools, mine, events } = setup();
    const upd = tools.get('update_routine')!;
    expect(() => upd.detailFor!({ routine: 'Morning research', cron: 'every morning' })).toThrow(/not a valid schedule/);
    const { card } = await call(upd, { routine: 'morning research', cron: '0 7 * * 1-5' });
    expect(card).toContain('Schedule: 30 7 * * 1-5 (America/Chicago) → 0 7 * * 1-5 (America/Chicago)');
    const after = store.routines.require(mine.id);
    expect(after.scheduleCron).toBe('0 7 * * 1-5');
    expect(after.nextRunAt).not.toBeNull();
    expect(events).toContain('routine.updated');
    expect(upd.intentionFor!({ routine: 'Morning research', enabled: false })).toBe('Pause the schedule Morning research');
    await call(upd, { routine: 'Morning research', enabled: false });
    expect(store.routines.require(mine.id)).toMatchObject({ enabled: false, nextRunAt: null });
    expect(() => upd.detailFor!({ routine: 'Morning research' })).toThrow(/Say what to change/);
  });

  it("cannot see or touch another bot's routine, and deletes its own", async () => {
    const { store, tools, theirs, mine } = setup();
    expect(() => tools.get('update_routine')!.detailFor!({ routine: 'Payouts', enabled: false })).toThrow(/no routine called "Payouts"/);
    expect(() => tools.get('delete_routine')!.detailFor!({ routine: theirs.id })).toThrow(/no routine called/);
    const { card } = await call(tools.get('delete_routine')!, { routine: mine.id });
    expect(card).toContain('cannot be undone');
    expect(store.routines.get(mine.id)).toBeUndefined();
    expect(store.routines.get(theirs.id)).toBeDefined();
  });
});

describe('skills', () => {
  function setup() {
    const w = world();
    const me = w.store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const other = w.store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const tools = byName(buildSkillTools({ store: w.store, bus: w.bus, botId: me.id }));
    return { ...w, me, other, tools };
  }

  it('writes a skill, uses it, edits it with a diff on the card, and stops using it', async () => {
    const { store, me, tools } = setup();
    expect([...tools.keys()].sort()).toEqual([...SKILL_TOOLS].sort());
    for (const n of ['save_skill', 'attach_skill', 'detach_skill', 'delete_skill']) expect(tools.get(n)!.kind, n).toBe('setup');
    for (const n of ['list_skills', 'read_skill']) expect(tools.get(n)!.readOnly, n).toBe(true);

    expect(() => tools.get('save_skill')!.detailFor!({ name: 'agency-outreach', body: 'Steps' })).toThrow(/needs a description/);
    const saved = await call(tools.get('save_skill')!, {
      name: 'Agency outreach',
      title: 'Agency outreach',
      description: 'Research an agency and draft a first email.',
      body: '1. Read the site.\n2. Find one signal.\n3. Draft under 90 words.',
    });
    expect(saved.card).toContain('Research an agency and draft a first email.');
    const skill = store.skills.bySlug('agency-outreach')!;
    expect(skill).toBeDefined();
    expect(store.bots.get(me.id)!.skillIds).not.toContain(skill.id);

    await call(tools.get('attach_skill')!, { skill: 'agency-outreach' });
    expect(store.bots.get(me.id)!.skillIds).toContain(skill.id);
    expect(() => tools.get('attach_skill')!.detailFor!({ skill: 'agency-outreach' })).toThrow(/already use/);

    const edit = await call(tools.get('save_skill')!, { name: 'agency-outreach', body: '1. Read the site.\n2. Find one signal.\n3. Draft under 80 words.' });
    expect(edit.card).toContain('-3. Draft under 90 words.');
    expect(edit.card).toContain('+3. Draft under 80 words.');
    expect(edit.card).toContain('Used by: Prospecting');
    expect(store.skills.bySlug('agency-outreach')!.body).toContain('under 80 words');
    expect(() => tools.get('save_skill')!.detailFor!({ name: 'agency-outreach', body: '1. Read the site.\n2. Find one signal.\n3. Draft under 80 words.' })).toThrow(/Nothing would change/);

    await call(tools.get('detach_skill')!, { skill: 'Agency outreach' });
    expect(store.bots.get(me.id)!.skillIds).not.toContain(skill.id);
  });

  it('adds a library skill when it attaches one, and deleting a skill unbinds every bot', async () => {
    const { store, me, other, tools } = setup();
    const listed = (await tools.get('list_skills')!.handler({})) as { inLibrary: Array<{ name: string }> };
    expect(listed.inLibrary.map((s) => s.name)).toContain('account-research');
    await call(tools.get('attach_skill')!, { skill: 'account-research' });
    const s = store.skills.bySlug('account-research')!;
    expect(store.bots.get(me.id)!.skillIds).toContain(s.id);

    store.bots.update(other.id, { skillIds: [s.id] });
    const del = await call(tools.get('delete_skill')!, { skill: 'account-research' });
    expect(del.card).toContain('Used by: Prospecting, Ledger');
    expect(store.skills.bySlug('account-research')).toBeUndefined();
    expect(store.bots.get(me.id)!.skillIds).toEqual([]);
    expect(store.bots.get(other.id)!.skillIds).toEqual([]);
  });

  it('refuses a body over the size limit before anyone is asked', () => {
    const { tools } = setup();
    expect(() =>
      tools.get('save_skill')!.detailFor!({ name: 'huge', description: 'd', body: 'x'.repeat(70_000) }),
    ).toThrow(/at most 64k/);
  });
});

describe('files', () => {
  function setup() {
    const w = world();
    const me = w.store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const other = w.store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const texts = new Map<string, string>();
    const post = (bot: Bot, threadId: string, name: string, text: string | null, mediaType = 'text/markdown'): Artifact => {
      const message = w.store.messages.create({ threadId, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
      const run = w.store.runs.create({ threadId, botId: bot.id, messageId: message.id, prompt: 'p', initiator: 'person' });
      const sha = `sha_${texts.size}_${name}`;
      if (text !== null) texts.set(sha, text);
      return w.store.artifacts.create({ runId: run.id, messageId: message.id, kind: 'file', title: name, name, mediaType, bytes: text?.length ?? 10, sha256: sha });
    };
    const myThread = w.store.threads.create({ channelId: w.store.channels.dmFor(me.id, me.name).id, botId: me.id }).id;
    const otherThread = w.store.threads.create({ channelId: w.store.channels.dmFor(other.id, other.name).id, botId: other.id }).id;
    const tools = byName(
      buildLibraryTools({
        store: w.store,
        botId: me.id,
        threadId: myThread,
        readBytes: (sha) => (texts.has(sha) ? Buffer.from(texts.get(sha)!, 'utf8') : null),
      }),
    );
    return { ...w, me, other, myThread, otherThread, post, tools };
  }

  it("lists what it made, what is in this thread and other agents' files, newest version of each", async () => {
    const { me, other, myThread, otherThread, post, tools } = setup();
    post(me, myThread, 'acme-brief.md', 'v1');
    post(me, myThread, 'acme-brief.md', 'v2');
    post(other, myThread, 'shared-note.md', 'in this thread');
    post(other, otherThread, 'payroll.md', 'private');
    const listed = (await tools.get('list_library_files')!.handler({})) as { files: Array<{ name: string; version: number; versions: number }> };
    const names = listed.files.map((f) => f.name).sort();
    // Everything is readable by teammates (2026-11-01): another agent's DM included.
    expect(names).toEqual(['acme-brief.md', 'payroll.md', 'shared-note.md']);
    expect(listed.files.find((f) => f.name === 'acme-brief.md')).toMatchObject({ version: 2, versions: 2 });
    for (const n of ['list_library_files', 'read_library_file']) expect(tools.get(n)!.readOnly).toBe(true);
  });

  it('reads the newest version or a named one, says when a file cannot be read, and refuses what it cannot see', async () => {
    const { me, other, myThread, otherThread, post, tools, ...w } = setup();
    post(me, myThread, 'acme-brief.md', 'first draft');
    post(me, myThread, 'acme-brief.md', 'second draft');
    post(me, myThread, 'deck.pptx', null, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    post(other, otherThread, 'payroll.md', 'private');
    const read = tools.get('read_library_file')!;
    expect(await read.handler({ file: 'acme-brief.md' })).toMatchObject({ text: 'second draft', version: 2 });
    expect(await read.handler({ file: 'acme-brief.md', version: 1 })).toMatchObject({ text: 'first draft', version: 1 });
    expect(await read.handler({ file: 'deck.pptx' })).toMatchObject({ note: expect.stringMatching(/no longer stored/) });
    expect(await read.handler({ file: 'payroll.md' })).toMatchObject({ from: 'a conversation with Ledger' });
    // An archived conversation is out of reach.
    w.store.threads.archive(otherThread);
    await expect(read.handler({ file: 'payroll.md' })).rejects.toThrow(/no file "payroll.md"/);
  });
});
