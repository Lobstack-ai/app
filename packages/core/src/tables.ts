/**
 * Tables — small structured records a workspace keeps, and its bots can read
 * and update between runs: leads, tickets, a client's deliverables.
 *
 * Deliberately small. A table here is a list somebody would otherwise keep in
 * a spreadsheet beside the app, not a database: a few thousand rows, a few
 * dozen typed columns, each cell a short value. The caps below are what keeps
 * it that, and they are enforced where rows are written (the store), so a
 * person, an import and a bot all meet the same limits.
 *
 * Everything in this file is pure: the store validates with it, the daemon's
 * bot tools query with it, and the window filters and sorts its grid with it,
 * so the three can never disagree about what "is empty" or "sorts first" means.
 */

import type { Id, IsoDate } from './domain.js';

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

export const COLUMN_TYPES = ['text', 'number', 'date', 'select', 'checkbox', 'url', 'email'] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

/** What each type is called on screen and in a bot's tool description. */
export const COLUMN_TYPE_LABEL: Record<ColumnType, string> = {
  text: 'Text',
  number: 'Number',
  date: 'Date',
  select: 'Choice',
  checkbox: 'Checkbox',
  url: 'Link',
  email: 'Email',
};

export interface TableColumn {
  /** Stable across renames: cells are keyed by this, never by the name. */
  id: Id;
  name: string;
  type: ColumnType;
  /** The choices, for a `select` column. Empty for every other type. */
  options: string[];
}

/** A stored cell. Absent and null both mean empty. */
export type CellValue = string | number | boolean | null;

export interface DataTable {
  id: Id;
  name: string;
  description: string;
  columns: TableColumn[];
  rowCount: number;
  /** "person", or the name of the bot that made it. */
  createdBy: string;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface TableRow {
  id: Id;
  tableId: Id;
  /** By column id. */
  cells: Record<Id, CellValue>;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** What a bot may do with one table. No row means no access at all. */
export type TableAccessMode = 'read' | 'write';

export interface TableAccess {
  botId: Id;
  tableId: Id;
  mode: TableAccessMode;
}

/**
 * The limits, in one place.
 *
 * `rowsPerTable` is the one that matters most: a bot on a schedule can add
 * rows every hour with nobody watching, and a list nobody can scroll to the
 * end of is not a list any more. `cellChars` keeps a cell a value rather than a
 * document -- a bot that wants to keep a document has `post_document`.
 */
export const TABLE_LIMITS = {
  tables: 50,
  columns: 30,
  rowsPerTable: 5000,
  cellChars: 2000,
  nameChars: 60,
  descriptionChars: 500,
  options: 50,
  /** The most rows one call may add, change or delete. */
  rowsPerCall: 200,
  /** The most rows one query returns. */
  queryLimit: 200,
  /** The largest CSV the window will import, in characters. */
  csvChars: 2_000_000,
} as const;

/** A refusal written for the person or bot that caused it. */
export class TableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TableError';
  }
}

/* ------------------------------------------------------------------ */
/* Names                                                               */
/* ------------------------------------------------------------------ */

/** A table or column name, tidied, or a TableError saying why it cannot be one. */
export function cleanName(raw: unknown, what: 'table' | 'column'): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  if (!name) throw new TableError(`A ${what} needs a name.`);
  if (name.length > TABLE_LIMITS.nameChars) {
    throw new TableError(`Keep a ${what} name under ${TABLE_LIMITS.nameChars} characters.`);
  }
  return name;
}

export function isColumnType(v: unknown): v is ColumnType {
  return typeof v === 'string' && (COLUMN_TYPES as readonly string[]).includes(v);
}

/** Tidy a select column's choices: trimmed, unique, non-empty, capped. */
export function cleanOptions(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new TableError('Choices are a list of words.');
  const out: string[] = [];
  for (const o of raw) {
    const v = String(o ?? '').replace(/\s+/g, ' ').trim();
    if (!v || out.includes(v)) continue;
    if (v.length > TABLE_LIMITS.nameChars) {
      throw new TableError(`Keep each choice under ${TABLE_LIMITS.nameChars} characters.`);
    }
    out.push(v);
  }
  if (out.length > TABLE_LIMITS.options) {
    throw new TableError(`A choice column holds at most ${TABLE_LIMITS.options} choices.`);
  }
  return out;
}

