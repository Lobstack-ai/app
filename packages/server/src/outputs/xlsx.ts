import { strToU8, zipSync } from 'fflate';
import { column } from '../docxChart.js';

/**
 * A spreadsheet somebody can keep working in: .xlsx by hand, plus a .csv.
 *
 * Same approach as the Word writer and for the same reasons: a workbook is a
 * zip of a few XML parts, `fflate` was already here, and what makes one
 * usable is a handful of deliberate choices a library would not make for us
 * -- a bold header that stays put when you scroll, a filter on it, number
 * formats that show money as money, column widths that fit, and formulas that
 * are real formulas rather than pasted numbers.
 *
 * FORMULAS ARE CHECKED BEFORE ANYTHING IS WRITTEN. A formula pointing at a row
 * that does not exist opens as #REF! in front of the person who asked for it,
 * and they are the one who has to find out why. So every reference is checked
 * against the sheet it points at, every sheet name against the workbook, every
 * function against a list Excel, LibreOffice and Google Sheets all know, and a
 * cell that reads itself is refused as circular. The error names the cell and
 * says what is wrong, so the model can fix it in one go.
 *
 * FORMULAS ARE ALSO WORKED OUT, WHERE THAT IS EASY. Excel recalculates on open
 * (`fullCalcOnLoad`), but a preview, the CSV and anything that reads cached
 * values would otherwise show a blank. A small evaluator handles arithmetic,
 * comparisons and the common functions; anything it does not know is simply
 * left for the spreadsheet app to calculate.
 */

export const COLUMN_FORMATS = ['text', 'number', 'integer', 'decimal', 'currency', 'percent', 'date'] as const;
export type ColumnFormat = (typeof COLUMN_FORMATS)[number];

export interface ColumnInput {
  header: string;
  /** A preset, or an Excel number format code such as `€#,##0.00`. */
  format?: string;
  /** Characters, as Excel measures width. */
  width?: number;
}

export interface SheetInput {
  name: string;
  /** A header alone is fine: `"Month"` is `{ header: "Month" }`. */
  columns: Array<ColumnInput | string>;
  rows: unknown[][];
  /** Make the last row a totals row: bold, with a rule above it. */
  totalRow?: boolean;
}

export const SHEET_LIMITS = { sheets: 12, rows: 20_000, columns: 60, cellChars: 32_000 } as const;

/** Functions every major spreadsheet app knows. A formula may use only these. */
export const FORMULA_FUNCTIONS = new Set([
  'SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'COUNTBLANK', 'MEDIAN', 'PRODUCT', 'SUMPRODUCT',
  'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'ABS', 'INT', 'MOD', 'POWER', 'SQRT', 'CEILING', 'FLOOR',
  'IF', 'IFS', 'IFERROR', 'AND', 'OR', 'NOT', 'SUMIF', 'SUMIFS', 'COUNTIF', 'COUNTIFS', 'AVERAGEIF', 'AVERAGEIFS',
  'VLOOKUP', 'HLOOKUP', 'INDEX', 'MATCH', 'XLOOKUP', 'CHOOSE',
  'CONCAT', 'CONCATENATE', 'TEXT', 'LEN', 'UPPER', 'LOWER', 'PROPER', 'TRIM', 'LEFT', 'RIGHT', 'MID', 'SUBSTITUTE', 'VALUE',
  'TODAY', 'NOW', 'DATE', 'YEAR', 'MONTH', 'DAY', 'EOMONTH', 'EDATE', 'DATEDIF', 'NETWORKDAYS', 'WEEKDAY',
  'PMT', 'NPV', 'IRR', 'FV', 'PV', 'RATE', 'STDEV', 'VAR', 'LARGE', 'SMALL', 'RANK', 'PERCENTILE', 'ISBLANK', 'ISNUMBER',
]);

const PRESET_CODES: Record<ColumnFormat, { id: number; code?: string }> = {
  text: { id: 49 },
  number: { id: 164, code: '#,##0.##' },
  integer: { id: 3 },
  decimal: { id: 4 },
  currency: { id: 165, code: '"$"#,##0.00' },
  percent: { id: 166, code: '0.0%' },
  date: { id: 167, code: 'yyyy-mm-dd' },
};

type Cell =
  | { kind: 'empty' }
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'formula'; formula: string; value?: number | string | boolean };

interface Sheet {
  name: string;
  columns: Array<{ header: string; format: string; width: number }>;
  /** Row 0 is the header. */
  cells: Cell[][];
  totalRow: boolean;
}

