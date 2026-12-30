import { useState } from 'react';
import type { Sheet } from '../../lib/preview/ooxml.js';
import { colName } from '../../lib/preview/officeNames.js';

/**
 * A workbook: one tab per sheet, a grid with the column letters and row
 * numbers a spreadsheet person expects, numbers right-aligned as formatted.
 */
export function SheetView({ sheets }: { sheets: Sheet[] }): JSX.Element {
  const [at, setAt] = useState(0);
  const sheet = sheets[Math.min(at, sheets.length - 1)];
  if (!sheet) return <p className="artv__handoff">This workbook has no sheets.</p>;
  const width = Math.max(sheet.width, 1);
  const rows = sheet.rows.length;

  return (
    <div className="table-view table-view--sheet">
      {sheets.length > 1 ? (
        <div className="sheet-tabs" role="tablist" aria-label="Sheets">
          {sheets.map((s, i) => (
            <button
              key={`${s.name}-${i}`}
              type="button"
              role="tab"
              aria-selected={i === at}
              className={`sheet-tabs__tab${i === at ? ' is-on' : ''}`}
              onClick={() => setAt(i)}
            >
              {s.name}
            </button>
          ))}
        </div>
      ) : null}
      <div className="table-view__scroll">
        <table className="table-view__table">
          <thead>
            <tr>
              <th className="table-view__rownum" aria-hidden="true" />
              {Array.from({ length: width }, (_, c) => (
                <th key={c} className="table-view__col">
                  {colName(c)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.rows.map((r, i) => (
              <tr key={i}>
                <td className="table-view__rownum">{i + 1}</td>
                {Array.from({ length: width }, (_, c) => {
                  const cell = r[c];
                  return (
                    <td key={c} className={cell?.num ? 'is-num' : undefined}>
                      {cell?.text ?? ''}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-view__foot">
        {sheet.name} · {rows.toLocaleString()} {rows === 1 ? 'row' : 'rows'} · {width} {width === 1 ? 'column' : 'columns'}
        {sheet.truncated ? ' · showing the first 5,000 rows' : ''}
      </div>
    </div>
  );
}