/**
 * Find a column by id, or by name ignoring case. Bots address columns by name
 * (that is what they read in `describe_table`); the window by id.
 */
export function findColumn(columns: readonly TableColumn[], key: string): TableColumn | undefined {
  const byId = columns.find((c) => c.id === key);
  if (byId) return byId;
  const lower = key.trim().toLowerCase();
  return columns.find((c) => c.name.toLowerCase() === lower);
}

/* ------------------------------------------------------------------ */
/* Cells                                                               */
/* ------------------------------------------------------------------ */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMAIL_RE = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/;

function validDate(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Turn whatever arrived -- a typed value from a bot, a string from a grid cell
 * or a CSV -- into the value a column stores, or say why it cannot be one.
 *
 * Empty input is always allowed and stored as null: every column is optional,
 * because a lead with no phone number yet is still a lead.
 */
export function coerceCell(column: TableColumn, raw: unknown): CellValue {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const bad = (what: string): never => {
    throw new TableError(`"${column.name}" takes ${what}; got ${JSON.stringify(raw).slice(0, 60)}.`);
  };
  if (typeof raw === 'object') bad('a single value');

  switch (column.type) {
    case 'text': {
      const v = String(raw);
      if (v.length > TABLE_LIMITS.cellChars) {
        throw new TableError(`"${column.name}" holds at most ${TABLE_LIMITS.cellChars} characters.`);
      }
      return v;
    }
    case 'number': {
      if (typeof raw === 'boolean') return bad('a number');
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(/,/g, ''));
      if (!Number.isFinite(n)) return bad('a number');
      return n;
    }
    case 'date': {
      // A date, not a moment: YYYY-MM-DD, and a full timestamp is cut to its day.
      const v = String(raw).trim().slice(0, 10);
      const m = DATE_RE.exec(v);
      if (!m || !validDate(Number(m[1]), Number(m[2]), Number(m[3]))) return bad('a date like 2026-09-30');
      return v;
    }
    case 'select': {
      const v = String(raw).trim();
      const hit = column.options.find((o) => o.toLowerCase() === v.toLowerCase());
      if (!hit) {
        return bad(
          column.options.length > 0 ? `one of: ${column.options.join(', ')}` : 'a choice, and it has none yet',
        );
      }
      return hit;
    }
    case 'checkbox': {
      if (typeof raw === 'boolean') return raw;
      if (typeof raw === 'number') {
        if (raw === 1) return true;
        if (raw === 0) return false;
        return bad('yes or no');
      }
      const v = String(raw).trim().toLowerCase();
      if (['true', 'yes', 'y', '1', 'x', '✓'].includes(v)) return true;
      if (['false', 'no', 'n', '0'].includes(v)) return false;
      return bad('yes or no');
    }
    case 'url': {
      const v = String(raw).trim();
      if (v.length > TABLE_LIMITS.cellChars) return bad('a shorter link');
      let u: URL;
      try {
        u = new URL(v);
      } catch {
        return bad('a link starting with https://');
      }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return bad('a web link (http or https)');
      return v;
    }
    case 'email': {
      const v = String(raw).trim();
      if (v.length > 320 || !EMAIL_RE.test(v)) return bad('an email address');
      return v;
    }
  }
}

/**
 * A whole row's worth of input, keyed by column name or id, coerced.
 *
 * An unknown column is an error rather than a silent drop: a bot that writes
 * `{ "Stage": "won" }` into a table whose column is called "Status" has to be
 * told, or it will report a change that never happened.
 */
