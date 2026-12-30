/**
 * The bot's side of Tables: the tools to read and keep small structured
 * records between runs -- leads, tickets, a client's deliverables -- and to
 * shape the table itself.
 *
 * WHAT A BOT MAY TOUCH
 *
 * Only tables a person has shared with it, in Tables or in the bot's profile,
 * read or read-and-change -- per bot and per table, the way connectors are.
 * Access is checked at EVERY call, not when the session opens: a session
 * outlives the run that opened it, and a person who takes a table away in the
 * middle of a conversation means now. A table the bot cannot use is reported
 * exactly like one that does not exist, so the tools are not a way to find out
 * what else the workspace keeps.
 *
 * APPROVALS
 *
 * `list_tables`, `describe_table` and `query_table` are read-only and never ask.
 * The row writes (`add_rows`, `upsert_rows`, `update_rows`, `delete_rows`) and
 * `create_table` and `add_columns` are not, so they go through the bot's own
 * approval setting like any other write: on "ask on write" a person sees the
 * rows before they land, and a scheduled run with nobody watching is refused
 * unless the bot runs without approvals -- the existing unattended rule, not a
 * new one. Each write says what it will do in the card (`intentionFor`), shows
 * the rows (`detailFor`), and keys "allow for this session" on the table and
 * the act (`targetFor`), so one click on "add rows to Leads" is not a licence to
 * delete rows from Tickets.
 *
 * A write that cannot be applied -- no access, a column that is not there, a
 * value of the wrong type -- throws from `detailFor`, so it is refused with the
 * reason and nobody is asked to approve a call that was always going to fail.
 *
 * What a query returns is whatever was put in the table, sometimes by a bot
 * reading the web, so the engine labels it untrusted data (wire.ts).
 */

import {
  COLUMN_TYPES,
  COLUMN_TYPE_LABEL,
  FILTER_OPS,
  findColumn,
  TABLE_LIMITS,
  TableError,
  cellText,
  coerceCell,
  coerceCells,
  queryRows,
  rowByName,
  type DataTable,
  type LocalToolSpec,
  type RowFilter,
  type TableAccessMode,
  type TableColumn,
  type TableRow,
} from '@harness/core';
import type { LocalToolContext } from './localTools.js';
import { redact } from './vault.js';

type Ctx = Pick<LocalToolContext, 'store' | 'bus' | 'bot'>;

/** The tool names, for the prompt, the tests and anything that lists them. */
export const TABLE_READ_TOOLS = ['list_tables', 'describe_table', 'query_table'] as const;
export const TABLE_WRITE_TOOLS = ['add_rows', 'upsert_rows', 'update_rows', 'delete_rows', 'create_table', 'add_columns'] as const;
/** Changing what a table IS: always asks, never unattended (approval kind `setup`). */
export const TABLE_SETUP_TOOLS = ['update_table', 'update_column', 'remove_column', 'delete_table'] as const;

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

function describeColumns(columns: readonly TableColumn[]): string {
  if (columns.length === 0) return 'no columns yet';
  return columns
    .map((c) => `${c.name} (${c.type}${c.type === 'select' ? `: ${c.options.join(' | ')}` : ''})`)
    .join(', ');
}

/** A handful of rows as a plain grid, for an approval card. */
function preview(rows: ReadonlyArray<Record<string, unknown>>, max = 10): string {
  const lines = rows.slice(0, max).map((r, i) => {
    const parts = Object.entries(r).map(([k, v]) => `${k}: ${cellText((v ?? null) as never)}`);
    return `${i + 1}. ${parts.join(' · ')}`;
  });
  if (rows.length > max) lines.push(`… and ${rows.length - max} more`);
  return lines.join('\n');
}

/**
 * A bot's cell values, redacted like everything else a model writes to disk:
 * a table is read back into prompts, so a token pasted into one would travel.
 */
function scrub(cells: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cells)) out[k] = typeof v === 'string' ? redact(v) : v;
  return out;
}