export type Built = { ok: true; xlsx: Uint8Array; csv: Array<{ sheet: string; text: string }> } | { ok: false; error: string };

/* ------------------------------------------------------------------ */
/* Validation                                                           */
/* ------------------------------------------------------------------ */

const SHEET_NAME_BAD = /[[\]:*?/\\]/;

function formatOf(raw: string | undefined): string | { error: string } {
  const f = (raw ?? '').trim();
  if (!f) return 'text';
  if ((COLUMN_FORMATS as readonly string[]).includes(f.toLowerCase())) return f.toLowerCase();
  if (f.length <= 60 && /^[#0?.,%\s"$€£¥₹a-zA-Z\-_/:;()[\]\\*@+]+$/.test(f) && /[#0]|y|m|d/.test(f)) return f;
  return { error: `"${f}" is not a number format. Use ${COLUMN_FORMATS.join(', ')}, or an Excel format code like "€#,##0.00".` };
}

/** Days since 1899-12-30, which is what a spreadsheet stores for a date. */
function dateSerial(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(iso.trim());
  if (!m) return null;
  const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  if (Number.isNaN(t)) return null;
  const serial = t / 86_400_000 + 25_569;
  return Math.round(serial * 1e6) / 1e6;
}

function toCell(v: unknown, format: string): Cell | { error: string } {
  if (v === null || v === undefined || v === '') return { kind: 'empty' };
  if (typeof v === 'boolean') return { kind: 'bool', value: v };
  if (typeof v === 'number') return Number.isFinite(v) ? { kind: 'number', value: v } : { error: `${v} is not a number a spreadsheet can hold` };
  if (typeof v === 'string') {
    if (v.length > SHEET_LIMITS.cellChars) return { error: 'a cell is longer than 32,000 characters' };
    if (v.startsWith('=') && v.length > 1) return { kind: 'formula', formula: v.slice(1).trim() };
    if (format === 'date') {
      const serial = dateSerial(v);
      if (serial !== null) return { kind: 'number', value: serial };
    }
    if (format !== 'text') {
      // "1,234.50", "$12", "45%" in a numeric column are numbers written as text.
      const pct = /%\s*$/.test(v);
      const cleaned = v.replace(/[\s,$€£¥₹]/g, '').replace(/%$/, '');
      if (/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) {
        const n = Number(cleaned);
        return { kind: 'number', value: pct ? n / 100 : n };
      }
    }
    return { kind: 'string', value: v };
  }
  return { error: 'a cell must be text, a number, true/false or empty' };
}

/* ------------------------------------------------------------------ */
/* Formulas: tokenise, check, evaluate                                   */
/* ------------------------------------------------------------------ */

type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; sheet: string | null; a: Ref; b: Ref | null }
  | { t: 'fn'; name: string }
  | { t: 'op'; v: string }
  | { t: '('; }
  | { t: ')'; }
  | { t: ','; };

/** Column and row, 0-based. A row of -1 is a whole column (`A:A`). */
interface Ref {
  col: number;
  row: number;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function parseRef(text: string): Ref | null {
  const m = /^\$?([A-Za-z]{1,3})(?:\$?(\d{1,7}))?$/.exec(text);
  if (!m) return null;
  return { col: colIndex(m[1]!), row: m[2] ? Number(m[2]) - 1 : -1 };
}

function tokenise(src: string): Tok[] | string {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      let s = '';
      for (;;) {
        if (j >= src.length) return 'a text value in quotes is never closed';
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            s += '"';
            j += 2;
            continue;
          }
          break;
        }
        s += src[j++];
      }
      out.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    if (ch === '(') { out.push({ t: '(' }); i++; continue; }
    if (ch === ')') { out.push({ t: ')' }); i++; continue; }
    if (ch === ',' || ch === ';') { out.push({ t: ',' }); i++; continue; }
    const two = src.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '<>') { out.push({ t: 'op', v: two }); i += 2; continue; }
    if ('+-*/^&=<>%'.includes(ch)) { out.push({ t: 'op', v: ch }); i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(src.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const rest = src.slice(i);
    // A function name: a word followed by "(". Checked before references,
    // because LOG10( looks like a cell reference until the bracket.
    const fn = /^([A-Za-z_][\w.]*)\s*\(/.exec(rest);
    if (fn) {
      out.push({ t: 'fn', name: fn[1]!.toUpperCase() });
      i += fn[1]!.length;
      continue;
    }
    const bool = /^(TRUE|FALSE)(?![\w(!:])/i.exec(rest);
    if (bool) {
      out.push({ t: 'bool', v: bool[1]!.toUpperCase() === 'TRUE' });
      i += bool[0].length;
      continue;
    }
    // A reference, maybe on another sheet: Sheet1!A1, 'Q3 plan'!B2:B9, A:A.
    const prefix = /^(?:'((?:[^']|'')+)'|([A-Za-z_][\w.]*))!/.exec(rest);
    const sheet = prefix ? (prefix[1] !== undefined ? prefix[1].replace(/''/g, "'") : prefix[2]!) : null;
    const at = prefix ? prefix[0].length : 0;
    const ref = /^(\$?[A-Za-z]{1,3}\$?\d{1,7}|\$?[A-Za-z]{1,3})(?::(\$?[A-Za-z]{1,3}\$?\d{1,7}|\$?[A-Za-z]{1,3}))?(?![\w(.!])/.exec(rest.slice(at));
    if (ref && (/\d/.test(ref[1]!) || ref[2] !== undefined)) {
      const a = parseRef(ref[1]!);
      const b = ref[2] !== undefined ? parseRef(ref[2]) : null;
      if (!a || (ref[2] !== undefined && !b)) return `"${ref[0]}" is not a cell reference`;
      if ((a.row < 0) !== (b !== null && b.row < 0)) return `"${ref[0]}" mixes a whole column with a single cell`;
      out.push({ t: 'ref', sheet, a, b });
      i += at + ref[0].length;
      continue;
    }
    const word = /^[A-Za-z_$][\w.$!']*/.exec(rest);
    if (word) return `"${word[0]}" is not a cell reference or a function`;
    return `"${ch}" is not allowed in a formula`;
  }
  return out;
}

const refName = (r: Ref): string => (r.row < 0 ? column(r.col) : `${column(r.col)}${r.row + 1}`);

function checkFormula(sheets: Sheet[], here: Sheet, row: number, col: number, formula: string): string | null {
  const where = `${here.name}!${column(col)}${row + 1}`;
  const toks = tokenise(formula);
  if (typeof toks === 'string') return `${where}: ${toks}.`;
  let depth = 0;
  for (const t of toks) {
    if (t.t === '(') depth++;
    if (t.t === ')') depth--;
    if (depth < 0) return `${where}: a ")" has no "(" to close.`;
    if (t.t === 'fn' && !FORMULA_FUNCTIONS.has(t.name)) {
      return `${where}: ${t.name} is not a function every spreadsheet app has. Use a common one (SUM, AVERAGE, IF, ROUND, SUMIF, VLOOKUP, …).`;
    }
    if (t.t === 'ref') {
      const target = t.sheet === null ? here : sheets.find((s) => s.name.toLowerCase() === t.sheet!.toLowerCase());
      if (!target) return `${where}: there is no sheet called "${t.sheet}".`;
      const rows = target.cells.length;
      const cols = target.columns.length;
      for (const r of [t.a, t.b]) {
        if (!r) continue;
        if (r.col >= cols || (r.row >= 0 && r.row >= rows)) {
          return (
            `${where}: ${refName(r)} is outside "${target.name}", which has columns A–${column(cols - 1)} ` +
            `and rows 1–${rows} (row 1 is the header).`
          );
        }
      }
      if (target === here) {
        const a = t.a;
        const b = t.b ?? t.a;
        const inCols = col >= Math.min(a.col, b.col) && col <= Math.max(a.col, b.col);
        const inRows = a.row < 0 || (row >= Math.min(a.row, b.row) && row <= Math.max(a.row, b.row));
        if (inCols && inRows) return `${where}: the formula includes its own cell, which is circular.`;
      }
    }
  }
  if (depth !== 0) return `${where}: the brackets do not balance.`;
  return null;
}

/* The evaluator. Returns undefined for anything it does not handle, and the
   spreadsheet app calculates those itself on open. */

type Val = number | string | boolean | Val[] | undefined;
class Unsupported extends Error {}
class Circular extends Error {}

function evaluateAll(sheets: Sheet[]): string | null {
  const state = new Map<string, 'busy' | 'done'>();
  const valueAt = (s: Sheet, r: number, c: number): number | string | boolean | undefined => {
    const cell = s.cells[r]?.[c];
    if (!cell || cell.kind === 'empty') return undefined;
    if (cell.kind !== 'formula') return cell.value;
    const key = `${s.name}\u0000${r}\u0000${c}`;
    const st = state.get(key);
    if (st === 'busy') throw new Circular(`${s.name}!${column(c)}${r + 1}`);
    if (st === 'done') return cell.value;
    state.set(key, 'busy');
    try {
      const v = evalFormula(cell.formula, s);
      if (Array.isArray(v)) throw new Unsupported();
      cell.value = typeof v === 'number' && !Number.isFinite(v) ? undefined : v;
    } catch (err) {
      if (err instanceof Circular) throw err;
      cell.value = undefined;
    } finally {
      state.set(key, 'done');
    }
    return cell.value;
  };

  const evalFormula = (formula: string, here: Sheet): Val => {
    const toks = tokenise(formula) as Tok[];
    let p = 0;
    const peek = (): Tok | undefined => toks[p];
    const isOp = (v: string): boolean => {
      const t = peek();
      return t?.t === 'op' && t.v === v;
    };
    const num = (v: Val): number => {
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (v === undefined || v === '') return 0;
      if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
      throw new Unsupported();
    };
    const flat = (vs: Val[]): Array<number | string | boolean | undefined> =>
      vs.flatMap((v) => (Array.isArray(v) ? flat(v) : [v]));
    const nums = (vs: Val[]): number[] => flat(vs).filter((v): v is number => typeof v === 'number');
    const range = (t: Extract<Tok, { t: 'ref' }>): Val => {
      const s = t.sheet === null ? here : sheets.find((x) => x.name.toLowerCase() === t.sheet!.toLowerCase())!;
      if (!t.b) return valueAt(s, t.a.row, t.a.col);
      const r0 = t.a.row < 0 ? 1 : Math.min(t.a.row, t.b.row);
      const r1 = t.a.row < 0 ? s.cells.length - 1 : Math.max(t.a.row, t.b.row);
      const out: Val[] = [];
      for (let r = r0; r <= r1; r++) {
        const row: Val[] = [];
        for (let c = Math.min(t.a.col, t.b.col); c <= Math.max(t.a.col, t.b.col); c++) row.push(valueAt(s, r, c));
        out.push(row);
      }
      return out;
    };
    const matches = (v: Val, crit: Val): boolean => {
      if (typeof crit === 'string') {
        const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(crit)!;
        const op = m[1] ?? '=';
        const rhs = m[2]!;
        const rn = Number(rhs);
        const lhs = typeof v === 'number' && rhs !== '' && !Number.isNaN(rn) ? v : String(v ?? '').toLowerCase();
        const r = typeof lhs === 'number' ? rn : rhs.toLowerCase();
        switch (op) {
          case '=': return lhs === r;
          case '<>': return lhs !== r;
          case '<': return lhs < r;
          case '>': return lhs > r;
          case '<=': return lhs <= r;
          case '>=': return lhs >= r;
        }
      }
      return v === crit;
    };
    const call = (name: string, args: Val[]): Val => {
      const n = (i: number): number => num(args[i]);
      switch (name) {
        case 'SUM': return nums(args).reduce((a, b) => a + b, 0);
        case 'AVERAGE': { const v = nums(args); if (!v.length) throw new Unsupported(); return v.reduce((a, b) => a + b, 0) / v.length; }
        case 'MIN': { const v = nums(args); return v.length ? Math.min(...v) : 0; }
        case 'MAX': { const v = nums(args); return v.length ? Math.max(...v) : 0; }
        case 'COUNT': return nums(args).length;
        case 'COUNTA': return flat(args).filter((v) => v !== undefined && v !== '').length;
        case 'MEDIAN': { const v = nums(args).sort((a, b) => a - b); if (!v.length) throw new Unsupported(); const m = v.length >> 1; return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2; }
        case 'PRODUCT': return nums(args).reduce((a, b) => a * b, 1);
        case 'ROUND': { const f = 10 ** n(1); return Math.round(n(0) * f) / f; }
        case 'ROUNDUP': { const f = 10 ** n(1); return Math.sign(n(0)) * Math.ceil(Math.abs(n(0)) * f) / f; }
        case 'ROUNDDOWN': { const f = 10 ** n(1); return Math.sign(n(0)) * Math.floor(Math.abs(n(0)) * f) / f; }
        case 'ABS': return Math.abs(n(0));
        case 'INT': return Math.floor(n(0));
        case 'SQRT': return Math.sqrt(n(0));
        case 'POWER': return n(0) ** n(1);
        case 'MOD': return n(0) - n(1) * Math.floor(n(0) / n(1));
        case 'IF': return (typeof args[0] === 'boolean' ? args[0] : num(args[0]) !== 0) ? args[1] : (args[2] ?? false);
        case 'AND': return flat(args).every((v) => (typeof v === 'boolean' ? v : num(v) !== 0));
        case 'OR': return flat(args).some((v) => (typeof v === 'boolean' ? v : num(v) !== 0));
        case 'NOT': return !(typeof args[0] === 'boolean' ? args[0] : num(args[0]) !== 0);
        case 'CONCAT':
        case 'CONCATENATE': return flat(args).map((v) => (v === undefined ? '' : String(v))).join('');
        case 'LEN': return String(args[0] ?? '').length;
        case 'UPPER': return String(args[0] ?? '').toUpperCase();
        case 'LOWER': return String(args[0] ?? '').toLowerCase();
        case 'TRIM': return String(args[0] ?? '').trim().replace(/\s+/g, ' ');
        case 'SUMIF':
        case 'COUNTIF':
        case 'AVERAGEIF': {
          const where = flat([args[0]]);
          const over = args[2] !== undefined ? flat([args[2]]) : where;
          const hit = where.map((v) => matches(v, args[1]));
          if (name === 'COUNTIF') return hit.filter(Boolean).length;
          const picked = over.filter((_, i) => hit[i]).filter((v): v is number => typeof v === 'number');
          if (name === 'SUMIF') return picked.reduce((a, b) => a + b, 0);
          if (!picked.length) throw new Unsupported();
          return picked.reduce((a, b) => a + b, 0) / picked.length;
        }
        case 'SUMPRODUCT': {
          const arrays = args.map((a) => flat([a]));
          const len = arrays[0]?.length ?? 0;
          let total = 0;
          for (let i = 0; i < len; i++) total += arrays.reduce((acc, arr) => acc * num(arr[i]), 1);
          return total;
        }
        default:
          throw new Unsupported();
      }
    };

    const primary = (): Val => {
      const t = toks[p++];
      if (!t) throw new Unsupported();
      switch (t.t) {
        case 'num': return t.v;
        case 'str': return t.v;
        case 'bool': return t.v;
        case 'ref': return range(t);
        case '(': { const v = compare(); if (toks[p++]?.t !== ')') throw new Unsupported(); return v; }
        case 'fn': {
          if (toks[p++]?.t !== '(') throw new Unsupported();
          const args: Val[] = [];
          if (peek()?.t !== ')') {
            for (;;) {
              args.push(compare());
              if (peek()?.t === ',') { p++; continue; }
              break;
            }
          }
          if (toks[p++]?.t !== ')') throw new Unsupported();
          if (t.name === 'IFERROR') return args[0];
          return call(t.name, args);
        }
        case 'op':
          if (t.v === '-') return -num(unary());
          if (t.v === '+') return num(unary());
          throw new Unsupported();
        default:
          throw new Unsupported();
      }
    };
    const unary = (): Val => {
      let v = primary();
      if (isOp('%')) { p++; v = num(v) / 100; }
      return v;
    };
    const power = (): Val => {
      let v = unary();
      while (isOp('^')) { p++; v = num(v) ** num(unary()); }
      return v;
    };
    const term = (): Val => {
      let v = power();
      while (isOp('*') || isOp('/')) {
        const op = (toks[p++] as { v: string }).v;
        const r = num(power());
        if (op === '/' && r === 0) throw new Unsupported();
        v = op === '*' ? num(v) * r : num(v) / r;
      }
      return v;
    };
    const additive = (): Val => {
      let v = term();
      while (isOp('+') || isOp('-')) {
        const op = (toks[p++] as { v: string }).v;
        v = op === '+' ? num(v) + num(term()) : num(v) - num(term());
      }
      return v;
    };
    const concat = (): Val => {
      let v = additive();
      while (isOp('&')) { p++; v = `${v ?? ''}${additive() ?? ''}`; }
      return v;
    };
    const compare = (): Val => {
      let v = concat();
      for (;;) {
        const t = peek();
        if (t?.t !== 'op' || !['=', '<>', '<', '>', '<=', '>='].includes(t.v)) return v;
        p++;
        const r = concat();
        const a = typeof v === 'string' ? v.toLowerCase() : v;
        const b = typeof r === 'string' ? r.toLowerCase() : r;
        switch (t.v) {
          case '=': v = a === b; break;
          case '<>': v = a !== b; break;
          case '<': v = (a as number) < (b as number); break;
          case '>': v = (a as number) > (b as number); break;
          case '<=': v = (a as number) <= (b as number); break;
          case '>=': v = (a as number) >= (b as number); break;
        }
      }
    };
    const v = compare();
    if (p !== toks.length) throw new Unsupported();
    return v;
  };

  try {
    for (const s of sheets) {
      s.cells.forEach((row, r) => row.forEach((_, c) => valueAt(s, r, c)));
    }
  } catch (err) {
    if (err instanceof Circular) return `${err.message}: the formulas refer to each other in a circle.`;
    throw err;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Build                                                                 */
/* ------------------------------------------------------------------ */

export function buildSpreadsheet(input: { title: string; author?: string; sheets: SheetInput[] }): Built {
  if (!Array.isArray(input.sheets) || input.sheets.length === 0) return { ok: false, error: 'Give at least one sheet.' };
  if (input.sheets.length > SHEET_LIMITS.sheets) return { ok: false, error: `At most ${SHEET_LIMITS.sheets} sheets.` };

  const sheets: Sheet[] = [];
  const seen = new Set<string>();
  for (const [si, raw] of input.sheets.entries()) {
    const name = String(raw?.name ?? '').trim() || `Sheet${si + 1}`;
    if (name.length > 31 || SHEET_NAME_BAD.test(name) || /^'|'$/.test(name)) {
      return { ok: false, error: `"${name}" cannot be a sheet name: 31 characters at most, and none of [ ] : * ? / \\.` };
    }
    if (seen.has(name.toLowerCase())) return { ok: false, error: `Two sheets are called "${name}".` };
    seen.add(name.toLowerCase());

    const cols = Array.isArray(raw.columns) ? raw.columns : [];
    if (cols.length === 0) return { ok: false, error: `"${name}" has no columns. Give each column a header.` };
    if (cols.length > SHEET_LIMITS.columns) return { ok: false, error: `"${name}" has more than ${SHEET_LIMITS.columns} columns.` };
    const rows = Array.isArray(raw.rows) ? raw.rows : [];
    if (rows.length > SHEET_LIMITS.rows) return { ok: false, error: `"${name}" has more than ${SHEET_LIMITS.rows} rows.` };

    const columns: Sheet['columns'] = [];
    for (const [ci, c] of cols.entries()) {
      const col = typeof c === 'string' ? { header: c } : (c ?? { header: '' });
      const header = String(col.header ?? '').trim();
      if (!header) return { ok: false, error: `"${name}" column ${column(ci)} has no header.` };
      const format = formatOf(col.format);
      if (typeof format !== 'string') return { ok: false, error: `"${name}" column "${header}": ${format.error}` };
      const width = typeof col.width === 'number' && col.width > 0 ? Math.min(120, col.width) : 0;
      columns.push({ header, format, width });
    }

    const cells: Cell[][] = [columns.map((c) => ({ kind: 'string' as const, value: c.header }))];
    for (const [ri, row] of rows.entries()) {
      if (!Array.isArray(row)) return { ok: false, error: `"${name}" row ${ri + 2} is not a list of cells.` };
      if (row.length > columns.length) {
        return { ok: false, error: `"${name}" row ${ri + 2} has ${row.length} cells but the sheet has ${columns.length} columns.` };
      }
      const out: Cell[] = [];
      for (let ci = 0; ci < columns.length; ci++) {
        const cell = toCell(row[ci], columns[ci]!.format);
        if ('error' in cell) return { ok: false, error: `"${name}" ${column(ci)}${ri + 2}: ${cell.error}.` };
        out.push(cell);
      }
      cells.push(out);
    }
    sheets.push({ name, columns, cells, totalRow: Boolean(raw.totalRow) && rows.length > 1 });
  }

  for (const s of sheets) {
    for (const [r, row] of s.cells.entries()) {
      for (const [c, cell] of row.entries()) {
        if (cell.kind !== 'formula') continue;
        const problem = checkFormula(sheets, s, r, c, cell.formula);
        if (problem) return { ok: false, error: problem };
      }
    }
  }
  const circular = evaluateAll(sheets);
  if (circular) return { ok: false, error: circular };

  return { ok: true, xlsx: writeXlsx(input.title, input.author ?? '', sheets), csv: sheets.map((s) => ({ sheet: s.name, text: toCsv(s) })) };
}

/* ------------------------------------------------------------------ */
/* CSV                                                                   */
/* ------------------------------------------------------------------ */

function isoDate(serial: number): string {
  const d = new Date(Math.round((serial - 25_569) * 86_400_000));
  const iso = d.toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16).replace('T', ' ');
}

function csvCell(v: string): string {
  return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function toCsv(s: Sheet): string {
  return s.cells
    .map((row) =>
      row
        .map((cell, c) => {
          const format = s.columns[c]!.format;
          switch (cell.kind) {
            case 'empty': return '';
            case 'string': return csvCell(cell.value);
            case 'bool': return cell.value ? 'TRUE' : 'FALSE';
            case 'number': return format === 'date' ? isoDate(cell.value) : String(cell.value);
            case 'formula':
              if (cell.value === undefined) return csvCell(`=${cell.formula}`);
              if (typeof cell.value === 'number') return format === 'date' ? isoDate(cell.value) : String(Math.round(cell.value * 1e10) / 1e10);
              return csvCell(String(cell.value));
          }
        })
        .join(','),
    )
    .join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------------ */
/* XLSX                                                                  */
/* ------------------------------------------------------------------ */

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PR = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

export function x(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Styles: header (bold, tinted, ruled), total (bold, ruled above), plain -- each per number format. */
class StyleBook {
  private readonly custom = new Map<string, number>();
  private readonly xfs: string[] = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  private readonly index = new Map<string, number>();

  numFmt(format: string): number {
    const preset = PRESET_CODES[format as ColumnFormat];
    if (preset && !preset.code) return preset.id;
    const code = preset?.code ?? format;
    let id = this.custom.get(code);
    if (id === undefined) {
      id = 164 + this.custom.size;
      this.custom.set(code, id);
    }
    return id;
  }

  xf(format: string, role: 'plain' | 'header' | 'total', wrap = false): number {
    const key = `${format}\u0000${role}\u0000${wrap}`;
    const hit = this.index.get(key);
    if (hit !== undefined) return hit;
    const numFmtId = role === 'header' ? 0 : this.numFmt(format);
    const font = role === 'plain' ? 0 : 1;
    const fill = role === 'header' ? 2 : 0;
    const border = role === 'header' ? 1 : role === 'total' ? 2 : 0;
    const align = role === 'header' ? '<alignment vertical="center"/>' : wrap ? '<alignment vertical="top" wrapText="1"/>' : '<alignment vertical="top"/>';
    this.xfs.push(
      `<xf numFmtId="${numFmtId}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`,
    );
    const id = this.xfs.length - 1;
    this.index.set(key, id);
    return id;
  }

  xml(): string {
    const fmts = [...this.custom.entries()].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${x(code)}"/>`);
    return (
      XML_HEAD +
      `<styleSheet xmlns="${S}">` +
      (fmts.length ? `<numFmts count="${fmts.length}">${fmts.join('')}</numFmts>` : '') +
      `<fonts count="2"><font><sz val="11"/><color rgb="FF1F2328"/><name val="Aptos"/><family val="2"/></font>` +
      `<font><b/><sz val="11"/><color rgb="FF1F2328"/><name val="Aptos"/><family val="2"/></font></fonts>` +
      `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>` +
      `<fill><patternFill patternType="solid"><fgColor rgb="FFF1F3F5"/><bgColor indexed="64"/></patternFill></fill></fills>` +
      `<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border>` +
      `<border><left/><right/><top/><bottom style="medium"><color rgb="FF1F2328"/></bottom><diagonal/></border>` +
      `<border><left/><right/><top style="thin"><color rgb="FF1F2328"/></top><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `<dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>` +
      `</styleSheet>`
    );
  }
}

function autoWidth(s: Sheet, c: number): number {
  if (s.columns[c]!.width) return s.columns[c]!.width;
  let longest = s.columns[c]!.header.length + 2;
  for (const row of s.cells.slice(1, 400)) {
    const cell = row[c];
    if (!cell) continue;
    const len =
      cell.kind === 'string' ? cell.value.length :
      cell.kind === 'number' ? (s.columns[c]!.format === 'date' ? 10 : String(Math.round(cell.value * 100) / 100).length + 3) :
      cell.kind === 'formula' ? 12 : 5;
    longest = Math.max(longest, len);
  }
  return Math.max(8, Math.min(60, Math.ceil(longest * 1.1) + 1));
}

function writeXlsx(title: string, author: string, sheets: Sheet[]): Uint8Array {
  const styles = new StyleBook();
  const strings: string[] = [];
  const stringIndex = new Map<string, number>();
  const sst = (s: string): number => {
    let i = stringIndex.get(s);
    if (i === undefined) {
      i = strings.length;
      strings.push(s);
      stringIndex.set(s, i);
    }
    return i;
  };

  const sheetXml = sheets.map((s) => {
    const lastCol = column(s.columns.length - 1);
    const lastRow = s.cells.length;
    const cols = s.columns.map((_, c) => `<col min="${c + 1}" max="${c + 1}" width="${autoWidth(s, c)}" customWidth="1"/>`).join('');
    const rows = s.cells
      .map((row, r) => {
        const role = r === 0 ? 'header' : s.totalRow && r === s.cells.length - 1 ? 'total' : 'plain';
        const cells = row
          .map((cell, c) => {
            const ref = `${column(c)}${r + 1}`;
            const format = s.columns[c]!.format;
            const wrap = cell.kind === 'string' && cell.value.length > 60;
            const st = styles.xf(format, role, wrap);
            switch (cell.kind) {
              case 'empty':
                return role === 'plain' ? '' : `<c r="${ref}" s="${st}"/>`;
              case 'string':
                return `<c r="${ref}" s="${st}" t="s"><v>${sst(cell.value)}</v></c>`;
              case 'number':
                return `<c r="${ref}" s="${st}"><v>${cell.value}</v></c>`;
              case 'bool':
                return `<c r="${ref}" s="${st}" t="b"><v>${cell.value ? 1 : 0}</v></c>`;
              case 'formula': {
                const f = `<f>${x(cell.formula)}</f>`;
                if (typeof cell.value === 'number') return `<c r="${ref}" s="${st}">${f}<v>${cell.value}</v></c>`;
                if (typeof cell.value === 'boolean') return `<c r="${ref}" s="${st}" t="b">${f}<v>${cell.value ? 1 : 0}</v></c>`;
                if (typeof cell.value === 'string') return `<c r="${ref}" s="${st}" t="str">${f}<v>${x(cell.value)}</v></c>`;
                return `<c r="${ref}" s="${st}">${f}</c>`;
              }
            }
          })
          .join('');
        return `<row r="${r + 1}"${r === 0 ? ' ht="22" customHeight="1"' : ''}>${cells}</row>`;
      })
      .join('');
    return (
      XML_HEAD +
      `<worksheet xmlns="${S}" xmlns:r="${R}">` +
      `<dimension ref="A1:${lastCol}${lastRow}"/>` +
      `<sheetViews><sheetView workbookViewId="0"${sheets[0] === s ? ' tabSelected="1"' : ''}>` +
      `<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>` +
      `<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>` +
      `<sheetFormatPr defaultRowHeight="16"/>` +
      `<cols>${cols}</cols>` +
      `<sheetData>${rows}</sheetData>` +
      (lastRow > 1 ? `<autoFilter ref="A1:${lastCol}${s.totalRow ? lastRow - 1 : lastRow}"/>` : '') +
      `<pageMargins left="0.6" right="0.6" top="0.7" bottom="0.7" header="0.3" footer="0.3"/>` +
      `</worksheet>`
    );
  });

  const quoted = (name: string): string => `'${name.replace(/'/g, "''")}'`;
  const filters = sheets
    .map((s, i) => {
      if (s.cells.length < 2) return '';
      const last = s.totalRow ? s.cells.length - 1 : s.cells.length;
      return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${x(quoted(s.name))}!$A$1:$${column(s.columns.length - 1)}$${last}</definedName>`;
    })
    .join('');

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(
      XML_HEAD +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        `</Types>`,
    ),
    '_rels/.rels': strToU8(
      XML_HEAD +
        `<Relationships xmlns="${PR}">` +
        `<Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
        `</Relationships>`,
    ),
    'docProps/core.xml': strToU8(
      XML_HEAD +
        `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${x(title)}</dc:title><dc:creator>${x(author)}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
        `</cp:coreProperties>`,
    ),
    'xl/workbook.xml': strToU8(
      XML_HEAD +
        `<workbook xmlns="${S}" xmlns:r="${R}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
        sheets.map((s, i) => `<sheet name="${x(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        `</sheets>` +
        (filters ? `<definedNames>${filters}</definedNames>` : '') +
        `<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      XML_HEAD +
        `<Relationships xmlns="${PR}">` +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="${R}/styles" Target="styles.xml"/>` +
        `<Relationship Id="rId${sheets.length + 2}" Type="${R}/sharedStrings" Target="sharedStrings.xml"/>` +
        `</Relationships>`,
    ),
  };
  sheetXml.forEach((xmlText, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(xmlText);
  });
  // Written after the sheets, which is when every string and style is known.
  files['xl/styles.xml'] = strToU8(styles.xml());
  files['xl/sharedStrings.xml'] = strToU8(
    XML_HEAD +
      `<sst xmlns="${S}" count="${strings.length}" uniqueCount="${strings.length}">` +
      strings.map((s) => `<si><t xml:space="preserve">${x(s)}</t></si>`).join('') +
      `</sst>`,
  );
  return zipSync(files, { level: 6 });
}