export function coerceCells(
  columns: readonly TableColumn[],
  input: unknown,
): Record<Id, CellValue> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TableError('Each row is an object of column name to value.');
  }
  const out: Record<Id, CellValue> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const column = findColumn(columns, key);
    if (!column) {
      throw new TableError(
        `There is no column called "${key}". The columns are: ${columns.map((c) => c.name).join(', ') || 'none yet'}.`,
      );
    }
    out[column.id] = coerceCell(column, value);
  }
  return out;
}

/** A cell as text: for the grid, a CSV, and a bot reading a row. */
export function cellText(value: CellValue | undefined): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

/** A row by column NAME, which is how a bot reads one. */
export function rowByName(columns: readonly TableColumn[], row: TableRow): Record<string, CellValue> {
  const out: Record<string, CellValue> = { _id: row.id };
  for (const c of columns) out[c.name] = row.cells[c.id] ?? null;
  return out;
}

/* ------------------------------------------------------------------ */
/* Query                                                               */
/* ------------------------------------------------------------------ */

export const FILTER_OPS = ['is', 'is_not', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'not_empty'] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export const FILTER_OP_LABEL: Record<FilterOp, string> = {
  is: 'is',
  is_not: 'is not',
  contains: 'contains',
  gt: 'is more than',
  gte: 'is at least',
  lt: 'is less than',
  lte: 'is at most',
  empty: 'is empty',
  not_empty: 'is not empty',
};

export interface RowFilter {
  /** Column id or name. */
  column: string;
  op: FilterOp;
  value?: unknown;
}

export interface RowSort {
  column: string;
  direction: 'asc' | 'desc';
}

export interface RowQuery {
  filters?: RowFilter[];
  /** Words that must appear somewhere in the row, any column. */
  search?: string;
  sort?: RowSort | null;
  limit?: number;
  offset?: number;
}

function empty(v: CellValue | undefined): boolean {
  return v === undefined || v === null || v === '';
}

/** -1, 0 or 1, with empties always last whichever way the sort runs. */
function compareCells(type: ColumnType, a: CellValue | undefined, b: CellValue | undefined): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  if (type === 'number') return Number(a) - Number(b);
  return cellText(a ?? null).localeCompare(cellText(b ?? null), undefined, { sensitivity: 'base', numeric: true });
}

function matches(column: TableColumn, cell: CellValue | undefined, f: RowFilter): boolean {
  if (f.op === 'empty') return empty(cell);
  if (f.op === 'not_empty') return !empty(cell);
  if (f.op === 'contains') {
    const needle = cellText((f.value ?? '') as CellValue).toLowerCase();
    return cellText(cell ?? null).toLowerCase().includes(needle);
  }
  // Compare like with like: the filter value is read as this column's type,
  // so "is 1,200" on a number column and "is yes" on a checkbox both work.
  let want: CellValue;
  try {
    want = coerceCell(column, f.value);
  } catch {
    return false;
  }
  if (f.op === 'is' || f.op === 'is_not') {
    const same =
      typeof want === 'string' && typeof cell === 'string'
        ? want.toLowerCase() === cell.toLowerCase()
        : (want ?? null) === (cell ?? null);
    return f.op === 'is' ? same : !same;
  }
  if (empty(cell) || want === null) return false;
  const c = compareCells(column.type, cell, want);
  switch (f.op) {
    case 'gt':
      return c > 0;
    case 'gte':
      return c >= 0;
    case 'lt':
      return c < 0;
    case 'lte':
      return c <= 0;
  }
  return false;
}

/**
 * Filter, search, sort and page a table's rows. Unknown columns in a filter or
 * sort are a TableError, for the same reason as in `coerceCells`.
 */
