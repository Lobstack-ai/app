import type { Database } from 'better-sqlite3';
import {
  TABLE_LIMITS,
  TableError,
  cleanName,
  cleanOptions,
  coerceCells,
  isColumnType,
  newId,
  nowIso,
  type CellValue,
  type ColumnType,
  type DataTable,
  type Id,
  type TableAccess,
  type TableAccessMode,
  type TableColumn,
  type TableRow,
} from '@harness/core';
import type { TableRepo } from '../types.js';

interface TableDbRow {
  id: string;
  name: string;
  description: string;
  columns_json: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  row_count: number;
}

interface RowDbRow {
  id: string;
  table_id: string;
  cells_json: string;
  created_at: string;
  updated_at: string;
}

function parseColumns(raw: string): TableColumn[] {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
      .filter((c) => typeof c.id === 'string' && typeof c.name === 'string' && isColumnType(c.type))
      .map((c) => ({
        id: c.id as string,
        name: c.name as string,
        type: c.type as ColumnType,
        options: Array.isArray(c.options) ? (c.options as unknown[]).map(String) : [],
      }));
  } catch {
    return [];
  }
}

function parseCells(raw: string): Record<Id, CellValue> {
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<Id, CellValue> = {};
    for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
      if (c === null || typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean') out[k] = c;
    }
    return out;
  } catch {
    return {};
  }
}

