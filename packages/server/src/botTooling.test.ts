import { mkdtempSync, rmSync } from 'node:fs';
import { PAYMENT_TOOLS } from './payments/tools.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  LOCAL_SERVER,
  LOOKUP_TOOLS,
  TOOL_FAMILIES,
  familyOf,
  type Bot,
  type Id,
  type LocalToolSpec,
  type StartSessionSpec,
} from '@harness/core';
import { COPILOT_BUILTIN_TOOL_NAMES, canValidate, createMockRuntime, strictParameters } from '@harness/runtime';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { buildChannelTools } from './channelTools.js';
import { ConnectorManager } from './connectors/manager.js';
import { buildConnectorTools } from './connectorTools.js';
import { buildLibraryTools } from './libraryTools.js';
import { buildLocalTools, type LocalToolContext } from './localTools.js';
import { LOCAL_TOOL_SERVER, Orchestrator } from './orchestrator.js';
import { buildRunRoutineTool } from './runRoutineTool.js';
import { buildSpendTools } from './spendTools.js';
import { buildTableTools, matchKey } from './tableTools.js';
import { grantedToolNames } from './threadWork.js';
import { memoryVault } from './vault.js';

/*
 * Bot tooling (Brandon, 2026-10-02): "bot is being dumb about simply adding to
 * an existing Table... implement ALL THE RIGHT TOOLING FOR EVERY SINGLE FEATURE
 * FOR BOTS." These hold the new tools to what they promise, the refusals to
 * saying what the person does next, and the tool list to the families the
 * prompt describes.
 */

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function world(): { store: Store; bus: EventBus; events: string[] } {
  const store = openStore({ file: ':memory:', workspaceName: 'Agency' });
  const bus = new EventBus();
  const events: string[] = [];
  bus.onAny((e) => events.push(e));
  return { store, bus, events };
}

const byName = (tools: LocalToolSpec[]) => new Map(tools.map((t) => [t.name, t] as const));

/** Run a tool the way an engine does: the card first (which may refuse), then the handler. */
async function call(tool: LocalToolSpec, args: unknown): Promise<{ card: string; result: Record<string, unknown> }> {
  const card = tool.detailFor ? await tool.detailFor(args) : '';
  const result = (await tool.handler(args)) as Record<string, unknown>;
  return { card, result };
}

/** Every local tool a bot can be given, with every optional part switched on. */
function everyTool(store: Store, bus: EventBus, bot: Bot, threadId: Id): LocalToolSpec[] {
  const ctx: LocalToolContext = {
    store,
    bus,
    bot,
    threadId,
    runId: 'run_x',
    runMessageId: 'msg_x',
    messageDepth: 0,
    userMemory: store.memory,
    jobs: { proposePlan: async () => ({ approvedAlready: false }), progress: () => undefined, submit: () => undefined } as never,
    startHandoffRun: async () => ({ threadId: 't', runId: 'r' }),
    dispatchToTeammate: async () => ({ botId: 'b', runId: 'r', messageId: 'm' }) as never,
    awaitRuns: async () => [],
    publishArtifact: async () => ({ ok: true, bytes: 1 }),
    workingDir: '/tmp',
    readStoredFile: () => null,
    triggerHost: { service: {} as never },
    runRoutine: async () => ({ runId: 'r' }),
    desktop: { lastApp: () => 'Notes', act: async () => ({ ok: true }) },
    making: { service: { can: () => false } as never, own: null, ownTool: false, begin: () => ({}) as never },
  };
  return buildLocalTools(ctx);
}

