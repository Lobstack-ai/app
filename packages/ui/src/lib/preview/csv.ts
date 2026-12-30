/**
 * CSV and TSV, parsed the way spreadsheets write them (RFC 4180, loosely).
 *
 * Quoted fields may hold the delimiter, doubled quotes and line breaks; a
 * byte-order mark is dropped; CRLF and LF both end a row; a trailing newline
 * does not make an empty last row. Nothing here is clever about types --
 * every cell is a string, and sorting decides per column whether the column
 * is numeric.
 */

export interface Table {
  header: string[];
  rows: string[][];
  /** Rows not parsed because the preview stopped at `maxRows`. */
  truncated: boolean;
}

export function guessDelimiter(sample: string, name = ''): string {
  if (/\.(tsv|tab)$/i.test(name)) return '\t';
  const line = sample.split(/\r?\n/, 1)[0] ?? '';
  const counts: Array<[string, number]> = [',', '\t', ';', '|'].map((d) => [d, line.split(d).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

export function parseCsv(text: string, delimiter = ',', maxRows = Infinity): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const n = src.length;

  const endRow = (): void => {
    row.push(field);
    field = '';
    rows.push(row);
    row = [];
  };

  while (i < n) {
    const ch = src[i]!;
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
    if (ch === delimiter) {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRow();
      if (rows.length >= maxRows) return rows;
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  /* The last row, unless the file simply ended with a newline. */
  if (field !== '' || row.length > 0) endRow();
  return rows;
}

/** Parse into a header and body, the first row being the header. */
export function parseTable(text: string, name = '', maxRows = 50_000): Table {
  const delimiter = guessDelimiter(text.slice(0, 4096), name);
  const all = parseCsv(text, delimiter, maxRows + 1);
  const header = all[0] ?? [];
  const body = all.slice(1, maxRows + 1);
  return { header, rows: body, truncated: all.length > maxRows };
}

const NUMERIC = /^\s*[-+]?(?:[$€£¥]\s?)?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?%?\s*$/;

function toNumber(s: string): number | null {
  if (!s.trim() || !NUMERIC.test(s) || !/\d/.test(s)) return null;
  const n = Number(s.replace(/[\s,$€£¥%]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** Is a column numeric: every non-empty cell parses as a number. */
export function isNumericColumn(rows: string[][], col: number): boolean {
  let seen = 0;
  for (const r of rows) {
    const v = r[col] ?? '';
    if (!v.trim()) continue;
    if (toNumber(v) === null) return false;
    seen += 1;
  }
  return seen > 0;
}

/** A sorted copy. Numbers compare as numbers; blanks sort last either way. */
export function sortRows(rows: string[][], col: number, dir: 'asc' | 'desc'): string[][] {
  const numeric = isNumericColumn(rows, col);
  const sign = dir === 'asc' ? 1 : -1;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => {
      const x = a.r[col] ?? '';
      const y = b.r[col] ?? '';
      if (!x.trim() && !y.trim()) return a.i - b.i;
      if (!x.trim()) return 1;
      if (!y.trim()) return -1;
      const c = numeric ? (toNumber(x)! - toNumber(y)!) : collator.compare(x, y);
      return c === 0 ? a.i - b.i : c * sign;
    })
    .map(({ r }) => r);
}