const toTable = (r: TableDbRow): DataTable => ({
  id: r.id,
  name: r.name,
  description: r.description,
  columns: parseColumns(r.columns_json),
  rowCount: r.row_count ?? 0,
  createdBy: r.created_by || 'person',
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toRow = (r: RowDbRow): TableRow => ({
  id: r.id,
  tableId: r.table_id,
  cells: parseCells(r.cells_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Nulls are not stored: an empty cell is an absent key, which keeps rows small. */
function compact(cells: Record<Id, CellValue>): Record<Id, CellValue> {
  const out: Record<Id, CellValue> = {};
  for (const [k, v] of Object.entries(cells)) if (v !== null && v !== undefined) out[k] = v;
  return out;
}

export function makeTableRepo(db: Database): TableRepo {
  const SELECT_TABLE = `SELECT t.*, (SELECT COUNT(*) FROM data_row r WHERE r.table_id = t.id) AS row_count
                          FROM data_table t`;
  const selectAll = db.prepare(`${SELECT_TABLE} ORDER BY t.name COLLATE NOCASE`);
  const selectOne = db.prepare(`${SELECT_TABLE} WHERE t.id = ?`);
  const selectByName = db.prepare(`${SELECT_TABLE} WHERE t.name = ? COLLATE NOCASE`);
  const countTables = db.prepare('SELECT COUNT(*) AS n FROM data_table');
  const insertTable = db.prepare(
    `INSERT INTO data_table (id, name, description, columns_json, created_by, created_at, updated_at)
     VALUES (@id, @name, @description, @columns_json, @created_by, @created_at, @updated_at)`,
  );
  const updateTable = db.prepare(
    `UPDATE data_table SET name = @name, description = @description, columns_json = @columns_json,
                           updated_at = @updated_at WHERE id = @id`,
  );
  const touchTable = db.prepare('UPDATE data_table SET updated_at = ? WHERE id = ?');
  const deleteTable = db.prepare('DELETE FROM data_table WHERE id = ?');

  const selectRows = db.prepare('SELECT * FROM data_row WHERE table_id = ? ORDER BY created_at ASC, rowid ASC');
  const selectRow = db.prepare('SELECT * FROM data_row WHERE table_id = ? AND id = ?');
  const countRows = db.prepare('SELECT COUNT(*) AS n FROM data_row WHERE table_id = ?');
  const insertRow = db.prepare(
    `INSERT INTO data_row (id, table_id, cells_json, created_at, updated_at)
     VALUES (@id, @table_id, @cells_json, @created_at, @updated_at)`,
  );
  const updateRow = db.prepare('UPDATE data_row SET cells_json = ?, updated_at = ? WHERE table_id = ? AND id = ?');
  const deleteRow = db.prepare('DELETE FROM data_row WHERE table_id = ? AND id = ?');

  const accessByTable = db.prepare(
    'SELECT bot_id, table_id, mode FROM bot_table_access WHERE table_id = ? ORDER BY bot_id',
  );
  const accessByBot = db.prepare(
    'SELECT bot_id, table_id, mode FROM bot_table_access WHERE bot_id = ? ORDER BY table_id',
  );
  const upsertAccess = db.prepare(
    `INSERT INTO bot_table_access (bot_id, table_id, mode) VALUES (?, ?, ?)
     ON CONFLICT (bot_id, table_id) DO UPDATE SET mode = excluded.mode`,
  );
  const deleteAccess = db.prepare('DELETE FROM bot_table_access WHERE bot_id = ? AND table_id = ?');

  const toAccess = (r: { bot_id: string; table_id: string; mode: string }): TableAccess => ({
    botId: r.bot_id,
    tableId: r.table_id,
    mode: r.mode === 'write' ? 'write' : 'read',
  });

  function get(id: Id): DataTable | undefined {
    const row = selectOne.get(id) as TableDbRow | undefined;
    return row ? toTable(row) : undefined;
  }

  function require(id: Id): DataTable {
    const t = get(id);
    if (!t) throw new TableError('That table no longer exists.');
    return t;
  }

  function assertFreeName(name: string, except?: Id): void {
    const clash = selectByName.get(name) as TableDbRow | undefined;
    if (clash && clash.id !== except) throw new TableError(`There is already a table called "${clash.name}".`);
  }

  function checkColumn(input: { name: unknown; type: unknown; options?: unknown }, existing: TableColumn[]): TableColumn {
    const name = cleanName(input.name, 'column');
    if (!isColumnType(input.type)) {
      throw new TableError(`"${String(input.type)}" is not a column type.`);
    }
    if (existing.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      throw new TableError(`There is already a column called "${name}".`);
    }
    const options = input.type === 'select' ? cleanOptions(input.options) : [];
    return { id: newId('col'), name, type: input.type, options };
  }

  function writeColumns(t: DataTable, columns: TableColumn[], patch: { name?: string; description?: string } = {}): DataTable {
    if (columns.length > TABLE_LIMITS.columns) {
      throw new TableError(`A table holds at most ${TABLE_LIMITS.columns} columns.`);
    }
    updateTable.run({
      id: t.id,
      name: patch.name ?? t.name,
      description: patch.description ?? t.description,
      columns_json: JSON.stringify(columns),
      updated_at: nowIso(),
    });
    return require(t.id);
  }

  function cleanDescription(raw: unknown): string {
    const d = typeof raw === 'string' ? raw.trim() : '';
    if (d.length > TABLE_LIMITS.descriptionChars) {
      throw new TableError(`Keep a description under ${TABLE_LIMITS.descriptionChars} characters.`);
    }
    return d;
  }

  function checkBatch(n: number): void {
    if (n > TABLE_LIMITS.rowsPerCall) {
      throw new TableError(`At most ${TABLE_LIMITS.rowsPerCall} rows at a time.`);
    }
  }

  return {
    list() {
      return (selectAll.all() as TableDbRow[]).map(toTable);
    },
    get,
    require,
    find(idOrName) {
      const byId = get(idOrName);
      if (byId) return byId;
      const row = selectByName.get(idOrName.trim()) as TableDbRow | undefined;
      return row ? toTable(row) : undefined;
    },

    create(input) {
      return db.transaction(() => {
        const name = cleanName(input.name, 'table');
        const n = (countTables.get() as { n: number }).n;
        if (n >= TABLE_LIMITS.tables) {
          throw new TableError(`A workspace holds at most ${TABLE_LIMITS.tables} tables. Remove one first.`);
        }
        assertFreeName(name);
        const columns: TableColumn[] = [];
        for (const c of input.columns ?? []) columns.push(checkColumn(c, columns));
        if (columns.length > TABLE_LIMITS.columns) {
          throw new TableError(`A table holds at most ${TABLE_LIMITS.columns} columns.`);
        }
        const now = nowIso();
        const id = newId('tbl');
        insertTable.run({
          id,
          name,
          description: cleanDescription(input.description),
          columns_json: JSON.stringify(columns),
          created_by: input.createdBy || 'person',
          created_at: now,
          updated_at: now,
        });
        return require(id);
      })();
    },

    update(id, patch) {
      const t = require(id);
      const name = patch.name === undefined ? t.name : cleanName(patch.name, 'table');
      if (name.toLowerCase() !== t.name.toLowerCase()) assertFreeName(name, id);
      const description = patch.description === undefined ? t.description : cleanDescription(patch.description);
      return writeColumns(t, t.columns, { name, description });
    },

    remove(id) {
      deleteTable.run(id);
    },

    addColumn(id, input) {
      const t = require(id);
      return writeColumns(t, [...t.columns, checkColumn(input, t.columns)]);
    },

    updateColumn(id, columnId, patch) {
      const t = require(id);
      const column = t.columns.find((c) => c.id === columnId);
      if (!column) throw new TableError('That column no longer exists.');
      const next: TableColumn = { ...column };
      if (patch.name !== undefined) {
        next.name = cleanName(patch.name, 'column');
        if (t.columns.some((c) => c.id !== columnId && c.name.toLowerCase() === next.name.toLowerCase())) {
          throw new TableError(`There is already a column called "${next.name}".`);
        }
      }
      if (patch.options !== undefined) {
        if (column.type !== 'select') throw new TableError(`"${column.name}" is not a choice column.`);
        next.options = cleanOptions(patch.options);
        // A choice still in use cannot be taken away: the cells holding it would
        // stop being valid values of their own column.
        const inUse = new Set<string>();
        for (const r of selectRows.all(id) as RowDbRow[]) {
          const v = parseCells(r.cells_json)[columnId];
          if (typeof v === 'string') inUse.add(v);
        }
        const dropped = [...inUse].filter((v) => !next.options.includes(v));
        if (dropped.length > 0) {
          throw new TableError(`Rows still use ${dropped.map((d) => `"${d}"`).join(', ')}. Change them first.`);
        }
      }
      return writeColumns(
        t,
        t.columns.map((c) => (c.id === columnId ? next : c)),
      );
    },

    removeColumn(id, columnId) {
      const t = require(id);
      if (!t.columns.some((c) => c.id === columnId)) throw new TableError('That column no longer exists.');
      // Cells for the column are left in place and simply never read: removing
      // a column must not cost a rewrite of every row.
      return writeColumns(
        t,
        t.columns.filter((c) => c.id !== columnId),
      );
    },

    rows(tableId) {
      return (selectRows.all(tableId) as RowDbRow[]).map(toRow);
    },

    row(tableId, rowId) {
      const r = selectRow.get(tableId, rowId) as RowDbRow | undefined;
      return r ? toRow(r) : undefined;
    },

    addRows(tableId, input) {
      return db.transaction(() => {
        const t = require(tableId);
        checkBatch(input.length);
        const have = (countRows.get(tableId) as { n: number }).n;
        if (have + input.length > TABLE_LIMITS.rowsPerTable) {
          throw new TableError(
            `"${t.name}" holds at most ${TABLE_LIMITS.rowsPerTable} rows and has ${have}. ` +
              'Remove some, or start another table.',
          );
        }
        // Every row is checked before any is written: all or nothing.
        const cells = input.map((r, i) => {
          try {
            return compact(coerceCells(t.columns, r));
          } catch (err) {
            if (err instanceof TableError && input.length > 1) throw new TableError(`Row ${i + 1}: ${err.message}`);
            throw err;
          }
        });
        const now = nowIso();
        const ids: Id[] = [];
        for (const c of cells) {
          const id = newId('row');
          insertRow.run({ id, table_id: tableId, cells_json: JSON.stringify(c), created_at: now, updated_at: now });
          ids.push(id);
        }
        touchTable.run(now, tableId);
        return ids.map((id) => toRow(selectRow.get(tableId, id) as RowDbRow));
      })();
    },

    updateRows(tableId, updates) {
      return db.transaction(() => {
        const t = require(tableId);
        checkBatch(updates.length);
        const now = nowIso();
        const planned = updates.map((u, i) => {
          const current = selectRow.get(tableId, u.rowId) as RowDbRow | undefined;
          if (!current) throw new TableError(`There is no row ${u.rowId} in "${t.name}".`);
          let patch: Record<Id, CellValue>;
          try {
            patch = coerceCells(t.columns, u.cells);
          } catch (err) {
            if (err instanceof TableError && updates.length > 1) throw new TableError(`Row ${i + 1}: ${err.message}`);
            throw err;
          }
          return { rowId: u.rowId, cells: compact({ ...parseCells(current.cells_json), ...patch }) };
        });
        for (const p of planned) updateRow.run(JSON.stringify(p.cells), now, tableId, p.rowId);
        touchTable.run(now, tableId);
        return planned.map((p) => toRow(selectRow.get(tableId, p.rowId) as RowDbRow));
      })();
    },

    removeRows(tableId, rowIds) {
      return db.transaction(() => {
        require(tableId);
        checkBatch(rowIds.length);
        let n = 0;
        for (const id of rowIds) n += deleteRow.run(tableId, id).changes;
        if (n > 0) touchTable.run(nowIso(), tableId);
        return n;
      })();
    },

    accessFor(tableId) {
      return (accessByTable.all(tableId) as Array<{ bot_id: string; table_id: string; mode: string }>).map(toAccess);
    },

    accessOf(botId) {
      return (accessByBot.all(botId) as Array<{ bot_id: string; table_id: string; mode: string }>).map(toAccess);
    },

    setAccess(tableId, botId, mode: TableAccessMode | null) {
      require(tableId);
      if (mode === null) deleteAccess.run(botId, tableId);
      else if (mode === 'read' || mode === 'write') upsertAccess.run(botId, tableId, mode);
      else throw new TableError(`"${String(mode)}" is not a kind of access.`);
      return (accessByTable.all(tableId) as Array<{ bot_id: string; table_id: string; mode: string }>).map(toAccess);
    },
  };
}