export function queryRows(
  columns: readonly TableColumn[],
  rows: readonly TableRow[],
  q: RowQuery = {},
): { rows: TableRow[]; total: number } {
  const filters = (q.filters ?? []).map((f) => {
    const column = findColumn(columns, f.column);
    if (!column) throw new TableError(`There is no column called "${f.column}".`);
    if (!(FILTER_OPS as readonly string[]).includes(f.op)) {
      throw new TableError(`"${String(f.op)}" is not a filter. Use one of: ${FILTER_OPS.join(', ')}.`);
    }
    return { column, f };
  });
  const words = (q.search ?? '').toLowerCase().split(/\s+/).filter(Boolean);

  let out = rows.filter((row) => {
    for (const { column, f } of filters) if (!matches(column, row.cells[column.id], f)) return false;
    if (words.length > 0) {
      const hay = columns.map((c) => cellText(row.cells[c.id] ?? null).toLowerCase()).join(' \u0000 ');
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });

  if (q.sort) {
    const column = findColumn(columns, q.sort.column);
    if (!column) throw new TableError(`There is no column called "${q.sort.column}".`);
    const dir = q.sort.direction === 'desc' ? -1 : 1;
    out = [...out].sort((a, b) => {
      const av = a.cells[column.id];
      const bv = b.cells[column.id];
      if (empty(av) && empty(bv)) return 0;
      if (empty(av)) return 1;
      if (empty(bv)) return -1;
      return compareCells(column.type, av, bv) * dir;
    });
  }

  const total = out.length;
  const offset = Math.max(0, Math.floor(q.offset ?? 0));
  const limit = q.limit === undefined ? total : Math.max(0, Math.min(Math.floor(q.limit), total));
  return { rows: out.slice(offset, offset + limit), total };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                 */
/* ------------------------------------------------------------------ */

/**
 * One CSV field.
 *
 * Quoted when it has to be, and a leading `=`, `+`, `-`, `@`, tab or carriage
 * return is neutralised with an apostrophe: a spreadsheet runs a cell that
 * starts with one of those as a formula, and these cells hold text a bot read
 * off the web. Numbers are written as numbers, so a negative amount is left
 * alone.
 */
export function csvField(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function csvLine(fields: ReadonlyArray<string | number | boolean | null | undefined>): string {
  return fields.map(csvField).join(',');
}

/** Parse CSV text (RFC 4180, with a tolerant reader) into rows of strings. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  while (i < src.length) {
    const ch = src[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      row.push(field);
      field = '';
      if (!(row.length === 1 && row[0] === '')) rows.push(row);
      row = [];
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
  }
  return rows;
}

/** A table as CSV: a header of column names, then one line per row. */
export function tableToCsv(columns: readonly TableColumn[], rows: readonly TableRow[]): string {
  const lines = [csvLine(columns.map((c) => c.name))];
  for (const row of rows) {
    lines.push(
      csvLine(
        columns.map((c) => {
          const v = row.cells[c.id];
          return v === undefined ? null : v;
        }),
      ),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Read a CSV into rows for a table, by header name.
 *
 * Columns the table does not have are reported back rather than guessed at;
 * `newColumns` lists them so the window can offer to add them as text. A cell
 * that does not fit its column fails the whole import with the line number --
 * a half-imported list is harder to fix than one that was not imported.
 */
export function csvToRows(
  columns: readonly TableColumn[],
  text: string,
): { rows: Array<Record<Id, CellValue>>; unknownHeaders: string[] } {
  if (text.length > TABLE_LIMITS.csvChars) {
    throw new TableError('That file is too big to import. Split it into smaller files.');
  }
  const parsed = parseCsv(text);
  const [header, ...body] = parsed;
  if (!header) throw new TableError('That file is empty.');
  const map = header.map((h) => findColumn(columns, h.trim()));
  const unknownHeaders = header.filter((h, i) => h.trim() && !map[i]).map((h) => h.trim());
  const rows: Array<Record<Id, CellValue>> = [];
  body.forEach((line, n) => {
    const cells: Record<Id, CellValue> = {};
    line.forEach((raw, i) => {
      const column = map[i];
      if (!column) return;
      try {
        // Undo csvField's formula guard on the way back in.
        const value = column.type === 'text' && /^'[=+\-@\t\r]/.test(raw) ? raw.slice(1) : raw;
        cells[column.id] = coerceCell(column, value);
      } catch (err) {
        throw new TableError(`Line ${n + 2}: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    rows.push(cells);
  });
  return { rows, unknownHeaders };
}
