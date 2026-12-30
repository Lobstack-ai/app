/**
 * The protocol for run timelines, the run ledger and tables.
 *
 * Kept out of rpc.ts so it can be read -- and merged -- on its own; rpc.ts
 * spreads these into its handler map with one line. The handlers are thin:
 * the rules live in the store (`TableRepo`, which checks every write) and in
 * core (`buildRunTimeline`, `summarizeLedger`), so the bot tools in
 * tableTools.ts and a person in the Tables view meet exactly the same ones.
 */

import {
  ErrorCodes,
  ProtocolError,
  TableError,
  buildRunTimeline,
  teamPartsOf,
  csvToRows,
  summarizeLedger,
  tableToCsv,
  type MethodName,
  type MethodParams,
  type MethodResults,
} from '@harness/core';
import { monthStartIso } from '@harness/store';
import type { RpcDeps } from './rpc.js';

type Handler<M extends MethodName> = (
  params: MethodParams[M],
  deps: RpcDeps,
) => Promise<MethodResults[M]> | MethodResults[M];

type Methods =
  | 'run.timeline'
  | 'runs.ledger'
  | 'table.list'
  | 'table.get'
  | 'table.create'
  | 'table.update'
  | 'table.remove'
  | 'table.addColumn'
  | 'table.updateColumn'
  | 'table.removeColumn'
  | 'table.addRows'
  | 'table.updateRow'
  | 'table.removeRows'
  | 'table.importCsv'
  | 'table.exportCsv'
  | 'table.setAccess';

/** The most runs one ledger response lists. Totals always count every run. */
const LEDGER_LIST_MAX = 2000;

/**
 * A table refusal is the person's to read, so it crosses the wire as a
 * BAD_REQUEST with its own words. Anything else is a real fault and is not
 * dressed up as one.
 */
function plain<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  return (...a: A): R => {
    try {
      return fn(...a);
    } catch (err) {
      if (err instanceof TableError) throw new ProtocolError(ErrorCodes.BAD_REQUEST, err.message);
      throw err;
    }
  };
}

function changed(deps: RpcDeps, tableId: string | null): void {
  deps.bus.emit('table.changed', { tableId });
}

