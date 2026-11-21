import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { TABLE_LIMITS, TableError, ledgerCsv, parseCsv, summarizeLedger, toMicros } from '@harness/core';
import { applyPragmas, migrate, MIGRATIONS } from './schema.js';
import { openStore } from './store.js';
import type { Store } from './types.js';

const freshStore = (): Store => openStore({ file: ':memory:', workspaceName: 'Tables' });

function leads(store: Store) {
  return store.tables.create({
    name: 'Leads',
    description: 'Inbound, by week',
    createdBy: 'person',
    columns: [
      { name: 'Company', type: 'text' },
      { name: 'Value', type: 'number' },
      { name: 'Stage', type: 'select', options: ['New', 'Won', 'Lost'] },
      { name: 'Next call', type: 'date' },
      { name: 'Signed', type: 'checkbox' },
      { name: 'Site', type: 'url' },
      { name: 'Contact', type: 'email' },
    ],
  });
}

function runFor(store: Store, botId: string, client: string | null) {
  const channel = store.channels.dmFor(botId, 'Scout');
  const thread = store.threads.create({ channelId: channel.id, botId, title: 't' });
  const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: botId, bodyMd: '' });
  return store.runs.create({ messageId: reply.id, threadId: thread.id, botId, prompt: 'go', initiator: 'person', client });
}

describe('migration 27', () => {
  // Pinned to the version it tests (lessons.md, 41).
  it('adds the client columns and the three tables to a v26 database', () => {
    const db = new Database(':memory:');
    applyPragmas(db);
    migrate(db, MIGRATIONS.filter((m) => m.version <= 26));
    expect(migrate(db, MIGRATIONS.filter((m) => m.version <= 27))).toEqual([27]);
    const cols = (t: string) => (db.prepare(`SELECT name FROM pragma_table_info('${t}')`).all() as Array<{ name: string }>).map((c) => c.name);
    expect(cols('workspace')).toContain('bill_to');
    expect(cols('bot')).toContain('bill_to');
    expect(cols('run')).toContain('client');
    expect(cols('step')).toContain('cost_basis');
    for (const t of ['data_table', 'data_row', 'bot_table_access']) expect(cols(t).length).toBeGreaterThan(0);
  });
});

describe('who a run was for, and how its cost is known', () => {
  it('round-trips a run client and a step cost basis through the SQL', () => {
    const store = freshStore();
    const bot = store.bots.create({ name: 'Scout', role: '', systemPrompt: '' });
    const run = runFor(store, bot.id, 'Acme Corp');
    expect(store.runs.require(run.id).client).toBe('Acme Corp');
    const step = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call', model: 'claude-sonnet-5' });
    store.steps.complete(step.id, { costUsd: 0.01, costBasis: 'metered', latencyMs: 5 });
    expect(store.steps.get(step.id)!.costBasis).toBe('metered');
    // Set, not summed, and not cleared by a later completion that says nothing.
    store.steps.complete(step.id, { latencyMs: 6 });
    expect(store.steps.get(step.id)!.costBasis).toBe('metered');
    // A step that never said stays null -- read as estimated, never as metered.
    const other = store.steps.create({ runId: run.id, kind: 'tool', summary: 'x' });
    expect(store.steps.get(other.id)!.costBasis).toBeNull();
    store.close();
  });

  it('lists runs for the ledger with a label per run, and reconciles with Spend to the millionth', () => {
    const store = freshStore();
    const a = store.bots.create({ name: 'Scout', role: '', systemPrompt: '' });
    const b = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
    const spend = (botId: string, client: string | null, costs: Array<[number, 'metered' | 'estimated']>) => {
      const run = runFor(store, botId, client);
      for (const [usd, basis] of costs) {
        const s = store.steps.create({ runId: run.id, kind: 'think', summary: 'Model call', model: 'm' });
        store.steps.complete(s.id, { costUsd: usd, costBasis: basis, latencyMs: 1 });
        store.runs.addUsage(run.id, { tokensIn: 10, tokensOut: 2, tokensCached: 0, costUsd: usd });
      }
      return run;
    };
    spend(a.id, 'Acme', [[0.1, 'metered'], [0.2, 'metered']]);
    spend(a.id, 'Acme', [[0.0123456, 'estimated']]);
    spend(b.id, 'acme', [[0.05, 'metered']]); // same client, other spelling
    spend(b.id, 'Globex', [[0.3333333, 'metered']]);
    spend(b.id, null, [[0.07, 'estimated'], [0.0000004, 'metered']]);
    runFor(store, a.id, null); // a run that never called a model

    const month = store.spendSummary();
    const rows = store.runs.ledger({ from: month.monthStart });
    expect(rows).toHaveLength(6);
    expect(rows.find((r) => r.steps === 0)!.costLabel).toBe('none');
    expect(rows.filter((r) => r.costLabel === 'estimated')).toHaveLength(2);

    const summary = summarizeLedger(rows);
    // Same source, same period: the ledger total IS the Spend total.
    expect(toMicros(summary.totalUsd)).toBe(toMicros(month.totalUsd));
    for (const byBot of month.byBot) {
      const mine = rows.filter((r) => r.botId === byBot.botId).reduce((s, r) => s + toMicros(r.costUsd), 0);
      expect(mine).toBe(toMicros(byBot.usd));
    }

    // And the CSV's own rows add up to its total row, which is Spend's total.
    const csv = parseCsv(ledgerCsv(rows));
    const cost = csv[0]!.indexOf('cost_usd');
    const m = (r: string[]) => Math.round(Number(r[cost]) * 1e6);
    const runSum = csv.filter((r) => r[0] === 'run').reduce((s, r) => s + m(r), 0);
    const clientSum = csv.filter((r) => r[0] === 'client total').reduce((s, r) => s + m(r), 0);
    const total = m(csv.find((r) => r[0] === 'total')!);
    expect(runSum).toBe(total);
    expect(clientSum).toBe(total);
    expect(total).toBe(toMicros(month.totalUsd));

    // Filters: by client (any spelling), no client, bot, status.
    expect(store.runs.ledger({ client: 'ACME' })).toHaveLength(3);
    expect(store.runs.ledger({ client: null })).toHaveLength(2);
    expect(store.runs.ledger({ botId: b.id })).toHaveLength(3);
    expect(store.runs.ledger({ status: 'done' })).toHaveLength(0);
    expect(store.runs.clients()).toEqual(['Acme', 'Globex']);
    store.close();
  });
});

