import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  COLUMN_TYPES,
  COLUMN_TYPE_LABEL,
  FILTER_OPS,
  FILTER_OP_LABEL,
  TABLE_LIMITS,
  cellText,
  queryRows,
} from '@harness/core';
import type {
  CellValue,
  ColumnType,
  DataTable,
  FilterOp,
  Id,
  TableAccess,
  TableColumn,
  TableRow,
  TableSummary,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatRelative } from '../lib/format.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { Select, type SelectOption } from '../components/Select.js';
import { OverflowMenu } from '../components/Menu.js';
import { EmptyState } from '../components/EmptyState.js';
import { AccessSelect } from '../components/TableAccess.js';
import { Check, Grid, Plus, Search, Trash } from '../components/Icon.js';
import './views.css';
import './tables.css';

/**
 * Tables: small lists a workspace keeps, that its bots can read and keep up
 * to date between runs -- leads, tickets, a client's deliverables.
 *
 * A person makes one here (or a bot does, with `create_table`), edits it like
 * a spreadsheet, and decides which bots may read it and which may change it.
 * Every value is checked against its column's type by the daemon, so a grid
 * edit, a CSV import and a bot all meet the same rules; a refusal comes back
 * in words and is shown as a toast.
 */

const TYPE_OPTIONS: Array<SelectOption<ColumnType>> = COLUMN_TYPES.map((t) => ({ value: t, label: COLUMN_TYPE_LABEL[t] }));
const OP_OPTIONS: Array<SelectOption<FilterOp>> = FILTER_OPS.map((op) => ({ value: op, label: FILTER_OP_LABEL[op] }));

interface Detail {
  table: DataTable;
  rows: TableRow[];
  access: TableAccess[];
}

/**
 * Tables, as a collection in Library (it was a page under Activity; tables are
 * things agents keep, like documents). `asked` opens one table.
 */
