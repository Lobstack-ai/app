/**
 * The bot's side of Tables: seven tools to read and keep small structured
 * records between runs -- leads, tickets, a client's deliverables.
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
 * The four that change something are not, so they go through the bot's own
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
  TABLE_LIMITS,
  TableError,
  cellText,
  coerceCells,
  queryRows,
  rowByName,
  type DataTable,
  type LocalToolSpec,
  type RowFilter,
  type TableAccessMode,
  type TableColumn,
} from '@harness/core';
import type { LocalToolContext } from './localTools.js';
import { redact } from './vault.js';

type Ctx = Pick<LocalToolContext, 'store' | 'bus' | 'bot'>;

/** The tool names, for the prompt, the tests and anything that lists them. */
export const TABLE_READ_TOOLS = ['list_tables', 'describe_table', 'query_table'] as const;
export const TABLE_WRITE_TOOLS = ['add_rows', 'update_rows', 'delete_rows', 'create_table'] as const;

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

export function buildTableTools(ctx: Ctx): LocalToolSpec[] {
  const { store, bus, bot } = ctx;

  /** The table this bot may use in this way, or a refusal it can read. */
  function reach(name: unknown, need: TableAccessMode): DataTable {
    const key = str(name).trim();
    if (!key) throw new TableError('Say which table, by name.');
    const table = store.tables.find(key);
    const access = table ? store.tables.accessOf(bot.id).find((a) => a.tableId === table.id) : undefined;
    if (!table || !access) {
      throw new TableError(`There is no table called "${key}" shared with you. list_tables shows the ones you can use.`);
    }
    if (need === 'write' && access.mode !== 'write') {
      throw new TableError(`You can read "${table.name}" but not change it. Ask the person to give you change access in Tables.`);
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
            note: 'No tables are shared with you. A person can share one in Tables, or you can make one with create_table.',
          };
        }
        return { tables };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'describe_table',
      description: "One table's columns, their types and choices, how many rows it has, and its first few rows.",
      readOnly: true,
      parameters: { type: 'object', properties: { table: tableArg }, required: ['table'] },
      handler: async (args) => {
        const t = reach(obj(args).table, 'read');
        const rows = store.tables.rows(t.id);
        return {
          name: t.name,
          description: t.description,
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
        `update_rows and delete_rows take. At most ${TABLE_LIMITS.queryLimit} rows per call; use offset for more.`,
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
        const result = queryRows(t.columns, store.tables.rows(t.id), {
          filters: Array.isArray(a.filters) ? (a.filters as RowFilter[]) : [],
          search: str(a.search),
          sort: str(sort.column) ? { column: str(sort.column), direction: sort.direction === 'desc' ? 'desc' : 'asc' } : null,
          limit,
          offset: Math.max(0, Math.floor(Number(a.offset) || 0)),
        });
        return {
          table: t.name,
          matching: result.total,
          returned: result.rows.length,
          rows: result.rows.map((r) => rowByName(t.columns, r)),
        };
      },
    },

    /* ---------------------------------------------------------------- */
    {
      name: 'add_rows',
      description: `Add rows to a table you may change. ${valuesNote} At most ${TABLE_LIMITS.rowsPerCall} rows per call.`,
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
          columns: {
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
          },
        },
        required: ['name', 'columns'],
      },
      targetFor: (args) => `create_table:${str(obj(args).name).trim().toLowerCase()}`,
      intentionFor: (args) => `Make a table called ${str(obj(args).name) || '(no name)'}`,
      detailFor: (args) => {
        const a = obj(args);
        const name = str(a.name).trim();
        if (!name) throw new TableError('A table needs a name.');
        if (store.tables.find(name)) throw new TableError(`There is already a table called "${name}".`);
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
  ];
}