export const tableHandlers: { [M in Methods]: Handler<M> } = {
  /* ---------------- runs ---------------- */

  'run.timeline': (p, deps) => {
    const run = deps.store.runs.get(p.runId);
    if (!run) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That run no longer exists.');
    const approvals = deps.store.approvals.listByRun(run.id);
    return {
      ...buildRunTimeline({
        run,
        steps: deps.store.steps.listByRun(run.id),
        toolCalls: deps.store.toolCalls.listByRun(run.id),
        approvals,
        botName: (id) => deps.store.bots.get(id)?.name ?? 'A deleted agent',
      }),
      /* What the receipt page names it, and who said yes to what (the approved receipt design). */
      threadTitle: deps.store.threads.get(run.threadId)?.title ?? null,
      approvals,
      /* A team's answer: who did each part, so its receipt says who did which step. */
      parts: teamPartsOf(run, deps.store.runs.listByThread(run.threadId), deps.store.messages.listByThread(run.threadId), (id) => deps.store.bots.get(id)?.name ?? 'A deleted agent'),
    };
  },

  'runs.ledger': (p, deps) => {
    // No period asked for is this month: the same window Spend shows.
    const filter = { ...p, from: p.from ?? monthStartIso() };
    const all = deps.store.runs.ledger(filter);
    const limit = Math.max(1, Math.min(LEDGER_LIST_MAX, Math.floor(p.limit ?? 500)));
    // A page of the list, for an export that walks past one page (#84). The
    // totals are over every run whichever page is asked for.
    const offset = Math.max(0, Math.floor(p.offset ?? 0));
    const s = summarizeLedger(all, { clients: deps.store.runs.clients() });
    return { ...s, runs: s.runs.slice(offset, offset + limit), truncated: all.length > offset + limit };
  },

  /* ---------------- tables ---------------- */

  'table.list': (_p, deps) =>
    deps.store.tables.list().map((t) => ({ ...t, access: deps.store.tables.accessFor(t.id) })),

  'table.get': plain((p, deps) => ({
    table: deps.store.tables.require(p.tableId),
    rows: deps.store.tables.rows(p.tableId),
    access: deps.store.tables.accessFor(p.tableId),
  })),

  'table.create': plain((p, deps) => {
    const table = deps.store.tables.create({
      name: p.name,
      ...(p.description !== undefined ? { description: p.description } : {}),
      ...(p.columns ? { columns: p.columns } : {}),
      createdBy: 'person',
    });
    changed(deps, table.id);
    return table;
  }),

  'table.update': plain((p, deps) => {
    const table = deps.store.tables.update(p.tableId, {
      ...(p.name !== undefined ? { name: p.name } : {}),
      ...(p.description !== undefined ? { description: p.description } : {}),
    });
    changed(deps, table.id);
    return table;
  }),

  'table.remove': (p, deps) => {
    deps.store.tables.remove(p.tableId);
    changed(deps, null);
    return { ok: true };
  },

  'table.addColumn': plain((p, deps) => {
    const table = deps.store.tables.addColumn(p.tableId, {
      name: p.name,
      type: p.type,
      ...(p.options ? { options: p.options } : {}),
    });
    changed(deps, table.id);
    return table;
  }),

  'table.updateColumn': plain((p, deps) => {
    const table = deps.store.tables.updateColumn(p.tableId, p.columnId, {
      ...(p.name !== undefined ? { name: p.name } : {}),
      ...(p.options !== undefined ? { options: p.options } : {}),
    });
    changed(deps, table.id);
    return table;
  }),

  'table.removeColumn': plain((p, deps) => {
    const table = deps.store.tables.removeColumn(p.tableId, p.columnId);
    changed(deps, table.id);
    return table;
  }),

  'table.addRows': plain((p, deps) => {
    const rows = deps.store.tables.addRows(p.tableId, p.rows);
    changed(deps, p.tableId);
    return { added: rows.length, table: deps.store.tables.require(p.tableId) };
  }),

  'table.updateRow': plain((p, deps) => {
    const [row] = deps.store.tables.updateRows(p.tableId, [{ rowId: p.rowId, cells: p.cells }]);
    changed(deps, p.tableId);
    return row!;
  }),

  'table.removeRows': plain((p, deps) => {
    const removed = deps.store.tables.removeRows(p.tableId, p.rowIds);
    changed(deps, p.tableId);
    return { removed };
  }),

  /*
   * One transaction: new columns and every row land together or not at all,
   * so a file that fails on line 400 leaves the table exactly as it was.
   * Rows go in batches of the per-call cap, which is a limit on a bot's
   * single call, not on a person importing a file.
   */
  'table.importCsv': plain((p, deps) =>
    deps.store.tx(() => {
      let table = deps.store.tables.require(p.tableId);
      const first = csvToRows(table.columns, p.csv);
      const addedColumns: string[] = [];
      if (first.unknownHeaders.length > 0) {
        if (!p.addColumns) {
          throw new TableError(
            `This table has no column called ${first.unknownHeaders.map((h) => `"${h}"`).join(', ')}. ` +
              'Add them, or import with "add missing columns" ticked.',
          );
        }
        for (const name of first.unknownHeaders) {
          table = deps.store.tables.addColumn(table.id, { name, type: 'text' });
          addedColumns.push(name);
        }
      }
      const { rows } = addedColumns.length > 0 ? csvToRows(table.columns, p.csv) : first;
      for (let i = 0; i < rows.length; i += 200) deps.store.tables.addRows(table.id, rows.slice(i, i + 200));
      changed(deps, table.id);
      return { added: rows.length, addedColumns };
    }),
  ),

  'table.exportCsv': plain((p, deps) => {
    const table = deps.store.tables.require(p.tableId);
    const name = `${table.name.replace(/[^\w .-]+/g, '').trim() || 'table'}.csv`;
    return { name, csv: tableToCsv(table.columns, deps.store.tables.rows(table.id)) };
  }),

  'table.setAccess': plain((p, deps) => {
    const bot = deps.store.bots.get(p.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent no longer exists.');
    const access = deps.store.tables.setAccess(p.tableId, p.botId, p.mode);
    changed(deps, p.tableId);
    return access;
  }),
};