describe('the tool list and the families the prompt describes', () => {
  it('puts every tool a bot can have in a family, and every family tool exists', () => {
    const { store, bus } = world();
    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    store.bots.create({ name: 'Ana', role: '', systemPrompt: '' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: '' });
    const names = everyTool(store, bus, bot, thread.id).map((t) => t.name);

    // A tool nobody described is a tool the prompt never mentions.
    expect(names.filter((n) => !familyOf(n))).toEqual([]);
    // shell, edit_file and write_file are built beside the repository, and the
    // payment tools by the orchestrator when Labs payments are on, not here;
    // read_local_file and list_local_folder by the orchestrator too, with the run's folders (localFiles.test.ts).
    // The access requests are built by setupTools.ts beside them (setupTools.test.ts).
    // Logins, keys and payments are built by the orchestrator from the vaults
    // (loginTools.ts, secretTools.ts, checkoutTools.ts; credentials.test.ts).
    const elsewhere = new Set<string>([
      // The clock, alarms and this computer, by the orchestrator in every run (alarms.test.ts).
      ...(TOOL_FAMILIES.find((f) => f.id === 'basics')?.tools ?? []),
      // update_brief only in a channel thread; this world is a DM (harness.test.ts covers it).
      'update_brief',
      'shell', 'edit_file', 'write_file', 'read_local_file', 'list_local_folder', 'save_local_file', ...PAYMENT_TOOLS, 'request_repo_binding', 'request_connector_writes', 'request_connector', 'request_computer_control',
      ...(TOOL_FAMILIES.find((f) => f.id === 'vault')?.tools ?? []),
      // The person's own Mail and Calendar, by the orchestrator when the agent may use them (ownAppTools.test.ts).
      ...(TOOL_FAMILIES.find((f) => f.tools.includes('read_my_mail'))?.tools ?? []),
    ]);
    const missing = TOOL_FAMILIES.flatMap((f) => f.tools).filter((t) => !names.includes(t) && !elsewhere.has(t));
    expect(missing).toEqual([]);
  });

  it('only lets lookups that really are lookups past an allowlist', () => {
    const { store, bus } = world();
    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: '' });
    const tools = byName(everyTool(store, bus, bot, thread.id));
    for (const name of LOOKUP_TOOLS) {
      const t = tools.get(name);
      expect(t, name).toBeDefined();
      expect(t!.readOnly, name).toBe(true);
      expect(t!.kind, name).toBeUndefined();
    }
  });

  /*
   * "File read not working at all" (Brandon, 2026-10-30): the Library reader
   * was called `read_file`, which is also the Copilot runtime's own file
   * reader, and Copilot ran ITS tool for every call ("Error: No file path
   * provided"). No tool of ours may share a name with one of Copilot's.
   */
  it('names no tool the way a Copilot built-in is named, so every call reaches ours', () => {
    const { store, bus } = world();
    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const sales = store.channels.create({ kind: 'channel', name: 'sales', memberBotIds: [bot.id] });
    const thread = store.threads.create({ channelId: sales.id, botId: bot.id, title: '' });
    const names = [
      ...everyTool(store, bus, bot, thread.id).map((t) => t.name),
      ...TOOL_FAMILIES.flatMap((f) => f.tools),
    ];
    expect(names).toContain('read_library_file');
    expect(names.filter((n) => COPILOT_BUILTIN_TOOL_NAMES.has(n))).toEqual([]);
  });

  /*
   * Every call's arguments are checked against its tool's schema before it
   * runs (runtime toolArgs.ts), and a schema the validator cannot read is not
   * checked at all. So every harness tool's schema must be readable. Strict
   * mode (what OpenAI decodes against) is offered only to a tool already
   * closed at the top, so it can never change what a tool accepts.
   */
  it('gives every tool a schema the argument check can read', () => {
    const { store, bus } = world();
    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const sales = store.channels.create({ kind: 'channel', name: 'sales', memberBotIds: [bot.id] });
    const thread = store.threads.create({ channelId: sales.id, botId: bot.id, title: '' });
    const tools = everyTool(store, bus, bot, thread.id);
    expect(tools.length).toBeGreaterThan(20);
    expect(tools.filter((t) => !canValidate(t.parameters ?? { type: 'object', properties: {} })).map((t) => t.name)).toEqual([]);
    const strict = tools.filter((t) => strictParameters(t.parameters ?? { type: 'object', properties: {} }));
    for (const t of strict) expect(t.parameters?.additionalProperties, t.name).toBe(false);
  });

  it('spells the local server the way the orchestrator does', () => {
    expect(LOCAL_SERVER).toBe(LOCAL_TOOL_SERVER);
  });
});

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