describe('tables', () => {
  it('creates a table with typed columns and adds, updates and removes rows', () => {
    const store = freshStore();
    const t = leads(store);
    expect(t.columns.map((c) => c.type)).toEqual(['text', 'number', 'select', 'date', 'checkbox', 'url', 'email']);
    expect(store.tables.find('leads')!.id).toBe(t.id);

    const [r1, r2] = store.tables.addRows(t.id, [
      { Company: 'Acme', Value: '12,000', Stage: 'new', 'Next call': '2026-10-02', Signed: 'no' },
      { company: 'Globex', value: 900, contact: 'ops@globex.example', site: 'https://globex.example' },
    ]);
    expect(r1!.cells).toMatchObject({ [t.columns[1]!.id]: 12000, [t.columns[2]!.id]: 'New', [t.columns[4]!.id]: false });
    expect(store.tables.get(t.id)!.rowCount).toBe(2);

    const [u] = store.tables.updateRows(t.id, [{ rowId: r1!.id, cells: { Stage: 'Won', Signed: true } }]);
    // Merged, not replaced: the company is still there.
    expect(u!.cells[t.columns[0]!.id]).toBe('Acme');
    expect(u!.cells[t.columns[2]!.id]).toBe('Won');

    // Clearing a cell removes it.
    store.tables.updateRows(t.id, [{ rowId: r2!.id, cells: { Contact: '' } }]);
    expect(t.columns[6]!.id in store.tables.row(t.id, r2!.id)!.cells).toBe(false);

    expect(store.tables.removeRows(t.id, [r2!.id, 'row_missing'])).toBe(1);
    expect(store.tables.rows(t.id).map((r) => r.id)).toEqual([r1!.id]);
    store.close();
  });

  it('refuses a value that does not fit its column, and writes nothing from that batch', () => {
    const store = freshStore();
    const t = leads(store);
    expect(() =>
      store.tables.addRows(t.id, [{ Company: 'Fine' }, { Company: 'Bad', Value: 'lots' }]),
    ).toThrow(/Row 2: "Value" takes a number/);
    expect(store.tables.rows(t.id)).toHaveLength(0);
    expect(() => store.tables.addRows(t.id, [{ Stage: 'Maybe' }])).toThrow(/one of: New, Won, Lost/);
    expect(() => store.tables.addRows(t.id, [{ Owner: 'Dan' }])).toThrow(/no column called "Owner"/);
    expect(() => store.tables.addRows(t.id, [{ Site: 'javascript:alert(1)' }])).toThrow(TableError);
    store.close();
  });

  it('adds, renames and removes columns, keeping cells across a rename', () => {
    const store = freshStore();
    const t = leads(store);
    const [row] = store.tables.addRows(t.id, [{ Company: 'Acme' }]);
    const company = t.columns[0]!;
    store.tables.updateColumn(t.id, company.id, { name: 'Client' });
    expect(store.tables.rows(t.id)[0]!.cells[company.id]).toBe('Acme');
    store.tables.updateRows(t.id, [{ rowId: row!.id, cells: { Client: 'Acme Ltd' } }]);

    expect(() => store.tables.addColumn(t.id, { name: 'client', type: 'text' })).toThrow(/already a column/);
    const withOwner = store.tables.addColumn(t.id, { name: 'Owner', type: 'text' });
    expect(withOwner.columns.at(-1)!.name).toBe('Owner');
    expect(store.tables.removeColumn(t.id, company.id).columns.some((c) => c.id === company.id)).toBe(false);

    // A choice still in use cannot be taken away.
    const stage = t.columns[2]!;
    store.tables.addRows(t.id, [{ Stage: 'Lost' }]);
    expect(() => store.tables.updateColumn(t.id, stage.id, { options: ['New', 'Won'] })).toThrow(/"Lost"/);
    expect(store.tables.updateColumn(t.id, stage.id, { options: ['New', 'Won', 'Lost', 'Paused'] }).columns[1]!.options).toContain('Paused');
    store.close();
  });

  it('keeps names unique and within their caps', () => {
    const store = freshStore();
    leads(store);
    expect(() => store.tables.create({ name: 'LEADS', createdBy: 'person' })).toThrow(/already a table/);
    expect(() => store.tables.create({ name: '  ', createdBy: 'person' })).toThrow(/needs a name/);
    expect(() => store.tables.create({ name: 'x'.repeat(TABLE_LIMITS.nameChars + 1), createdBy: 'person' })).toThrow(TableError);
    expect(() =>
      store.tables.create({
        name: 'Wide',
        createdBy: 'person',
        columns: Array.from({ length: TABLE_LIMITS.columns + 1 }, (_, i) => ({ name: `c${i}`, type: 'text' as const })),
      }),
    ).toThrow(/at most 30 columns/);
    store.close();
  });

  it('caps rows per table and per call', () => {
    const store = freshStore();
    const t = store.tables.create({ name: 'Log', createdBy: 'person', columns: [{ name: 'n', type: 'number' }] });
    expect(() =>
      store.tables.addRows(t.id, Array.from({ length: TABLE_LIMITS.rowsPerCall + 1 }, (_, i) => ({ n: i }))),
    ).toThrow(/At most 200 rows at a time/);
    const batch = Array.from({ length: TABLE_LIMITS.rowsPerCall }, (_, i) => ({ n: i }));
    for (let i = 0; i < TABLE_LIMITS.rowsPerTable / TABLE_LIMITS.rowsPerCall; i += 1) store.tables.addRows(t.id, batch);
    expect(store.tables.get(t.id)!.rowCount).toBe(TABLE_LIMITS.rowsPerTable);
    expect(() => store.tables.addRows(t.id, [{ n: 1 }])).toThrow(/at most 5000 rows and has 5000/);
    store.close();
  });

  it('caps a cell at its length', () => {
    const store = freshStore();
    const t = leads(store);
    expect(() => store.tables.addRows(t.id, [{ Company: 'x'.repeat(TABLE_LIMITS.cellChars + 1) }])).toThrow(/at most 2000/);
    store.close();
  });

  it('gives a bot read or write access per table, and takes it with the bot or the table', () => {
    const store = freshStore();
    const t = leads(store);
    const other = store.tables.create({ name: 'Tickets', createdBy: 'person' });
    const bot = store.bots.create({ name: 'Scout', role: '', systemPrompt: '' });
    store.tables.setAccess(t.id, bot.id, 'read');
    store.tables.setAccess(other.id, bot.id, 'write');
    expect(store.tables.accessOf(bot.id).map((a) => [a.tableId, a.mode])).toEqual(
      [[t.id, 'read'], [other.id, 'write']].sort((x, y) => x[0]!.localeCompare(y[0]!)),
    );
    store.tables.setAccess(t.id, bot.id, 'write');
    expect(store.tables.accessFor(t.id)).toEqual([{ botId: bot.id, tableId: t.id, mode: 'write' }]);
    store.tables.setAccess(t.id, bot.id, null);
    expect(store.tables.accessFor(t.id)).toEqual([]);

    store.tables.remove(other.id);
    expect(store.tables.accessOf(bot.id)).toEqual([]);
    store.close();
  });
});

describe('a ledger row a person can read (UX sweep A-45)', () => {
  it('names a run with no prompt by its conversation, never by nothing', () => {
    const store = freshStore();
    const bot = store.bots.create({ name: 'Scout', role: '', systemPrompt: '' });
    const channel = store.channels.dmFor(bot.id, 'Scout');
    const thread = store.threads.create({ channelId: channel.id, botId: bot.id, title: 'Morning inbox sweep' });
    const reply = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: bot.id, bodyMd: '' });
    store.runs.create({ messageId: reply.id, threadId: thread.id, botId: bot.id, prompt: '', initiator: 'person', client: null });
    const [row] = store.runs.ledger({});
    expect(row!.prompt).toBe('Morning inbox sweep');
    expect(row!.botName).toBe('Scout');
    store.close();
  });
});