export function Tables({ asked }: { asked?: Id }): JSX.Element {
  const actions = useActions();
  const [list, setList] = useState<TableSummary[] | null>(null);
  const [selected, setSelected] = useState<Id | null>(asked ?? null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [creating, setCreating] = useState(false);
  // A link to one table (an agent's "open the Leads table") while the collection is already open.
  useEffect(() => {
    if (asked) setSelected(asked);
  }, [asked]);

  const loadList = useCallback(async () => {
    const got = await actions.ask('table.list', {});
    if (got) setList(got);
  }, [actions]);

  const loadDetail = useCallback(
    async (id: Id) => {
      const got = await actions.ask('table.get', { tableId: id });
      if (got) setDetail(got);
    },
    [actions],
  );

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Pick the first table once the list arrives, and forget a removed one.
  useEffect(() => {
    if (!list) return;
    if (selected && list.some((t) => t.id === selected)) return;
    setSelected(list[0]?.id ?? null);
    if (list.length === 0) setDetail(null);
  }, [list, selected]);

  useEffect(() => {
    if (selected) void loadDetail(selected);
  }, [selected, loadDetail]);

  // A bot adding a row, or another window renaming a column, shows up here.
  useEffect(
    () =>
      actions.listen('table.changed', ({ tableId }) => {
        void loadList();
        if (selected && (tableId === selected || tableId === null)) void loadDetail(selected);
      }),
    [actions, loadList, loadDetail, selected],
  );

  const refresh = useCallback(async () => {
    await loadList();
    if (selected) await loadDetail(selected);
  }, [loadList, loadDetail, selected]);

  return (
      <div className="lib-tables">
        <p className="lib-tables__note">
          Small lists your agents can read and keep up to date between runs: leads, tickets, a client&rsquo;s
          deliverables.
        </p>
        {list === null ? (
          <p className="empty__note">Reading your tables…</p>
        ) : list.length === 0 && !creating ? (
          <EmptyState
            glyph={<Grid />}
            title="No tables yet."
            note="Make one here and share it with an agent, or ask an agent to make one. Each column has a type, so a date stays a date and a choice stays one of its choices."
            action={
              <button type="button" className="btn btn--primary" onClick={() => setCreating(true)}>
                <Plus />
                New table
              </button>
            }
          />
        ) : (
          <div className="tables">
            <nav className="tables__list" aria-label="Tables">
              <div className="tables__list-head">
                <span className="sect-title">Tables</span>
                <button
                  type="button"
                  className="tables__add"
                  aria-label="New table"
                  title="New table"
                  onClick={() => setCreating(true)}
                >
                  <Plus />
                </button>
              </div>
              {creating ? (
                <NewTable
                  onDone={(made) => {
                    setCreating(false);
                    if (made) {
                      setSelected(made.id);
                      void loadList();
                    }
                  }}
                />
              ) : null}
              <ul>
                {list.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      className={`tables__item${t.id === selected ? ' is-active' : ''}`}
                      aria-current={t.id === selected ? 'true' : undefined}
                      onClick={() => setSelected(t.id)}
                    >
                      <span className="tables__item-name">{t.name}</span>
                      <span className="tables__item-meta">
                        {t.rowCount} row{t.rowCount === 1 ? '' : 's'}
                        {t.access.length > 0 ? ` · ${t.access.length} agent${t.access.length === 1 ? '' : 's'}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="hint tables__local">
                Tables stay in this workspace on this computer. They are not sent when you share the workspace.
              </p>
            </nav>

            <div className="tables__main">
              {detail && detail.table.id === selected ? (
                <TableView detail={detail} refresh={refresh} />
              ) : selected ? (
                <p className="empty__note">Opening the table…</p>
              ) : null}
            </div>
          </div>
        )}
      </div>
  );
}

/* ------------------------------------------------------------------ */
/* New table                                                           */
/* ------------------------------------------------------------------ */

function NewTable({ onDone }: { onDone: (made: DataTable | null) => void }): JSX.Element {
  const actions = useActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(): Promise<void> {
    if (!name.trim()) return;
    setBusy(true);
    // One text column to start, so there is somewhere to type straight away.
    const made = await actions.ask('table.create', { name, columns: [{ name: 'Name', type: 'text' }] });
    setBusy(false);
    if (made) onDone(made);
  }

  return (
    <form
      className="tables__new"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <input
        className="field"
        autoFocus
        placeholder="Leads, Tickets, Deliverables…"
        aria-label="New table name"
        value={name}
        maxLength={TABLE_LIMITS.nameChars}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onDone(null);
        }}
      />
      <div className="row-gap">
        <button type="submit" className="btn btn--sm btn--primary" disabled={busy || !name.trim()}>
          Create
        </button>
        <button type="button" className="btn btn--sm btn--quiet" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* One table                                                           */
/* ------------------------------------------------------------------ */

interface Editing {
  rowId: Id;
  columnId: Id;
}

function TableView({ detail, refresh }: { detail: Detail; refresh: () => Promise<void> }): JSX.Element {
  const actions = useActions();
  const { table, rows } = detail;
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ column: Id; direction: 'asc' | 'desc' } | null>(null);
  const [filter, setFilter] = useState<{ column: Id; op: FilterOp; value: string } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [panel, setPanel] = useState<'column' | 'access' | null>(null);
  const [renaming, setRenaming] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // A column that no longer exists must not keep sorting or filtering.
  useEffect(() => {
    if (sort && !table.columns.some((c) => c.id === sort.column)) setSort(null);
    if (filter && !table.columns.some((c) => c.id === filter.column)) setFilter(null);
  }, [table.columns, sort, filter]);

  const shown = useMemo(() => {
    const needsValue = filter && filter.op !== 'empty' && filter.op !== 'not_empty';
    const filters = filter && (!needsValue || filter.value.trim()) ? [filter] : [];
    try {
      return queryRows(table.columns, rows, { search, sort, filters }).rows;
    } catch {
      return rows;
    }
  }, [table.columns, rows, search, sort, filter]);

  async function addRow(): Promise<void> {
    const got = await actions.ask('table.addRows', { tableId: table.id, rows: [{}] });
    if (!got) return;
    await refresh();
    const fresh = await actions.ask('table.get', { tableId: table.id });
    const last = fresh?.rows.at(-1);
    const first = table.columns[0];
    if (last && first) setEditing({ rowId: last.id, columnId: first.id });
  }

  async function importFile(file: File | undefined): Promise<void> {
    if (!file) return;
    const csv = await file.text();
    const got = await actions.ask('table.importCsv', { tableId: table.id, csv, addColumns: true });
    if (fileInput.current) fileInput.current.value = '';
    if (!got) return;
    actions.store.toast(
      'info',
      `Imported ${got.added} row${got.added === 1 ? '' : 's'} into ${table.name}.` +
        (got.addedColumns.length ? ` Added ${got.addedColumns.map((c) => `"${c}"`).join(', ')} as text columns.` : ''),
    );
    await refresh();
  }

  async function exportFile(): Promise<void> {
    const got = await actions.ask('table.exportCsv', { tableId: table.id });
    if (got) await saveBytesAs(got.name, new TextEncoder().encode(got.csv), 'text/csv');
  }

  return (
    <section className="tbl">
      <div className="tbl__head">
        <div className="tbl__title-wrap">
          {renaming ? (
            <RenameField
              value={table.name}
              label="Table name"
              onDone={async (next) => {
                setRenaming(false);
                if (next && next !== table.name) {
                  if (await actions.ask('table.update', { tableId: table.id, name: next })) await refresh();
                }
              }}
            />
          ) : (
            <h2 className="tbl__title">{table.name}</h2>
          )}
          <p className="tbl__meta">
            {table.rowCount} row{table.rowCount === 1 ? '' : 's'} · {table.columns.length} column
            {table.columns.length === 1 ? '' : 's'} · made by {table.createdBy === 'person' ? 'a person' : table.createdBy},{' '}
            {formatRelative(table.createdAt)}
            {table.description ? ` · ${table.description}` : ''}
          </p>
        </div>
        <OverflowMenu
          label="Table actions"
          items={[
            { label: 'Rename', onSelect: () => setRenaming(true) },
            { label: 'Export CSV', onSelect: () => void exportFile() },
            {
              label: 'Delete table',
              danger: true,
              onSelect: () => {
                if (!globalThis.confirm?.(`Delete "${table.name}" and its ${table.rowCount} rows? This cannot be undone.`)) return;
                void actions.ask('table.remove', { tableId: table.id }).then(() => refresh());
              },
            },
          ]}
        />
      </div>

      <div className="tbl__bar">
        <label className="tbl__search">
          <Search />
          <input
            className="field field--bare"
            placeholder="Search"
            aria-label="Search this table"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <FilterControl columns={table.columns} filter={filter} setFilter={setFilter} />
        <span className="tbl__spacer" />
        <button type="button" className="btn btn--sm" onClick={() => void addRow()} disabled={table.columns.length === 0}>
          <Plus />
          Row
        </button>
        <button
          type="button"
          className={`btn btn--sm${panel === 'column' ? ' is-on' : ''}`}
          onClick={() => setPanel(panel === 'column' ? null : 'column')}
          aria-expanded={panel === 'column'}
        >
          <Plus />
          Column
        </button>
        <button type="button" className="btn btn--sm" onClick={() => fileInput.current?.click()}>
          Import CSV
        </button>
        <button type="button" className="btn btn--sm" onClick={() => void exportFile()}>
          Export CSV
        </button>
        <button
          type="button"
          className={`btn btn--sm${panel === 'access' ? ' is-on' : ''}`}
          onClick={() => setPanel(panel === 'access' ? null : 'access')}
          aria-expanded={panel === 'access'}
        >
          Agents · {detail.access.length}
        </button>
        <input ref={fileInput} type="file" accept=".csv,text/csv" hidden onChange={(e) => void importFile(e.target.files?.[0])} />
      </div>

      {panel === 'column' ? (
        <AddColumn
          tableId={table.id}
          onDone={async (added) => {
            setPanel(null);
            if (added) await refresh();
          }}
        />
      ) : null}
      {panel === 'access' ? <AccessPanel tableId={table.id} access={detail.access} onChange={refresh} /> : null}

      {table.columns.length === 0 ? (
        <p className="empty__note">No columns yet. Add one, or import a CSV whose first line names them.</p>
      ) : (
        <div className="tbl__scroll">
          <table className="grid">
            <thead>
              <tr>
                {table.columns.map((c) => (
                  <HeaderCell
                    key={c.id}
                    tableId={table.id}
                    column={c}
                    sort={sort?.column === c.id ? sort.direction : null}
                    onSort={() =>
                      setSort((s) =>
                        s?.column !== c.id
                          ? { column: c.id, direction: 'asc' }
                          : s.direction === 'asc'
                            ? { column: c.id, direction: 'desc' }
                            : null,
                      )
                    }
                    refresh={refresh}
                  />
                ))}
                <th className="grid__end" aria-label="Row actions" />
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.id}>
                  {table.columns.map((c) => (
                    <Cell
                      key={c.id}
                      tableId={table.id}
                      row={row}
                      column={c}
                      editing={editing?.rowId === row.id && editing.columnId === c.id}
                      startEdit={() => setEditing({ rowId: row.id, columnId: c.id })}
                      stopEdit={() => setEditing(null)}
                      refresh={refresh}
                    />
                  ))}
                  <td className="grid__end">
                    <button
                      type="button"
                      className="grid__del"
                      aria-label="Delete row"
                      title="Delete row"
                      onClick={() =>
                        void actions.ask('table.removeRows', { tableId: table.id, rowIds: [row.id] }).then(() => refresh())
                      }
                    >
                      <Trash size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="grid__empty">No rows yet. Add one, or import a CSV.</p> : null}
          {rows.length > 0 && shown.length === 0 ? <p className="grid__empty">No rows match.</p> : null}
        </div>
      )}
      <p className="hint">
        Click a cell to change it. Up to {TABLE_LIMITS.rowsPerTable.toLocaleString()} rows and {TABLE_LIMITS.columns}{' '}
        columns; a cell holds up to {TABLE_LIMITS.cellChars.toLocaleString()} characters.
      </p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Header, cells, filter                                               */
/* ------------------------------------------------------------------ */

function RenameField({
  value,
  label,
  onDone,
}: {
  value: string;
  label: string;
  onDone: (next: string | null) => void | Promise<void>;
}): JSX.Element {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="field tbl__rename"
      autoFocus
      aria-label={label}
      value={draft}
      maxLength={TABLE_LIMITS.nameChars}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void onDone(draft.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') void onDone(null);
      }}
    />
  );
}

function HeaderCell({
  tableId,
  column,
  sort,
  onSort,
  refresh,
}: {
  tableId: Id;
  column: TableColumn;
  sort: 'asc' | 'desc' | null;
  onSort: () => void;
  refresh: () => Promise<void>;
}): JSX.Element {
  const actions = useActions();
  const [mode, setMode] = useState<'rename' | 'choices' | null>(null);

  return (
    <th className={`grid__th grid__th--${column.type}`} aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}>
      {mode === 'rename' ? (
        <RenameField
          value={column.name}
          label="Column name"
          onDone={async (next) => {
            setMode(null);
            if (next && next !== column.name) {
              if (await actions.ask('table.updateColumn', { tableId, columnId: column.id, name: next })) await refresh();
            }
          }}
        />
      ) : mode === 'choices' ? (
        <RenameField
          value={column.options.join(', ')}
          label="Choices, separated by commas"
          onDone={async (next) => {
            setMode(null);
            if (next === null) return;
            const options = next.split(',').map((o) => o.trim()).filter(Boolean);
            if (await actions.ask('table.updateColumn', { tableId, columnId: column.id, options })) await refresh();
          }}
        />
      ) : (
        <div className="grid__th-row">
          <button type="button" className="grid__sort" onClick={onSort} title={`Sort by ${column.name}`}>
            <span className="grid__th-name">{column.name}</span>
            <span className="grid__th-type">{COLUMN_TYPE_LABEL[column.type]}</span>
            {sort ? <span className="grid__arrow">{sort === 'asc' ? '↑' : '↓'}</span> : null}
          </button>
          <OverflowMenu
            label={`${column.name} column`}
            items={[
              { label: 'Rename', onSelect: () => setMode('rename') },
              ...(column.type === 'select' ? [{ label: 'Edit choices', onSelect: () => setMode('choices') }] : []),
              {
                label: 'Delete column',
                danger: true,
                onSelect: () =>
                  void actions.ask('table.removeColumn', { tableId, columnId: column.id }).then((ok) => ok && refresh()),
              },
            ]}
          />
        </div>
      )}
    </th>
  );
}

function CellShow({ column, value }: { column: TableColumn; value: CellValue | undefined }): JSX.Element {
  if (value === undefined || value === null || value === '') return <span className="grid__blank" />;
  switch (column.type) {
    case 'checkbox':
      return value ? (
        <span className="grid__check is-on">
          <Check size={12} />
        </span>
      ) : (
        <span className="grid__check" />
      );
    case 'select':
      return <span className="chip grid__choice">{String(value)}</span>;
    case 'url':
    case 'email':
      return <span className="grid__link">{String(value)}</span>;
    default:
      return <span>{cellText(value)}</span>;
  }
}

function Cell({
  tableId,
  row,
  column,
  editing,
  startEdit,
  stopEdit,
  refresh,
}: {
  tableId: Id;
  row: TableRow;
  column: TableColumn;
  editing: boolean;
  startEdit: () => void;
  stopEdit: () => void;
  refresh: () => Promise<void>;
}): JSX.Element {
  const actions = useActions();
  const value = row.cells[column.id];

  async function save(next: unknown): Promise<void> {
    stopEdit();
    const same = (next === '' && (value === undefined || value === null)) || next === value || String(next) === cellText(value ?? null);
    if (same) return;
    if (await actions.ask('table.updateRow', { tableId, rowId: row.id, cells: { [column.id]: next } })) await refresh();
  }

  if (column.type === 'checkbox') {
    return (
      <td className="grid__td grid__td--checkbox">
        <button
          type="button"
          className="grid__cellbtn"
          aria-label={`${column.name}: ${value ? 'yes' : 'no'}`}
          aria-pressed={value === true}
          onClick={() => void save(!value)}
        >
          <CellShow column={column} value={value} />
        </button>
      </td>
    );
  }

  if (editing && column.type === 'select') {
    return (
      <td className="grid__td is-editing">
        <Select
          value={typeof value === 'string' ? value : ''}
          options={[{ value: '', label: '(empty)' }, ...column.options.map((o) => ({ value: o, label: o }))]}
          onChange={(v) => void save(v)}
          ariaLabel={column.name}
          className="grid__select"
        />
      </td>
    );
  }

  if (editing) {
    return (
      <td className="grid__td is-editing">
        <CellInput column={column} value={value} onSave={(v) => void save(v)} onCancel={stopEdit} />
      </td>
    );
  }

  return (
    <td className={`grid__td grid__td--${column.type}`}>
      <button type="button" className="grid__cellbtn" onClick={startEdit} aria-label={`Edit ${column.name}`}>
        <CellShow column={column} value={value} />
      </button>
    </td>
  );
}

function CellInput({
  column,
  value,
  onSave,
  onCancel,
}: {
  column: TableColumn;
  value: CellValue | undefined;
  onSave: (v: string) => void;
  onCancel: () => void;
}): JSX.Element {
  const [draft, setDraft] = useState(cellText(value ?? null));
  const done = useRef(false);
  const type = column.type === 'number' ? 'text' : column.type === 'date' ? 'date' : column.type === 'email' ? 'email' : column.type === 'url' ? 'url' : 'text';
  const finish = (save: boolean): void => {
    if (done.current) return;
    done.current = true;
    if (save) onSave(draft);
    else onCancel();
  };
  return (
    <input
      className="field grid__input"
      autoFocus
      type={type}
      inputMode={column.type === 'number' ? 'decimal' : undefined}
      aria-label={column.name}
      value={draft}
      maxLength={TABLE_LIMITS.cellChars}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

function FilterControl({
  columns,
  filter,
  setFilter,
}: {
  columns: TableColumn[];
  filter: { column: Id; op: FilterOp; value: string } | null;
  setFilter: (f: { column: Id; op: FilterOp; value: string } | null) => void;
}): JSX.Element {
  const columnOptions: Array<SelectOption<string>> = [
    { value: '', label: 'No filter' },
    ...columns.map((c) => ({ value: c.id, label: c.name })),
  ];
  const needsValue = filter && filter.op !== 'empty' && filter.op !== 'not_empty';
  return (
    <div className="tbl__filter">
      <Select
        value={filter?.column ?? ''}
        options={columnOptions}
        onChange={(column) => setFilter(column ? { column, op: filter?.op ?? 'contains', value: filter?.value ?? '' } : null)}
        ariaLabel="Filter by column"
        className="tbl__filter-col"
      />
      {filter ? (
        <>
          <Select
            value={filter.op}
            options={OP_OPTIONS}
            onChange={(op) => setFilter({ ...filter, op })}
            ariaLabel="How to compare"
            className="tbl__filter-op"
          />
          {needsValue ? (
            <input
              className="field tbl__filter-value"
              aria-label="Filter value"
              placeholder="Value"
              value={filter.value}
              onChange={(e) => setFilter({ ...filter, value: e.target.value })}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Add a column                                                        */
/* ------------------------------------------------------------------ */

function AddColumn({ tableId, onDone }: { tableId: Id; onDone: (added: boolean) => void | Promise<void> }): JSX.Element {
  const actions = useActions();
  const [name, setName] = useState('');
  const [type, setType] = useState<ColumnType>('text');
  const [choices, setChoices] = useState('');

  async function add(): Promise<void> {
    const options = type === 'select' ? choices.split(',').map((o) => o.trim()).filter(Boolean) : undefined;
    const got = await actions.ask('table.addColumn', { tableId, name, type, ...(options ? { options } : {}) });
    if (got) await onDone(true);
  }

  return (
    <form
      className="tbl__panel tbl__addcol"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <label className="stack">
        <span className="label">Column name</span>
        <input className="field" autoFocus value={name} maxLength={TABLE_LIMITS.nameChars} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="stack">
        <span className="label">Type</span>
        <Select value={type} options={TYPE_OPTIONS} onChange={setType} ariaLabel="Column type" />
      </label>
      {type === 'select' ? (
        <label className="stack tbl__choices">
          <span className="label">Choices</span>
          <input
            className="field"
            placeholder="New, Contacted, Won, Lost"
            value={choices}
            onChange={(e) => setChoices(e.target.value)}
          />
        </label>
      ) : null}
      <div className="row-gap tbl__panel-actions">
        <button type="submit" className="btn btn--sm btn--primary" disabled={!name.trim()}>
          Add column
        </button>
        <button type="button" className="btn btn--sm btn--quiet" onClick={() => void onDone(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Which bots may use it                                               */
/* ------------------------------------------------------------------ */

function AccessPanel({
  tableId,
  access,
  onChange,
}: {
  tableId: Id;
  access: TableAccess[];
  onChange: () => Promise<void>;
}): JSX.Element {
  const state = useAppState();
  const bots = state.bots.filter((b) => !b.archived);
  return (
    <div className="tbl__panel">
      {bots.length === 0 ? (
        <p className="hint">No agents yet. The first one you make can be given this table.</p>
      ) : (
        <ul className="tbl__access">
          {bots.map((bot) => (
            <li key={bot.id} style={botHueStyle(bot.id)}>
              <span className="tbl__access-name">
                <span className="tbl__dot" aria-hidden="true" />
                {bot.name}
              </span>
              <AccessSelect tableId={tableId} botId={bot.id} current={access.find((a) => a.botId === bot.id)?.mode ?? null} onChange={onChange} />
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        An agent can only see the tables shared with it here. Changes it makes ask first, the same as any other change,
        unless the agent is set to run without approvals.
      </p>
    </div>
  );
}