describe('tables', () => {
  function setup(mode: 'read' | 'write' = 'write') {
    const w = world();
    const bot = w.store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '' });
    const leads = w.store.tables.create({
      name: 'Leads',
      createdBy: 'person',
      columns: [
        { name: 'Company', type: 'text' },
        { name: 'Website', type: 'url' },
        { name: 'Status', type: 'select', options: ['New', 'Contacted'] },
      ],
    });
    w.store.tables.setAccess(leads.id, bot.id, mode);
    w.store.tables.addRows(leads.id, [
      { Company: 'Acme', Website: 'https://www.acme.com/', Status: 'Contacted' },
      { Company: 'Globex', Website: 'https://globex.io' },
    ]);
    const tools = byName(buildTableTools({ store: w.store, bus: w.bus, bot }));
    return { ...w, bot, leads, tools };
  }

  it('matches a website however it was written, and a name however it was cased', () => {
    const url = { id: 'c', name: 'Website', type: 'url' as const, options: [] };
    const text = { id: 'c', name: 'Company', type: 'text' as const, options: [] };
    expect(matchKey(url, 'https://www.Acme.com/')).toBe('acme.com');
    expect(matchKey(url, 'acme.com')).toBe('acme.com');
    expect(matchKey(text, 'acme.com/about?x=1')).toBe('acme.com/about');
    expect(matchKey(text, '  Acme   Corp ')).toBe('acme corp');
    expect(matchKey(text, 'Acme Inc')).not.toBe(matchKey(text, 'Acme'));
  });

  it('upsert_rows adds only the new rows, and says which were already there', async () => {
    const { store, tools, leads, events } = setup();
    const { card, result } = await call(tools.get('upsert_rows')!, {
      table: 'Leads',
      key: 'Website',
      rows: [
        { Company: 'Acme Corp', Website: 'https://Acme.com' },
        { Company: 'Initech', Website: 'https://initech.com' },
        { Company: 'Initech again', Website: 'https://www.initech.com/' },
        { Company: 'Hooli', Website: 'https://hooli.xyz' },
      ],
    });
    expect(card).toContain('Leads · matched on Website');
    expect(card).toContain('Adding 2:');
    expect(card).toContain('https://Acme.com (already there)');
    expect(card).toContain('https://www.initech.com/ (repeated in this call)');
    expect(result).toMatchObject({ ok: true, added: 2, updated: 0 });
    const rows = store.tables.rows(leads.id);
    expect(rows).toHaveLength(4);
    // The person's row is untouched: skip is the default.
    const acme = rows.find((r) => String(r.cells[leads.columns[1]!.id]).includes('acme'))!;
    expect(acme.cells[leads.columns[0]!.id]).toBe('Acme');
    expect(events).toContain('table.changed');
  });

  it('upsert_rows with on_match update changes only the cells that differ, and keeps the key as written', async () => {
    const { store, tools, leads } = setup();
    const { card, result } = await call(tools.get('upsert_rows')!, {
      table: 'Leads',
      key: 'Website',
      on_match: 'update',
      rows: [
        { Website: 'https://www.globex.io/', Status: 'New', Company: 'Globex' },
        { Website: 'https://acme.com', Status: 'Contacted' },
      ],
    });
    expect(card).toContain('Updating 1:');
    expect(card).toContain('Status: (empty) → New');
    expect(result).toMatchObject({ added: 0, updated: 1 });
    const globex = store.tables.rows(leads.id).find((r) => r.cells[leads.columns[0]!.id] === 'Globex')!;
    expect(globex.cells[leads.columns[1]!.id]).toBe('https://globex.io');
    expect(globex.cells[leads.columns[2]!.id]).toBe('New');
  });

  it('upsert_rows refuses before anyone is asked when there is nothing to do, or a row has no key', async () => {
    const { tools } = setup();
    const up = tools.get('upsert_rows')!;
    expect(() => up.detailFor!({ table: 'Leads', key: 'Website', rows: [{ Website: 'https://ACME.com' }] })).toThrow(
      /Nothing to add: every row is already in "Leads", matched on Website \(https:\/\/ACME\.com\)/,
    );
    expect(() => up.detailFor!({ table: 'Leads', key: 'Website', rows: [{ Company: 'NoSite' }] })).toThrow(
      /Row 1 has no Website/,
    );
    expect(() => up.detailFor!({ table: 'Leads', key: 'Phone', rows: [{ Company: 'X' }] })).toThrow(/no column called "Phone"/);
  });

  it('a read-only table refuses a write with exactly where the person changes that', () => {
    const { tools } = setup('read');
    for (const name of ['add_rows', 'upsert_rows', 'update_rows'] as const) {
      expect(() => tools.get(name)!.detailFor!({ table: 'Leads', key: 'Website', rows: [{ Company: 'X', Website: 'https://x.com' }], updates: [{ _id: 'r', set: {} }] }), name).toThrow(
        /Tables → Leads → Agents \(set Prospecting to "Can read and change"\), or in Prospecting's profile → Tables/,
      );
    }
  });

  it('says the same about a table that exists but is not shared as one that does not exist, with both ways forward', async () => {
    const { store, bot, tools } = setup();
    store.tables.create({ name: 'Secret', createdBy: 'person', columns: [{ name: 'X', type: 'text' }] });
    const refusal = (name: string): Promise<string> =>
      tools.get('describe_table')!.handler({ table: name }).then(() => '', (err: Error) => err.message);
    const unshared = await refusal('Secret');
    const absent = await refusal('Nowhere');
    expect(unshared).toContain(`Tables → Secret → Agents, or in ${bot.name}'s profile → Tables`);
    expect(unshared).toContain('create_table');
    expect(unshared.replace('Secret', 'Nowhere').replace('Secret', 'Nowhere')).toBe(absent);
  });

  it('asked to make a table whose name is taken by one it cannot see, says how to get that one shared', () => {
    const { store, tools } = setup();
    store.tables.create({ name: 'Accounts', createdBy: 'person', columns: [] });
    const make = tools.get('create_table')!;
    expect(() => make.detailFor!({ name: 'accounts', columns: [] })).toThrow(
      /already a table called "Accounts" in this workspace, not shared with you\. .*Tables → Accounts → Agents/,
    );
    expect(() => make.detailFor!({ name: 'Leads', columns: [] })).toThrow(/it is shared with you: use it/);
    // A new name is offered as a card, not refused.
    expect(make.detailFor!({ name: 'Prospects', columns: [{ name: 'Company', type: 'text' }] })).toContain('Prospects');
  });

  it('list_tables with nothing shared says how to share one', async () => {
    const { store, bus } = world();
    const bot = store.bots.create({ name: 'Solo', role: '', systemPrompt: '' });
    const out = (await byName(buildTableTools({ store, bus, bot })).get('list_tables')!.handler({})) as { note: string };
    expect(out.note).toContain("Tables → (the table) → Agents, or in Solo's profile → Tables");
    expect(out.note).toContain('create_table');
  });

  it('query_table pages with next_offset until every row has been read', async () => {
    const { store, tools, leads } = setup();
    store.tables.addRows(leads.id, Array.from({ length: 5 }, (_, i) => ({ Company: `Co ${i}` })));
    const seen: string[] = [];
    let offset: number | undefined = 0;
    let calls = 0;
    while (offset !== undefined && calls < 10) {
      const out = (await tools.get('query_table')!.handler({ table: 'Leads', limit: 3, offset })) as {
        rows: Array<{ _id: string }>;
        next_offset?: number;
      };
      seen.push(...out.rows.map((r) => r._id));
      offset = out.next_offset;
      calls += 1;
    }
    expect(calls).toBe(3);
    expect(new Set(seen).size).toBe(7);
  });

  it('describe_table says what this bot may do and who else it is shared with', async () => {
    const { store, tools, leads } = setup('read');
    const ana = store.bots.create({ name: 'Ana', role: '', systemPrompt: '' });
    store.tables.setAccess(leads.id, ana.id, 'write');
    const out = (await tools.get('describe_table')!.handler({ table: 'Leads' })) as Record<string, unknown>;
    expect(out.youCan).toBe('read');
    expect(out.sharedWith).toEqual(
      expect.arrayContaining([
        { bot: 'Prospecting', can: 'read' },
        { bot: 'Ana', can: 'read and change' },
      ]),
    );
  });
});

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