/** Looks like a web address with or without its scheme: "acme.com", "https://www.acme.com/". */
const DOMAINISH = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:[/?#].*)?$/i;

/**
 * A key cell as the text two records are compared on (upsert_rows).
 *
 * Case and spacing never make two companies, and nor does the way a website
 * was written: "https://www.Acme.com/" and "acme.com" are one lead. That
 * applies to a link column and to any text that looks like an address, because
 * people keep websites in plain text columns too. Nothing cleverer: "Acme Inc"
 * and "Acme" stay two, since guessing there merges two real companies.
 */
export function matchKey(column: TableColumn, value: unknown): string {
  let cell: unknown = value;
  try {
    cell = coerceCell(column, value);
  } catch {
    /* compared as written; the row is refused for its own reason elsewhere */
  }
  let text = cellText((cell ?? null) as never).trim().toLowerCase().replace(/\s+/g, ' ');
  if (column.type === 'url' || DOMAINISH.test(text)) {
    text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  }
  return text;
}

interface UpsertPlan {
  key: TableColumn;
  add: Array<Record<string, unknown>>;
  update: Array<{ rowId: string; label: string; cells: Record<string, unknown>; before: TableRow }>;
  /** Rows left alone, by their key as written, with why. */
  skip: Array<{ label: string; why: 'already there' | 'repeated in this call' }>;
}

/**
 * What upsert_rows would do, checked in full before anything is written or
 * anybody is asked: every row valid, every row carrying its key.
 */
function planUpsert(t: DataTable, existing: readonly TableRow[], args: Record<string, unknown>): UpsertPlan {
  const keyName = str(args.key).trim();
  if (!keyName) throw new TableError(`Say which column identifies a record, as key. ${t.name}'s columns: ${describeColumns(t.columns)}.`);
  const key = findColumn(t.columns, keyName);
  if (!key) throw new TableError(`"${t.name}" has no column called "${keyName}". Its columns: ${describeColumns(t.columns)}.`);
  const rows = Array.isArray(args.rows) ? args.rows.map(obj) : [];
  if (rows.length === 0) throw new TableError('rows was empty.');
  if (rows.length > TABLE_LIMITS.rowsPerCall) throw new TableError(`At most ${TABLE_LIMITS.rowsPerCall} rows at a time.`);
  const onMatch = args.on_match === 'update' ? 'update' : 'skip';

  const index = new Map<string, TableRow>();
  for (const r of existing) {
    const k = matchKey(key, r.cells[key.id] ?? null);
    if (k && !index.has(k)) index.set(k, r);
  }

  const plan: UpsertPlan = { key, add: [], update: [], skip: [] };
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    try {
      coerceCells(t.columns, row);
    } catch (err) {
      throw new TableError(`Row ${i + 1}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const given = Object.entries(row).find(([name]) => findColumn(t.columns, name)?.id === key.id);
    const label = given ? cellText((given[1] ?? null) as never).trim() : '';
    const k = given ? matchKey(key, given[1]) : '';
    if (!k) {
      throw new TableError(
        `Row ${i + 1} has no ${key.name}, so it cannot be matched against what is already there. Give every row a ` +
          `${key.name}, or use add_rows for rows that have none.`,
      );
    }
    if (seen.has(k)) {
      plan.skip.push({ label, why: 'repeated in this call' });
      return;
    }
    seen.add(k);
    const match = index.get(k);
    if (!match) {
      plan.add.push(row);
      return;
    }
    if (onMatch === 'skip') {
      plan.skip.push({ label, why: 'already there' });
      return;
    }
    /* The key stays as the person wrote it; only the other cells change, and
       only the ones that would actually be different. */
    const changes: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(row)) {
      const col = findColumn(t.columns, name)!;
      if (col.id === key.id) continue;
      if (cellText(coerceCell(col, value)) !== cellText(match.cells[col.id] ?? null)) changes[name] = value;
    }
    if (Object.keys(changes).length === 0) plan.skip.push({ label, why: 'already there' });
    else plan.update.push({ rowId: match.id, label, cells: changes, before: match });
  });
  return plan;
}

export function buildTableTools(ctx: Ctx): LocalToolSpec[] {
  const { store, bus, bot } = ctx;

  /**
   * The table this bot may use in this way, or a refusal it can read -- and pass
   * on. Every refusal says what the person does about it, in the words on their
   * screen, so the bot's reply is "share it with me here" rather than "I can't".
   *
   * A table that exists but is not shared reads EXACTLY like one that does not
   * exist (the header comment's rule): the sentence offers both ways forward,
   * sharing one by that name or making it, without saying which is true.
   */
  function reach(name: unknown, need: TableAccessMode): DataTable {
    const key = str(name).trim();
    if (!key) throw new TableError('Say which table, by name. list_tables shows the ones you can use.');
    const table = store.tables.find(key);
    const access = table ? store.tables.accessOf(bot.id).find((a) => a.tableId === table.id) : undefined;
    if (!table || !access) {
      throw new TableError(
        `No table called "${key}" is shared with you. If the person has one by that name, they can share it with you ` +
          `in Tables → ${key} → Agents, or in ${bot.name}'s profile → Tables. If they want a new one, offer to make it ` +
          'with create_table. list_tables shows the ones you can use now.',
      );
    }
    if (need === 'write' && access.mode !== 'write') {
      throw new TableError(
        `You can read "${table.name}" but not change it. The person can let you change it in Tables → ${table.name} → ` +
          `Agents (set ${bot.name} to "Can read and change"), or in ${bot.name}'s profile → Tables. Tell them that, with the ` +
          'rows you would have written, so nothing is lost.',
      );
    }
    return table;
  }

  const changed = (tableId: string | null): void => bus.emit('table.changed', { tableId });

  const tableArg = {
    type: 'string',
    description: 'The table, by name.',
  };
  const valuesNote =
    'Keys are column names. Dates are YYYY-MM-DD, checkboxes true or false, choices one of the column\'s choices. ' +
    'An empty string clears a cell.';

  const columnsArg = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string', enum: [...COLUMN_TYPES] },
        options: { type: 'array', items: { type: 'string' }, description: 'The choices, for select.' },
      },
      required: ['name', 'type'],
    },
  };
  const columnsOf = (v: unknown): Array<{ name: string; type: TableColumn['type']; options?: string[] }> =>
    (Array.isArray(v) ? v.map(obj) : []).map((c) => ({
      name: str(c.name).trim(),
      type: str(c.type) as TableColumn['type'],
      ...(Array.isArray(c.options) ? { options: c.options.map(String) } : {}),
    }));
  const columnLine = (c: { name: string; type: string; options?: readonly string[] }): string =>
    `- ${c.name} (${c.type}${c.type === 'select' && c.options?.length ? `: ${c.options.join(' | ')}` : ''})`;

  return [
    /* ---------------------------------------------------------------- */
    {
      name: 'list_tables',
      description:
        "List the workspace tables you may use: small structured lists a person keeps here -- leads, tickets, a client's " +
        'deliverables -- that stay put between conversations. Shows each one\'s columns, row count and whether you may change it.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => {
        const access = new Map(store.tables.accessOf(bot.id).map((a) => [a.tableId, a.mode] as const));
        const tables = store.tables
          .list()
          .filter((t) => access.has(t.id))
          .map((t) => ({
            name: t.name,
            ...(t.description ? { description: t.description } : {}),
            columns: describeColumns(t.columns),
            rows: t.rowCount,
            youCan: access.get(t.id) === 'write' ? 'read and change' : 'read',
          }));
        if (tables.length === 0) {
          return {
            tables: [],
            note:
              'No tables are shared with you yet. The person can share one in Tables → (the table) → Agents, or in ' +
              `${bot.name}'s profile → Tables. If they want a new list, offer to make it with create_table.`,
          };
        }
        return { tables };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'describe_table',
      description:
        "One table's columns, their types and choices, how many rows it has, its first few rows, what you may do with " +
        'it and which agents it is shared with.',
      readOnly: true,
      parameters: { type: 'object', properties: { table: tableArg }, required: ['table'] },
      handler: async (args) => {
        const t = reach(obj(args).table, 'read');
        const rows = store.tables.rows(t.id);
        const shared = store.tables.accessFor(t.id);
        const mine = shared.find((a) => a.botId === bot.id);
        return {
          name: t.name,
          description: t.description,
          youCan: mine?.mode === 'write' ? 'read and change' : 'read',
          sharedWith: shared.map((a) => ({
            bot: store.bots.get(a.botId)?.name ?? 'a removed agent',
            can: a.mode === 'write' ? 'read and change' : 'read',
          })),
          columns: t.columns.map((c) => ({
            name: c.name,
            type: c.type,
            ...(c.type === 'select' ? { choices: c.options } : {}),
          })),
          rows: rows.length,
          firstRows: rows.slice(0, 5).map((r) => rowByName(t.columns, r)),
        };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'query_table',
      description:
        'Read rows from a table, optionally filtered, searched and sorted. Each row comes back with its `_id`, which ' +
        `update_rows and delete_rows take. At most ${TABLE_LIMITS.queryLimit} rows per call: when more match, the result ` +
        'has next_offset -- call again with offset set to it until there is none, and you have read every row.',
      readOnly: true,
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          filters: {
            type: 'array',
            description: 'All must match.',
            items: {
              type: 'object',
              properties: {
                column: { type: 'string' },
                op: { type: 'string', enum: [...FILTER_OPS] },
                value: { description: 'Not needed for empty and not_empty.' },
              },
              required: ['column', 'op'],
            },
          },
          search: { type: 'string', description: 'Words that must appear somewhere in the row.' },
          sort: {
            type: 'object',
            properties: { column: { type: 'string' }, direction: { type: 'string', enum: ['asc', 'desc'] } },
            required: ['column'],
          },
          limit: { type: 'number', description: `Default 50, at most ${TABLE_LIMITS.queryLimit}.` },
          offset: { type: 'number' },
        },
        required: ['table'],
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'read');
        const sort = obj(a.sort);
        const limit = Math.max(1, Math.min(TABLE_LIMITS.queryLimit, Math.floor(Number(a.limit) || 50)));
        const offset = Math.max(0, Math.floor(Number(a.offset) || 0));
        const result = queryRows(t.columns, store.tables.rows(t.id), {
          filters: Array.isArray(a.filters) ? (a.filters as RowFilter[]) : [],
          search: str(a.search),
          sort: str(sort.column) ? { column: str(sort.column), direction: sort.direction === 'desc' ? 'desc' : 'asc' } : null,
          limit,
          offset,
        });
        /* Said as a number to pass back, not left to arithmetic: a model that
           has to work out "matching minus returned plus offset" stops early. */
        const next = offset + result.rows.length;
        return {
          table: t.name,
          matching: result.total,
          returned: result.rows.length,
          ...(next < result.total ? { next_offset: next } : {}),
          rows: result.rows.map((r) => rowByName(t.columns, r)),
        };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'add_rows',
      description:
        `Add rows to a table you may change. ${valuesNote} At most ${TABLE_LIMITS.rowsPerCall} rows per call. ` +
        'If any of them may already be there (the same company, person or website), use upsert_rows instead.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          rows: { type: 'array', items: { type: 'object' }, description: 'One object per row.' },
        },
        required: ['table', 'rows'],
      },
      targetFor: (args) => `add_rows:${str(obj(args).table).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        const n = Array.isArray(a.rows) ? a.rows.length : 0;
        return `Add ${n} row${n === 1 ? '' : 's'} to ${str(a.table) || 'a table'}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const rows = Array.isArray(a.rows) ? (a.rows as Array<Record<string, unknown>>) : [];
        if (rows.length === 0) throw new TableError('rows was empty.');
        rows.forEach((r) => coerceCells(t.columns, r)); // refuse before anyone is asked
        return `${t.name}\n\n${redact(preview(rows))}`;
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const rows = Array.isArray(a.rows) ? a.rows.map((r) => scrub(obj(r))) : [];
        const added = store.tables.addRows(t.id, rows);
        changed(t.id);
        return { ok: true, table: t.name, added: added.length, ids: added.map((r) => r.id) };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'upsert_rows',
      description:
        'Add rows to a table you may change WITHOUT duplicates: each row is matched on a key column -- the one that ' +
        'identifies a record, like Company, Website or Email -- against the rows already there. New ones are added; ' +
        'ones already there are left alone, or with on_match "update" get the cells you give. Matching ignores case, ' +
        `spacing, and how a web address is written (https://www.acme.com/ is acme.com). ${valuesNote} ` +
        `At most ${TABLE_LIMITS.rowsPerCall} rows per call. Prefer this to add_rows whenever a record may already be there.`,
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          key: { type: 'string', description: 'The column that identifies a record, e.g. "Website".' },
          rows: { type: 'array', items: { type: 'object' }, description: 'One object per row. Every row needs the key column.' },
          on_match: {
            type: 'string',
            enum: ['skip', 'update'],
            description: 'What to do with a row already there: leave it (skip, the default) or set the cells given (update).',
          },
        },
        required: ['table', 'key', 'rows'],
      },
      targetFor: (args) => `upsert_rows:${str(obj(args).table).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        const n = Array.isArray(a.rows) ? a.rows.length : 0;
        return `Add ${n} row${n === 1 ? '' : 's'} to ${str(a.table) || 'a table'}, skipping any already there by ${str(a.key) || 'key'}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const plan = planUpsert(t, store.tables.rows(t.id), a);
        if (plan.add.length === 0 && plan.update.length === 0) {
          throw new TableError(
            `Nothing to add: every row is already in "${t.name}", matched on ${plan.key.name}` +
              ` (${plan.skip.map((x) => x.label).slice(0, 20).join(', ')}).`,
          );
        }
        const parts = [`${t.name} · matched on ${plan.key.name}`];
        if (plan.add.length) parts.push(`Adding ${plan.add.length}:\n${preview(plan.add)}`);
        if (plan.update.length) {
          parts.push(
            `Updating ${plan.update.length}:\n` +
              plan.update
                .slice(0, 10)
                .map((u) => {
                  const lines = Object.entries(u.cells).map(([name, v]) => {
                    const c = findColumn(t.columns, name)!;
                    return `  ${c.name}: ${cellText(u.before.cells[c.id] ?? null) || '(empty)'} → ${cellText(coerceCell(c, v)) || '(empty)'}`;
                  });
                  return `${u.label}\n${lines.join('\n')}`;
                })
                .join('\n') +
              (plan.update.length > 10 ? `\n… and ${plan.update.length - 10} more` : ''),
          );
        }
        if (plan.skip.length) {
          parts.push(`Left as they are (${plan.skip.length}): ${plan.skip.map((x) => `${x.label} (${x.why})`).slice(0, 20).join(', ')}`);
        }
        return redact(parts.join('\n\n'));
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        /* Planned again, not carried over from the card: a person may have
           added the same company while the card was waiting. */
        const done = store.tx(() => {
          const plan = planUpsert(t, store.tables.rows(t.id), a);
          const added = plan.add.length ? store.tables.addRows(t.id, plan.add.map(scrub)) : [];
          const updated = plan.update.length
            ? store.tables.updateRows(t.id, plan.update.map((u) => ({ rowId: u.rowId, cells: scrub(u.cells) })))
            : [];
          return { plan, added, updated };
        });
        if (done.added.length || done.updated.length) changed(t.id);
        return {
          ok: true,
          table: t.name,
          matchedOn: done.plan.key.name,
          added: done.added.length,
          updated: done.updated.length,
          leftAsTheyAre: done.plan.skip.map((x) => `${x.label} (${x.why})`),
          ids: done.added.map((r) => r.id),
        };
      },
    },
    /* ---------------------------------------------------------------- */
    {
      name: 'update_rows',
      description:
        `Change cells in rows of a table you may change, by each row's _id (from query_table). ${valuesNote} ` +
        'Only the cells you name change.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          updates: {
            type: 'array',
            items: {
              type: 'object',
              properties: { _id: { type: 'string' }, set: { type: 'object' } },
              required: ['_id', 'set'],
            },
          },
        },
        required: ['table', 'updates'],
      },
      targetFor: (args) => `update_rows:${str(obj(args).table).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        const n = Array.isArray(a.updates) ? a.updates.length : 0;
        return `Change ${n} row${n === 1 ? '' : 's'} in ${str(a.table) || 'a table'}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const updates = Array.isArray(a.updates) ? a.updates.map(obj) : [];
        if (updates.length === 0) throw new TableError('updates was empty.');
        const lines = updates.map((u) => {
          const id = str(u._id);
          const before = store.tables.row(t.id, id);
          if (!before) throw new TableError(`There is no row ${id} in "${t.name}".`);
          const patch = coerceCells(t.columns, obj(u.set));
          const changes = Object.entries(patch).map(([colId, v]) => {
            const c = t.columns.find((x) => x.id === colId)!;
            return `${c.name}: ${cellText(before.cells[colId] ?? null) || '(empty)'} → ${cellText(v) || '(empty)'}`;
          });
          return `${id}\n  ${changes.join('\n  ')}`;
        });
        return `${t.name}\n\n${redact(lines.join('\n'))}`;
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const updates = (Array.isArray(a.updates) ? a.updates.map(obj) : []).map((u) => ({
          rowId: str(u._id),
          cells: scrub(obj(u.set)),
        }));
        const rows = store.tables.updateRows(t.id, updates);
        changed(t.id);
        return { ok: true, table: t.name, updated: rows.length };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'delete_rows',
      description: "Delete rows from a table you may change, by each row's _id (from query_table).",
      readOnly: false,
      irreversible: true,
      parameters: {
        type: 'object',
        properties: { table: tableArg, ids: { type: 'array', items: { type: 'string' } } },
        required: ['table', 'ids'],
      },
      /* The ids are in the target: "allow for this session" on one deletion
         must not become permission to delete anything else in the table. */
      targetFor: (args) => {
        const a = obj(args);
        const ids = Array.isArray(a.ids) ? a.ids.map(String).sort().join(',') : '';
        return `delete_rows:${str(a.table).trim().toLowerCase()}:${ids}`;
      },
      intentionFor: (args) => {
        const a = obj(args);
        const n = Array.isArray(a.ids) ? a.ids.length : 0;
        return `Delete ${n} row${n === 1 ? '' : 's'} from ${str(a.table) || 'a table'}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const ids = Array.isArray(a.ids) ? a.ids.map(String) : [];
        if (ids.length === 0) throw new TableError('ids was empty.');
        const rows = ids.map((id) => {
          const r = store.tables.row(t.id, id);
          if (!r) throw new TableError(`There is no row ${id} in "${t.name}".`);
          const named = rowByName(t.columns, r);
          delete named._id;
          return named;
        });
        return `${t.name}\n\n${redact(preview(rows))}`;
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const removed = store.tables.removeRows(t.id, Array.isArray(a.ids) ? a.ids.map(String) : []);
        changed(t.id);
        return { ok: true, table: t.name, deleted: removed };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'create_table',
      description:
        'Make a new table to keep records in between conversations, and get change access to it. Only when the ' +
        `person asks for somewhere to keep a list. Column types: ${COLUMN_TYPES.map((t) => `${t} (${COLUMN_TYPE_LABEL[t].toLowerCase()})`).join(', ')}.`,
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short, like "Leads".' },
          description: { type: 'string', description: 'One line on what it is for.' },
          columns: columnsArg,
        },
        required: ['name', 'columns'],
      },
      targetFor: (args) => `create_table:${str(obj(args).name).trim().toLowerCase()}`,
      intentionFor: (args) => `Make a table called ${str(obj(args).name) || '(no name)'}`,
      detailFor: (args) => {
        const a = obj(args);
        const name = str(a.name).trim();
        if (!name) throw new TableError('A table needs a name.');
        /* Names are unique, so this one cannot keep the "not shared reads as
           not there" rule: it can only refuse, and it says how to get access. */
        const same = store.tables.find(name);
        if (same) {
          const shared = store.tables.accessOf(bot.id).some((a) => a.tableId === same.id);
          throw new TableError(
            shared
              ? `There is already a table called "${same.name}", and it is shared with you: use it, or choose another name.`
              : `There is already a table called "${same.name}" in this workspace, not shared with you. If it is the one ` +
                  `the person means, they can share it with you in Tables → ${same.name} → Agents; otherwise choose another name.`,
          );
        }
        const cols = Array.isArray(a.columns) ? a.columns.map(obj) : [];
        return redact(
          `${name}${str(a.description) ? ` — ${str(a.description)}` : ''}\n\n` +
            cols.map((c) => `- ${str(c.name)} (${str(c.type)}${Array.isArray(c.options) ? `: ${c.options.join(' | ')}` : ''})`).join('\n'),
        );
      },
      handler: async (args) => {
        const a = obj(args);
        const cols = (Array.isArray(a.columns) ? a.columns.map(obj) : []).map((c) => ({
          name: str(c.name),
          type: str(c.type) as TableColumn['type'],
          ...(Array.isArray(c.options) ? { options: c.options.map(String) } : {}),
        }));
        const t = store.tx(() => {
          const made = store.tables.create({
            name: redact(str(a.name)),
            description: redact(str(a.description)),
            columns: cols,
            createdBy: bot.name,
          });
          // The bot that made it can use it; nobody else can until a person says so.
          store.tables.setAccess(made.id, bot.id, 'write');
          return made;
        });
        changed(t.id);
        return { ok: true, table: t.name, columns: describeColumns(t.columns) };
      },
    },
    /* ---------------------------------------------------------------- */
    {
      name: 'add_columns',
      description:
        `Add columns to a table you may change. Column types: ${COLUMN_TYPES.map((t) => `${t} (${COLUMN_TYPE_LABEL[t].toLowerCase()})`).join(', ')}. ` +
        'Existing rows get an empty cell in each new column.',
      readOnly: false,
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          columns: columnsArg,
        },
        required: ['table', 'columns'],
      },
      targetFor: (args) => `add_columns:${str(obj(args).table).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        const n = Array.isArray(a.columns) ? a.columns.length : 0;
        return `Add ${n} column${n === 1 ? '' : 's'} to ${str(a.table) || 'a table'}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const cols = columnsOf(a.columns);
        if (cols.length === 0) throw new TableError('columns was empty.');
        for (const c of cols) {
          if (findColumn(t.columns, c.name)) throw new TableError(`"${t.name}" already has a column called "${c.name}".`);
        }
        return redact(`${t.name}\n\nNow: ${describeColumns(t.columns)}\n\nAdding:\n${cols.map(columnLine).join('\n')}`);
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const after = store.tx(() => {
          let current = t;
          for (const c of columnsOf(a.columns)) current = store.tables.addColumn(t.id, { ...c, name: redact(c.name) });
          return current;
        });
        changed(t.id);
        return { ok: true, table: after.name, columns: describeColumns(after.columns) };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'update_column',
      description:
        "Rename a column, or change a choice column's choices, in a table you may change. A choice still used by a row " +
        'cannot be taken away; change those rows first. Always asks the person.',
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          column: { type: 'string', description: 'The column, by its current name.' },
          new_name: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, description: 'The full new list of choices, for a choice column.' },
        },
        required: ['table', 'column'],
      },
      targetFor: (args) => {
        const a = obj(args);
        return `update_column:${str(a.table).trim().toLowerCase()}:${str(a.column).trim().toLowerCase()}`;
      },
      intentionFor: (args) => {
        const a = obj(args);
        return str(a.new_name)
          ? `Rename the column ${str(a.column)} to ${str(a.new_name)} in ${str(a.table)}`
          : `Change the choices of ${str(a.column)} in ${str(a.table)}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const col = findColumn(t.columns, str(a.column));
        if (!col) throw new TableError(`"${t.name}" has no column called "${str(a.column)}". Its columns: ${describeColumns(t.columns)}.`);
        const newName = str(a.new_name).trim();
        const options = Array.isArray(a.options) ? a.options.map(String) : undefined;
        if (!newName && !options) throw new TableError('Say a new_name, or the options for a choice column.');
        if (options && col.type !== 'select') throw new TableError(`"${col.name}" is not a choice column.`);
        const lines = [t.name, ''];
        if (newName) lines.push(`Column: ${col.name} → ${newName}`);
        if (options) lines.push(`Choices: ${col.options.join(' | ') || '(none)'} → ${options.join(' | ')}`);
        lines.push('', 'Routines, triggers or instructions that name the old column will need the new name.');
        return redact(lines.join('\n'));
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const col = findColumn(t.columns, str(a.column));
        if (!col) throw new TableError(`"${t.name}" has no column called "${str(a.column)}".`);
        const newName = str(a.new_name).trim();
        const after = store.tables.updateColumn(t.id, col.id, {
          ...(newName ? { name: redact(newName) } : {}),
          ...(Array.isArray(a.options) ? { options: a.options.map((o) => redact(String(o))) } : {}),
        });
        changed(t.id);
        return { ok: true, table: after.name, columns: describeColumns(after.columns) };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'remove_column',
      description:
        "Remove a column from a table you may change. Its values stop showing in every row. Always asks the person; " +
        'only when they asked for it.',
      readOnly: false,
      irreversible: true,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: { table: tableArg, column: { type: 'string', description: 'The column, by name.' } },
        required: ['table', 'column'],
      },
      targetFor: (args) => {
        const a = obj(args);
        return `remove_column:${str(a.table).trim().toLowerCase()}:${str(a.column).trim().toLowerCase()}`;
      },
      intentionFor: (args) => `Remove the column ${str(obj(args).column)} from ${str(obj(args).table)}`,
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const col = findColumn(t.columns, str(a.column));
        if (!col) throw new TableError(`"${t.name}" has no column called "${str(a.column)}".`);
        const filled = store.tables.rows(t.id).filter((r) => cellText(r.cells[col.id] ?? null) !== '').length;
        return redact(
          `${t.name}\n\nRemove: ${columnLine(col)}\n` +
            `${filled} of ${t.rowCount} row${t.rowCount === 1 ? '' : 's'} have a value in it, which will no longer be shown.`,
        );
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const col = findColumn(t.columns, str(a.column));
        if (!col) throw new TableError(`"${t.name}" has no column called "${str(a.column)}".`);
        const after = store.tables.removeColumn(t.id, col.id);
        changed(t.id);
        return { ok: true, table: after.name, columns: describeColumns(after.columns) };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'update_table',
      description: "Rename a table you may change, or change its one-line description. Always asks the person.",
      readOnly: false,
      kind: 'setup',
      parameters: {
        type: 'object',
        properties: {
          table: tableArg,
          new_name: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['table'],
      },
      targetFor: (args) => `update_table:${str(obj(args).table).trim().toLowerCase()}`,
      intentionFor: (args) => {
        const a = obj(args);
        return str(a.new_name) ? `Rename the table ${str(a.table)} to ${str(a.new_name)}` : `Change the description of ${str(a.table)}`;
      },
      detailFor: (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const newName = str(a.new_name).trim();
        if (!newName && a.description === undefined) throw new TableError('Say a new_name or a description.');
        if (newName && newName.toLowerCase() !== t.name.toLowerCase() && store.tables.find(newName)) {
          throw new TableError(`There is already a table called "${newName}".`);
        }
        const lines = [t.name, ''];
        if (newName) lines.push(`Name: ${t.name} → ${newName}`);
        if (a.description !== undefined) lines.push(`Description: ${t.description || '(none)'} → ${str(a.description) || '(none)'}`);
        if (newName) lines.push('', 'Routines, triggers or instructions that name the table will need the new name.');
        return redact(lines.join('\n'));
      },
      handler: async (args) => {
        const a = obj(args);
        const t = reach(a.table, 'write');
        const newName = str(a.new_name).trim();
        const after = store.tables.update(t.id, {
          ...(newName ? { name: redact(newName) } : {}),
          ...(a.description !== undefined ? { description: redact(str(a.description)) } : {}),
        });
        changed(t.id);
        return { ok: true, table: after.name, description: after.description };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'delete_table',
      description:
        'Delete a whole table you may change, with every row in it. It cannot be undone. Always asks the person; ' +
        'only when they asked for it.',
      readOnly: false,
      irreversible: true,
      kind: 'setup',
      parameters: { type: 'object', properties: { table: tableArg }, required: ['table'] },
      targetFor: (args) => `delete_table:${str(obj(args).table).trim().toLowerCase()}`,
      intentionFor: (args) => `Delete the table ${str(obj(args).table)} and all its rows`,
      detailFor: (args) => {
        const t = reach(obj(args).table, 'write');
        return redact(
          `${t.name}${t.description ? ` — ${t.description}` : ''}\n\n` +
            `${t.rowCount} row${t.rowCount === 1 ? '' : 's'} · ${describeColumns(t.columns)}\n\nThis cannot be undone. Export it from Tables first if you want a copy.`,
        );
      },
      handler: async (args) => {
        const t = reach(obj(args).table, 'write');
        store.tables.remove(t.id);
        changed(null);
        return { ok: true, deleted: t.name };
      },
    },
  ];
}
