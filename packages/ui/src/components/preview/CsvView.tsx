import { useMemo, useState } from 'react';
import { isNumericColumn, parseTable, sortRows } from '../../lib/preview/csv.js';

/**
 * A CSV or TSV as a table: sticky header, numbers right-aligned, click a
 * heading to sort (again to reverse, a third time to put it back).
 */
export function CsvView({
  text,
  name,
  maxRows,
  compact = false,
}: {
  text: string;
  name: string;
  /** The thread's inline preview shows the first few rows. */
  maxRows?: number;
  compact?: boolean;
}): JSX.Element {
  const table = useMemo(() => parseTable(text, name, compact ? (maxRows ?? 8) : 50_000), [text, name, compact, maxRows]);
  const width = Math.max(table.header.length, ...table.rows.map((r) => r.length), 0);
  const numeric = useMemo(
    () => Array.from({ length: width }, (_, c) => isNumericColumn(table.rows, c)),
    [table, width],
  );
  const [sort, setSort] = useState<{ col: number; dir: 'asc' | 'desc' } | null>(null);
  const rows = useMemo(() => (sort ? sortRows(table.rows, sort.col, sort.dir) : table.rows), [table, sort]);
  const totalRows = compact ? countRows(text) : table.rows.length;

  if (width === 0) return <p className="artv__handoff">This file is empty.</p>;

  const cycle = (col: number): void =>
    setSort((s) => (!s || s.col !== col ? { col, dir: 'asc' } : s.dir === 'asc' ? { col, dir: 'desc' } : null));

  return (
    <div className={`table-view${compact ? ' table-view--compact' : ''}`}>
      <div className="table-view__scroll">
        <table className="table-view__table">
          <thead>
            <tr>
              {compact ? null : <th className="table-view__rownum" aria-hidden="true" />}
              {Array.from({ length: width }, (_, c) => {
                const on = sort?.col === c;
                return (
                  <th
                    key={c}
                    className={numeric[c] ? 'is-num' : undefined}
                    aria-sort={on ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  >
                    {compact ? (
                      table.header[c] ?? ''
                    ) : (
                      <button type="button" className="table-view__sort" onClick={() => cycle(c)}>
                        <span>{table.header[c] ?? ''}</span>
                        <span className="table-view__arrow" aria-hidden="true">
                          {on ? (sort!.dir === 'asc' ? '↑' : '↓') : ''}
                        </span>
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {compact ? null : <td className="table-view__rownum">{i + 1}</td>}
                {Array.from({ length: width }, (_, c) => (
                  <td key={c} className={numeric[c] ? 'is-num' : undefined}>
                    {r[c] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-view__foot">
        {totalRows.toLocaleString()} {totalRows === 1 ? 'row' : 'rows'} · {width} {width === 1 ? 'column' : 'columns'}
        {table.truncated && !compact ? ' · showing the first 50,000' : ''}
      </div>
    </div>
  );
}

/** Data rows in a CSV without parsing all of it: newlines outside quotes, less the header. */
function countRows(text: string): number {
  let rows = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    if (ch === 34) quoted = !quoted;
    else if (ch === 10 && !quoted) rows += 1;
  }
  if (text.length && text.charCodeAt(text.length - 1) !== 10) rows += 1;
  return Math.max(0, rows - 1);
}
