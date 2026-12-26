import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  cellText, COLUMN_TYPE_LABEL, COLUMN_TYPES, FILTER_OP_LABEL, FILTER_OPS, queryRows, TABLE_LIMITS,
  type CellValue, type ColumnType, type DataTable, type FilterOp, type TableAccess, type TableAccessMode, type TableColumn, type TableRow,
} from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { saveBytesAs } from '../../../lib/attachmentUrl.js';
import { colName } from '../../../lib/preview/officeNames.js';
import { nameWindow } from '../../apps.js';
import { filesChanged } from '../../filesAt.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Sure, WindowKeys, type MenuRow } from '../../parts.js';
import { showIn, type KeptTable, type ViewerId } from '../../openFile.js';
import { rightMenu } from '../../shell/Right.js';
import { Sheet } from '../../sheet.js';
import { whenChanged } from './look.js';

/** A small table agents keep up to date, as a sheet to type in. The service checks every value against its column. */
interface Detail {
  table: DataTable;
  rows: TableRow[];
  access: TableAccess[];
}
type Asking = { t: 'delete' } | { t: 'deleteColumn'; column: TableColumn } | { t: 'column' } | { t: 'rename'; column?: TableColumn } | { t: 'choices'; column: TableColumn };
const MODES: Record<'none' | TableAccessMode, string> = { none: 'No Access', read: 'Read', write: 'Read and Save' };
const NEXT: Record<'none' | TableAccessMode, TableAccessMode | null> = { none: 'read', read: 'write', write: null };