describe('files', () => {
  it('lists a file with a link to where it was posted, so the person can open it', async () => {
    const { store } = world();
    const bot = store.bots.create({ name: 'Writer', role: '', systemPrompt: '' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Brief' });
    const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    const run = store.runs.create({ threadId: thread.id, botId: bot.id, messageId: msg.id, prompt: 'go', initiator: 'person' });
    store.artifacts.create({ runId: run.id, messageId: msg.id, kind: 'file', title: 'Brief', name: 'brief.md', mediaType: 'text/markdown', sha256: 'sha_brief' });
    const tools = byName(buildLibraryTools({ store, botId: bot.id, threadId: thread.id, readBytes: () => Buffer.from('# Brief') }));
    const listed = (await tools.get('list_library_files')!.handler({})) as { files: Array<{ link?: string }> };
    expect(listed.files[0]?.link).toBe(`#thread/${thread.id}/${msg.id}`);
    const read = (await tools.get('read_library_file')!.handler({ file: 'brief.md' })) as { link?: string; text?: string };
    expect(read.link).toBe(`#thread/${thread.id}/${msg.id}`);
    expect(read.text).toBe('# Brief');
  });
});

/* ------------------------------------------------------------------ */
/* Channels                                                            */
/* ------------------------------------------------------------------ */

describe('channels', () => {
  function setup() {
    const w = world();
    const bot = w.store.bots.create({ name: 'Scout', role: '', systemPrompt: '' });
    const ana = w.store.bots.create({ name: 'Ana', role: '', systemPrompt: '' });
    const sales = w.store.channels.create({ kind: 'channel', name: 'sales', memberBotIds: [bot.id, ana.id] });
    const ops = w.store.channels.create({ kind: 'channel', name: 'ops', memberBotIds: [ana.id] });
    const dm = w.store.channels.dmFor(bot.id, bot.name);
    const anaDm = w.store.channels.dmFor(ana.id, ana.name);
    const here = w.store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Here' });
    const sThread = w.store.threads.create({ channelId: sales.id, botId: ana.id, title: 'Pipeline' });
    w.store.messages.create({ threadId: sThread.id, authorKind: 'human', authorId: 'me', bodyMd: 'Where are we on Acme?' });
    w.store.messages.create({ threadId: sThread.id, authorKind: 'bot', authorId: ana.id, bodyMd: 'Proposal sent Tuesday.' });
    const oThread = w.store.threads.create({ channelId: ops.id, botId: ana.id, title: 'Private' });
    w.store.messages.create({ threadId: oThread.id, authorKind: 'human', authorId: 'me', bodyMd: 'secret ops talk' });
    const anaThread = w.store.threads.create({ channelId: anaDm.id, botId: ana.id, title: 'Ana DM' });
    w.store.messages.create({ threadId: anaThread.id, authorKind: 'human', authorId: 'me', bodyMd: 'just for Ana' });
    const tools = byName(buildChannelTools({ store: w.store, bus: w.bus, bot, threadId: here.id, messageDepth: () => 2 }));
    return { ...w, bot, ana, sales, ops, dm, here, sThread, tools };
  }

  it('lists only the channels it is in and its own direct messages', async () => {
    const { tools } = setup();
    const out = (await tools.get('list_channels')!.handler({})) as { channels: Array<{ name: string; bots: string[] }> };
    expect(out.channels.map((c) => c.name).sort()).toEqual(['#sales', 'your direct messages']);
    expect(out.channels.find((c) => c.name === '#sales')?.bots).toEqual(['Ana']);
  });

  it('reads the latest messages in a channel it is in, oldest first, with links', async () => {
    const { tools, sThread } = setup();
    const out = (await tools.get('read_channel')!.handler({ channel: '#Sales' })) as {
      messages: Array<{ from: string; text: string; threadId: string; link: string }>;
    };
    expect(out.messages.map((m) => [m.from, m.text])).toEqual([
      ['a person', 'Where are we on Acme?'],
      ['Ana', 'Proposal sent Tuesday.'],
    ]);
    expect(out.messages[0]?.threadId).toBe(sThread.id);
    expect(out.messages[0]?.link).toMatch(new RegExp(`^#thread/${sThread.id}/`));
  });

  it('refuses a channel it is not in exactly as one that does not exist, and never reads another bot\'s DMs', async () => {
    const { tools } = setup();
    const msg = async (channel: string): Promise<string> =>
      tools.get('read_channel')!.handler({ channel }).then(() => '', (e: Error) => e.message);
    const ops = await msg('#ops');
    expect(ops).toContain('You are not in a channel called "#ops"');
    expect((await msg('#nowhere')).replace('#nowhere', '#ops')).toBe(ops);
    expect(await msg('Ana')).toContain('You are not in a channel called "Ana"');
  });

  it('posts a new thread in a channel, as the bot, at the run\'s depth, and wakes nobody', async () => {
    const { store, tools, sales, bot, events } = setup();
    const post = tools.get('post_to_channel')!;
    expect(post.readOnly).toBe(false);
    expect(post.targetFor!({ channel: '#sales', message: 'x' })).toBe('post_to_channel:sales:new');
    const { card, result } = await call(post, { channel: 'sales', title: 'Weekly leads', message: '12 new leads this week.' });
    expect(card).toBe('#sales, a new thread: Weekly leads\n\n12 new leads this week.');
    expect(result.ok).toBe(true);
    const thread = store.threads.listByChannel(sales.id).find((t) => t.title === 'Weekly leads')!;
    const [m] = store.messages.listByThread(thread.id);
    expect(m).toMatchObject({ authorKind: 'bot', authorId: bot.id, bodyMd: '12 new leads this week.', triggerDepth: 2 });
    expect(events).toContain('message.created');
    // A post is a message, not a dispatch: no run was started for anyone.
    expect(store.runs.active()).toEqual([]);
  });

  it('replies in an existing thread, and refuses posting into the conversation it is in', async () => {
    const { store, tools, sThread, here, dm } = setup();
    const post = tools.get('post_to_channel')!;
    await call(post, { channel: '#sales', thread: sThread.id, message: 'Following up today.' });
    expect(store.messages.listByThread(sThread.id).at(-1)?.bodyMd).toBe('Following up today.');
    expect(() => post.detailFor!({ channel: dm.id, thread: here.id, message: 'hi' })).toThrow(/That is this conversation/);
  });
});

/* ------------------------------------------------------------------ */
/* Connectors                                                          */
/* ------------------------------------------------------------------ */

describe('connectors', () => {
  it('says what the bot has, what it could be given, and how to connect the rest -- with no settings or keys', async () => {
    const { store } = world();
    const gh = store.connectors.create({ kind: 'github', label: 'GitHub', transport: 'stdio', config: { owner: 'acme-secret-org' }, credentialRef: 'vault:gh-key' });
    store.connectors.setStatus(gh.id, 'ready', null);
    const pg = store.connectors.create({ kind: 'postgres', label: 'Warehouse', transport: 'stdio', config: { url: 'postgres://u:p@db/x' } });
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '', connectorIds: [gh.id] });
    const tool = buildConnectorTools({ store, bot })[0]!;
    expect(tool.readOnly).toBe(true);

    const out = (await tool.handler({ search: 'stripe' })) as {
      yours: Array<{ name: string; status: string }>;
      notGivenToYou: Array<{ name: string; howToGetIt: string }>;
      search: Array<{ service: string; state: string; howToGetIt?: string }>;
    };
    expect(out.yours).toEqual([expect.objectContaining({ name: 'GitHub', status: 'connected' })]);
    expect(out.notGivenToYou).toEqual([{ name: 'Warehouse', service: expect.any(String), howToGetIt: "The person ticks Warehouse in Ops's profile → Connectors." }]);
    const stripe = out.search.find((s) => s.service.includes('Stripe'));
    expect(stripe?.state).toBe('not connected');
    expect(stripe?.howToGetIt).toMatch(/^The person opens Connectors, chooses Stripe, .*; then ticks it in Ops's profile → Connectors\.$/);

    const text = JSON.stringify(out);
    expect(text).not.toContain('acme-secret-org');
    expect(text).not.toContain('vault:gh-key');
    expect(text).not.toContain('postgres://');
    expect(pg.id).toBeTruthy();
  });

  it('says plainly when nothing in the library matches', async () => {
    const { store } = world();
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    const out = (await buildConnectorTools({ store, bot })[0]!.handler({ search: 'zzqx-no-such-service' })) as { note: string };
    expect(out.note).toContain('Custom tool (web address)');
  });
});

/* ------------------------------------------------------------------ */
/* Spend                                                               */
/* ------------------------------------------------------------------ */

describe('my_spend', () => {
  it('reads its own budget and client, and says the person sets them', async () => {
    const { store } = world();
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    store.bots.update(bot.id, { budgetUsd: 25, billTo: 'Acme Corp' });
    const out = (await buildSpendTools({ store, bot })[0]!.handler({})) as Record<string, unknown>;
    expect(out).toMatchObject({ spentUsd: 0, budgetUsd: 25, leftUsd: 25, pausedForBudget: false, billedTo: 'Acme Corp' });
    expect(out.note).toContain("Ops's profile → Budget");
  });

  it('falls back to the workspace client, and says when there is no budget', async () => {
    const { store } = world();
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    store.workspace.update({ billTo: 'Globex' });
    const out = (await buildSpendTools({ store, bot })[0]!.handler({})) as Record<string, unknown>;
    expect(out).toMatchObject({ budgetUsd: null, billedTo: 'Globex' });
    expect(out.note).toMatch(/^You have no monthly budget\./);
  });
});

/* ------------------------------------------------------------------ */
/* run_routine                                                         */
/* ------------------------------------------------------------------ */

describe('run_routine', () => {
  function setup(opts: { unattended?: boolean; fromRoutine?: boolean } = {}) {
    const { store } = world();
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    const other = store.bots.create({ name: 'Ana', role: '', systemPrompt: '' });
    const mine = store.routines.create({ botId: bot.id, name: 'Morning sweep', instructionMd: 'Sweep.', toolAllowlist: [] });
    store.routines.create({ botId: other.id, name: 'Ana report', instructionMd: 'Report.', toolAllowlist: [] });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: '' });
    const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    const run = store.runs.create({
      threadId: thread.id,
      botId: bot.id,
      messageId: msg.id,
      prompt: 'go',
      initiator: 'person',
      ...(opts.fromRoutine ? { routineId: mine.id } : {}),
    });
    const started: Id[] = [];
    const tool = buildRunRoutineTool({
      store,
      botId: bot.id,
      runId: () => run.id,
      unattended: () => opts.unattended ?? false,
      run: async (id) => {
        started.push(id);
        return { runId: run.id };
      },
    })[0]!;
    return { store, tool, mine, started, thread };
  }

  it('runs one of its own routines now, by name', async () => {
    const { tool, mine, started, thread } = setup();
    const { card, result } = await call(tool, { routine: 'morning sweep' });
    expect(card).toBe('Morning sweep\n\nSweep.');
    expect(started).toEqual([mine.id]);
    expect(result).toMatchObject({ ok: true, started: 'Morning sweep', link: `#thread/${thread.id}` });
  });

  it("refuses another bot's routine", () => {
    const { tool } = setup();
    expect(() => tool.detailFor!({ routine: 'Ana report' })).toThrow(/You have no routine called "Ana report"/);
  });

  it('refuses with nobody watching, and from inside a routine run, before anyone is asked', async () => {
    for (const opts of [{ unattended: true }, { fromRoutine: true }]) {
      const { tool, started } = setup(opts);
      expect(() => tool.detailFor!({ routine: 'Morning sweep' })).toThrow(/routine/);
      expect((await tool.handler({ routine: 'Morning sweep' })) as { ok: boolean }).toMatchObject({ ok: false });
      expect(started).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Routines learned from a run that only looked                        */
/* ------------------------------------------------------------------ */

describe('a routine allowlist', () => {
  it('carries the row writes of a table it read, and not one the person refused', () => {
    const { store } = world();
    const bot = store.bots.create({ name: 'Ops', role: '', systemPrompt: '' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: '' });
    const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    const run = store.runs.create({ threadId: thread.id, botId: bot.id, messageId: msg.id, prompt: 'go', initiator: 'person' });
    const step = (tool: string, ok: boolean) => {
      const s = store.steps.create({ runId: run.id, kind: 'tool', summary: `harness/${tool}` });
      const c = store.toolCalls.create({ stepId: s.id, runId: run.id, server: 'harness', tool, args: {}, isReadOnly: false });
      store.toolCalls.complete(c.id, { ok, result: {} });
    };
    step('query_table', true);
    step('add_rows', false);
    expect(grantedToolNames(store, thread.id)).toEqual(['harness/query_table', 'harness/upsert_rows', 'harness/update_rows']);
  });
});

/* ------------------------------------------------------------------ */
/* The session a restricted run gets                                   */
/* ------------------------------------------------------------------ */

describe('a restricted session', () => {
  it('can still look things up, and its prompt says what is missing and how the person gets it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tooling-'));
    dirs.push(dir);
    const { store, bus } = world();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
    await runtime.start();
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
      workDir: dir,
      attachmentDir: dir,
      runRoutine: async () => ({ runId: 'r' }),
    });
    const specs: StartSessionSpec[] = [];
    const start = runtime.startSession.bind(runtime);
    runtime.startSession = async (spec) => {
      specs.push(spec);
      return start(spec);
    };
    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    const routine = store.routines.create({ botId: bot.id, name: 'Find leads', instructionMd: 'Find leads.', toolAllowlist: ['harness/post_document'] });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: 'Find leads' });
    const { runId } = await orchestrator.startRun({
      threadId: thread.id,
      botId: bot.id,
      prompt: 'Find leads.',
      routineId: routine.id,
      toolAllowlist: routine.toolAllowlist,
    });
    await orchestrator.waitFor(runId);

    const spec = specs[0]!;
    const names = spec.localTools!.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['post_document', 'list_tables', 'query_table', 'ask_human', 'list_connectors']));
    expect(names).not.toContain('add_rows');
    expect(spec.systemPrompt).toContain("## This run's limits");
    expect(spec.systemPrompt).toContain('This run is the routine "Find leads"');
    expect(spec.systemPrompt).toMatch(/Not available in this run: .*Tables: add_rows, upsert_rows/);
    await orchestrator.shutdown();
    await runtime.stop();
  });

  it('offers run_routine and says nothing about limits in an ordinary conversation', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tooling-'));
    dirs.push(dir);
    const { store, bus } = world();
    const runtime = createMockRuntime({ speed: 0, persistDir: join(dir, 's') });
    await runtime.start();
    const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
      workDir: dir,
      attachmentDir: dir,
      runRoutine: async () => ({ runId: 'r' }),
    });
    const specs: StartSessionSpec[] = [];
    const start = runtime.startSession.bind(runtime);
    runtime.startSession = async (spec) => {
      specs.push(spec);
      return start(spec);
    };
    const bot = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '', approvalPolicy: 'auto' });
    const dm = store.channels.dmFor(bot.id, bot.name);
    const thread = store.threads.create({ channelId: dm.id, botId: bot.id, title: '' });
    const { runId } = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: 'hi' });
    await orchestrator.waitFor(runId);
    const spec = specs[0]!;
    expect(spec.localTools!.map((t) => t.name)).toEqual(expect.arrayContaining(['run_routine', 'upsert_rows', 'post_to_channel', 'my_spend']));
    expect(spec.systemPrompt).toContain('## Your tools');
    expect(spec.systemPrompt).not.toContain("## This run's limits");
    await orchestrator.shutdown();
    await runtime.stop();
  });
});