export function TableSheet({ win, table: kept, front }: { win: ViewerId; table: KeptTable; front: boolean }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [d, setD] = useState<Detail | null>(null);
  const [gone, setGone] = useState(false);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ column: string; direction: 'asc' | 'desc' } | null>(null);
  const [filter, setFilter] = useState<{ column: string; op: FilterOp; value: string } | null>(null);
  const [cell, setCell] = useState<{ row: string; column: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [info, setInfo] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const tableId = kept.tableId;

  const load = useCallback(async (): Promise<Detail | null> => {
    try {
      const got = await actions.transport.request('table.get', { tableId });
      setD(got);
      return got;
    } catch {
      setGone(true);
      return null;
    }
  }, [actions, tableId]);
  useEffect(() => void load(), [load]);
  useEffect(() => actions.listen('table.changed', (e) => (e.tableId === tableId || e.tableId === null) && void load()), [actions, load, tableId]);
  /* Its name is the window's, and it can be opened by a link that didn't know it. */
  const name = d?.table.name;
  useEffect(() => {
    if (!name || name === kept.name) return;
    nameWindow(win, name);
    showIn(win, { tableId, name });
  }, [name, kept.name, tableId, win]);

  const table = d?.table;
  const shown = useMemo(() => {
    if (!d) return [];
    const whole = filter && (filter.op === 'empty' || filter.op === 'not_empty' || filter.value.trim() !== '');
    try {
      return queryRows(d.table.columns, d.rows, { search: q, sort, filters: whole ? [filter] : [] }).rows;
    } catch {
      return d.rows;
    }
  }, [d, q, sort, filter]);
  const change = async <T,>(work: Promise<T | null>): Promise<T | null> => {
    const got = await work;
    if (got) {
      await load();
      filesChanged();
    }
    return got;
  };
  const addRow = async (): Promise<void> => {
    if (!(await change(actions.ask('table.addRows', { tableId, rows: [{}] })))) return;
    const last = (await load())?.rows.at(-1);
    const first = table?.columns[0];
    if (last && first) {
      setQ('');
      setFilter(null);
      setCell({ row: last.id, column: first.id });
      setEditing(true);
    }
  };
  const save = async (row: TableRow, column: TableColumn, next: unknown): Promise<void> => {
    const was = row.cells[column.id];
    if ((next === '' && (was === undefined || was === null)) || next === was || String(next) === cellText(was ?? null)) return;
    await change(actions.ask('table.updateRow', { tableId, rowId: row.id, cells: { [column.id]: next } }));
  };
  const bringIn = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    const got = await change(actions.ask('table.importCsv', { tableId, csv: await file.text(), addColumns: true }));
    if (got) actions.store.toast('info', `${got.added} ${got.added === 1 ? 'row' : 'rows'} added${got.addedColumns.length > 0 ? `, and new columns for ${got.addedColumns.join(', ')}` : ''}`);
  };
  const saveCsv = async (): Promise<void> => {
    const got = await actions.ask('table.exportCsv', { tableId });
    if (got && (await saveBytesAs(got.name, new TextEncoder().encode(got.csv), 'text/csv'))) actions.store.toast('info', `${got.name} saved to your own computer`);
  };
  const under = (e: React.MouseEvent, rows: MenuRow[]): void => {
    const r = e.currentTarget.getBoundingClientRect();
    rightMenu({ x: r.left, y: r.bottom + 4 }, rows);
  };
  const columnMenu = (c: TableColumn): MenuRow[] => [
    { label: 'Sort A to Z', on: sort?.column === c.id && sort.direction === 'asc', run: () => setSort({ column: c.id, direction: 'asc' }) },
    { label: 'Sort Z to A', on: sort?.column === c.id && sort.direction === 'desc', run: () => setSort({ column: c.id, direction: 'desc' }) },
    ...(sort?.column === c.id ? [{ label: 'As It Was Added', run: () => setSort(null) }] : []),
    { label: 'Show Only…', run: () => setFilter({ column: c.id, op: FILTER_OPS[0]!, value: '' }) },
    null,
    { label: 'Rename…', run: () => setAsking({ t: 'rename', column: c }) },
    ...(c.type === 'select' ? [{ label: 'Change the Choices…', run: () => setAsking({ t: 'choices', column: c }) }] : []),
    { label: 'Delete Column…', run: () => setAsking({ t: 'deleteColumn', column: c }) },
  ];

  const at = cell && d ? { row: shown.find((r) => r.id === cell.row), column: d.table.columns.findIndex((c) => c.id === cell.column) } : null;
  const onKeys = (e: React.KeyboardEvent): void => {
    if (!d || !at?.row || at.column < 0 || editing || (e.target as Element).closest('input')) return;
    const by = ({ ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], Tab: [0, e.shiftKey ? -1 : 1] } as Record<string, [number, number]>)[e.key];
    const column = d.table.columns[at.column]!;
    if (by) {
      e.preventDefault();
      e.stopPropagation();
      const row = shown[Math.max(0, Math.min(shown.length - 1, shown.indexOf(at.row) + by[0]))]!;
      const col = d.table.columns[Math.max(0, Math.min(d.table.columns.length - 1, at.column + by[1]))]!;
      setCell({ row: row.id, column: col.id });
      grid.current?.querySelector(`[data-cell="${row.id},${col.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      if (column.type === 'checkbox') void save(at.row, column, at.row.cells[column.id] !== true);
      else setEditing(true);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      void save(at.row, column, '');
    }
  };

  return (
    <div className={p('wfull vw k-sheet')}>
      <div className={p('mh vw-h')}>
        <WindowKeys />
        <span className={p('vw-ti')}>
          <G i="table" s={16} c="var(--t2)" />
          <span className={p('two')}>
            <b className={p('clip')}>{name ?? kept.name}</b>
            <small className={p('muted clip')}>Sheets · Made by Agents</small>
          </span>
        </span>
        <span className={p('grow')} />
        <label className={p('search')} style={{ width: 160 }}>
          <G i="search" s={14} />
          <input value={q} placeholder="Search" aria-label="Search this table" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
        </label>
        <Btn kind="ghost sm" disabled={!table || table.columns.length === 0} onClick={() => void addRow()}>
          <G i="plus" s={14} />
          <span className="fv-ask">Row</span>
        </Btn>
        <Btn kind="ghost sm" disabled={!table} onClick={() => setAsking({ t: 'column' })}>
          <G i="plus" s={14} />
          <span className="fv-ask">Column</span>
        </Btn>
        <span className={p('vw-sep')} />
        <Btn
          kind="ghost icon"
          aria-label="More"
          aria-haspopup="menu"
          onClick={(e) =>
            under(e, [
              { label: 'Rename…', run: () => setAsking({ t: 'rename' }) },
              { label: 'Add Rows from a CSV File…', run: () => chooser.current?.click() },
              { label: 'Save as a CSV File…', run: () => void saveCsv() },
              null,
              { label: 'Delete Table…', run: () => setAsking({ t: 'delete' }) },
            ])
          }
        >
          <G i="more" s={16} />
        </Btn>
        <Btn kind={info ? 'ghost icon on' : 'ghost icon'} aria-label="Details" aria-pressed={info} onClick={() => setInfo(!info)}>
          <G i="info" s={16} />
        </Btn>
      </div>
      <div className={p('vw-body')}>
        <div className={p('vw-main')}>
          {gone ? (
            <div className={p('vw-doc')}>
              <div className={p('fempty')}>
                <b>This table isn’t here any more</b>
                <span className={p('muted')}>It was deleted</span>
              </div>
            </div>
          ) : d ? (
            <div className={p('vw-sheet')}>
              <div className={p('vw-fx')}>
                {filter ? (
                  <>
                    <Pick label="Column" value={filter.column} options={d.table.columns.map((c) => [c.id, c.name] as const)} onPick={(column) => setFilter({ ...filter, column })} />
                    <Pick label="How" value={filter.op} options={FILTER_OPS.map((op) => [op, FILTER_OP_LABEL[op]] as const)} onPick={(op) => setFilter({ ...filter, op })} />
                    {filter.op === 'empty' || filter.op === 'not_empty' ? null : <input className="fv-in" autoFocus value={filter.value} aria-label="Value" onChange={(e) => setFilter({ ...filter, value: e.target.value })} />}
                    <button type="button" className={p('link')} onClick={() => setFilter(null)}>
                      Show All
                    </button>
                  </>
                ) : (
                  <>
                    <span className={p('mono muted')}>{at?.row && at.column >= 0 ? `${colName(at.column)}${shown.indexOf(at.row) + 2}` : 'A1'}</span>
                    <span className={p('clip')}>{at?.row && at.column >= 0 ? cellText(at.row.cells[d.table.columns[at.column]!.id] ?? null) : (d.table.columns[0]?.name ?? '')}</span>
                  </>
                )}
              </div>
              <div className={p('vw-grid')} ref={grid} tabIndex={0} role="group" aria-label={d.table.name} onKeyDown={onKeys} {...(front ? {} : { 'data-back': '' })}>
                <table>
                  <thead>
                    <tr>
                      <th />
                      {d.table.columns.map((c, i) => (
                        <th key={c.id}>{colName(i)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className={p('rn')}>1</td>
                      {d.table.columns.map((c) => (
                        <td key={c.id} className={p('hd')}>
                          <button type="button" className="fv-hd" aria-haspopup="menu" title={COLUMN_TYPE_LABEL[c.type]} onClick={(e) => under(e, columnMenu(c))}>
                            <span className={p('clip')}>{c.name}</span>
                            {sort?.column === c.id ? <G d={sort.direction === 'asc' ? 'M12 19V6M7 11l5-5 5 5' : 'M12 5v13M7 13l5 5 5-5'} s={11} /> : null}
                          </button>
                        </td>
                      ))}
                    </tr>
                    {shown.slice(0, 2000).map((r, i) => (
                      <tr key={r.id}>
                        <td
                          className={p('rn')}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            rightMenu({ x: e.clientX, y: e.clientY }, [{ label: 'Delete Row', run: () => void deleteRow(r) }]);
                          }}
                        >
                          {i + 2}
                        </td>
                        {d.table.columns.map((c) => {
                          const on = cell?.row === r.id && cell.column === c.id;
                          const v = r.cells[c.id];
                          return (
                            <td
                              key={c.id}
                              data-cell={`${r.id},${c.id}`}
                              data-at={on || undefined}
                              className={c.type === 'number' ? p('num r') : undefined}
                              onClick={() => {
                                setCell({ row: r.id, column: c.id });
                                setEditing(false);
                                if (c.type === 'checkbox') void save(r, c, v !== true);
                              }}
                              onDoubleClick={() => c.type !== 'checkbox' && setEditing(true)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setCell({ row: r.id, column: c.id });
                                rightMenu({ x: e.clientX, y: e.clientY }, [{ label: 'Show Only Rows Like This', disabled: v === undefined || v === null || v === '', run: () => setFilter({ column: c.id, op: FILTER_OPS[0]!, value: cellText(v ?? null) }) }, null, { label: 'Delete Row', run: () => void deleteRow(r) }]);
                              }}
                            >
                              {on && editing ? (
                                <Editor
                                  column={c}
                                  value={v}
                                  onDone={(next) => {
                                    setEditing(false);
                                    if (next !== null) void save(r, c, next);
                                    setTimeout(() => grid.current?.focus({ preventScroll: true }));
                                  }}
                                />
                              ) : c.type === 'checkbox' ? (
                                v === true ? (
                                  <G i="check" s={14} />
                                ) : null
                              ) : (
                                cellText(v ?? null)
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    {Array.from({ length: Math.max(6, 24 - shown.length) }, (_, i) => (
                      <tr key={`e${i}`} onDoubleClick={() => i === 0 && void addRow()}>
                        <td className={p('rn')}>{shown.length + i + 2}</td>
                        {d.table.columns.map((c) => (
                          <td key={c.id} />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={p('vw-tabs')}>
                <button type="button" className={p('on')}>
                  {d.table.name}
                </button>
                <small className={p('muted')} style={{ marginLeft: 'auto' }}>
                  {shown.length === d.rows.length ? `${d.rows.length.toLocaleString()} ${d.rows.length === 1 ? 'row' : 'rows'}` : `${shown.length} of ${d.rows.length} rows`}
                </small>
              </div>
            </div>
          ) : null}
        </div>
        {info && d ? (
          <aside className={p('vw-info')} aria-label="Details">
            <b>Details</b>
            {(
              [
                ['Kind', 'Table'],
                ['Size', `${d.table.rowCount} rows, ${d.table.columns.length} columns`],
                ['Made by', d.table.createdBy === 'person' ? 'You' : d.table.createdBy],
                ['When', whenChanged(d.table.updatedAt)],
                ...(d.table.description ? ([['For', d.table.description]] as [string, string][]) : []),
              ] as [string, string][]
            ).map(([a, b]) => (
              <div key={a} className={p('st-kv')}>
                <span className={p('muted')}>{a}</span>
                <span>{b}</span>
              </div>
            ))}
            <b style={{ marginTop: 12 }}>Agents Who Can Use It · Click to Change</b>
            {state.bots
              .filter((b) => !b.archived)
              .map((b) => {
                const mode = d.access.find((a) => a.botId === b.id)?.mode ?? 'none';
                return (
                  <button key={b.id} type="button" className={p('facc')} onClick={() => void change(actions.ask('table.setAccess', { tableId, botId: b.id, mode: NEXT[mode] }))}>
                    <BotSigil id={b.id} name={b.name} size={20} />
                    <span className={p('grow')} style={{ textAlign: 'left' }}>
                      {b.name}
                    </span>
                    <span className={p('sm')} style={{ color: mode === 'none' ? 'var(--t3)' : 'var(--t2)' }}>
                      {MODES[mode]}
                    </span>
                  </button>
                );
              })}
            <small className={p('muted')} style={{ marginTop: 8 }}>
              Up to {TABLE_LIMITS.rowsPerTable.toLocaleString()} rows and {TABLE_LIMITS.columns} columns. It stays on this computer
            </small>
          </aside>
        ) : null}
      </div>
      <input ref={chooser} type="file" accept=".csv,text/csv" hidden onChange={(e) => (void bringIn(e.target.files?.[0]), (e.target.value = ''))} />
      {asking?.t === 'delete' && table ? (
        <Sure title={`Delete ${table.name}?`} yes="Delete" onClose={() => setAsking(null)} onYes={() => (setAsking(null), void actions.ask('table.remove', { tableId }).then((ok) => ok && (filesChanged(), setGone(true), setD(null))))}>
          Its {table.rowCount.toLocaleString()} {table.rowCount === 1 ? 'row goes' : 'rows go'} too. You can’t get them back after this
        </Sure>
      ) : asking?.t === 'deleteColumn' ? (
        <Sure title={`Delete the ${asking.column.name} Column?`} yes="Delete" onClose={() => setAsking(null)} onYes={() => (setAsking(null), void change(actions.ask('table.removeColumn', { tableId, columnId: asking.column.id })))}>
          What is in it goes too. You can’t get it back after this
        </Sure>
      ) : asking && asking.t !== 'delete' && table ? (
        <Ask
          asking={asking}
          name={table.name}
          onClose={() => setAsking(null)}
          onSave={(value, type) => {
            setAsking(null);
            if (asking.t === 'column') return void change(actions.ask('table.addColumn', { tableId, name: value, type }));
            if (asking.t === 'choices') return void change(actions.ask('table.updateColumn', { tableId, columnId: asking.column.id, options: value.split(',').map((x) => x.trim()).filter(Boolean) }));
            if (asking.column) return void change(actions.ask('table.updateColumn', { tableId, columnId: asking.column.id, name: value }));
            void change(actions.ask('table.update', { tableId, name: value }));
          }}
        />
      ) : null}
    </div>
  );

  async function deleteRow(r: TableRow): Promise<void> {
    if (!(await change(actions.ask('table.removeRows', { tableId, rowIds: [r.id] })))) return;
    actions.store.toast('info', 'Row deleted', { label: 'Undo', run: () => void change(actions.ask('table.addRows', { tableId, rows: [Object.fromEntries((d?.table.columns ?? []).map((c) => [c.name, r.cells[c.id] ?? null]))] })) });
  }
}

/** One value, typed. Enter keeps it, Escape doesn't. */
function Editor({ column, value, onDone }: { column: TableColumn; value: CellValue | undefined; onDone: (next: string | null) => void }): JSX.Element {
  const [v, setV] = useState(cellText(value ?? null));
  const done = useRef(false);
  const end = (keep: boolean): void => {
    if (done.current) return;
    done.current = true;
    onDone(keep ? v : null);
  };
  if (column.type === 'select') return <Pick label={column.name} value={v} options={[['', 'Nothing'], ...column.options.map((o) => [o, o] as const)]} onPick={(next) => ((done.current = true), onDone(next))} />;
  return (
    <input
      className="fv-cellin"
      autoFocus
      type={column.type === 'date' ? 'date' : 'text'}
      inputMode={column.type === 'number' ? 'decimal' : undefined}
      aria-label={column.name}
      value={v}
      maxLength={TABLE_LIMITS.cellChars}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => end(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') end(true);
        if (e.key === 'Escape') end(false);
      }}
    />
  );
}

function Ask({ asking, name, onSave, onClose }: { asking: Exclude<Asking, { t: 'delete' | 'deleteColumn' }>; name: string; onSave: (value: string, type: ColumnType) => void; onClose: () => void }): JSX.Element {
  const [v, setV] = useState(asking.t === 'column' ? '' : asking.t === 'choices' ? asking.column.options.join(', ') : (asking.column?.name ?? name));
  const [type, setType] = useState<ColumnType>('text');
  const title = asking.t === 'column' ? 'Add a Column' : asking.t === 'choices' ? `Choices for ${asking.column.name}` : asking.column ? 'Rename Column' : 'Rename Table';
  return (
    <Sheet
      title={title}
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={!v.trim() && asking.t !== 'choices'} onClick={() => onSave(v.trim(), type)}>
            {asking.t === 'column' ? 'Add' : 'Save'}
          </Btn>
        </>
      }
    >
      <label className={p('fld')}>
        <span>{asking.t === 'choices' ? 'Separated by commas' : 'Name'}</span>
        <input autoFocus value={v} maxLength={asking.t === 'choices' ? 2000 : TABLE_LIMITS.nameChars} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && v.trim() && onSave(v.trim(), type)} />
      </label>
      {asking.t === 'column' ? (
        <label className={p('fld')}>
          <span>What goes in it</span>
          <Pick label="What goes in it" value={type} options={COLUMN_TYPES.map((t) => [t, COLUMN_TYPE_LABEL[t]] as const)} onPick={setType} />
        </label>
      ) : null}
    </Sheet>
  );
}
