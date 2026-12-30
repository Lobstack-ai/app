import { useCallback, useEffect, useState } from 'react';
import type { Id, TableAccessMode, TableSummary } from '@harness/core';
import { useActions } from '../state/app.js';
import { Select, type SelectOption } from './Select.js';
import './tableaccess.css';

/**
 * Which tables a bot may use, and how -- per bot and per table, the way
 * connectors are given. Shown in Tables (per table, every bot) and in a bot's
 * profile (per bot, every table); both write the same `table.setAccess`, and it
 * applies at once rather than waiting for the profile's Save, because it is a
 * grant on the table as much as a setting of the bot.
 */

type AccessChoice = 'none' | TableAccessMode;

const ACCESS_OPTIONS: Array<SelectOption<AccessChoice>> = [
  { value: 'none', label: 'No access' },
  { value: 'read', label: 'Can read' },
  { value: 'write', label: 'Can read and change' },
];

export function AccessSelect({
  tableId,
  botId,
  current,
  onChange,
}: {
  tableId: Id;
  botId: Id;
  current: TableAccessMode | null;
  onChange?: () => void | Promise<void>;
}): JSX.Element {
  const actions = useActions();
  return (
    <Select
      value={current ?? 'none'}
      options={ACCESS_OPTIONS}
      ariaLabel="Access"
      className="tbl__access-select"
      onChange={(v) =>
        void actions
          .ask('table.setAccess', { tableId, botId, mode: v === 'none' ? null : v })
          .then((ok) => (ok ? onChange?.() : undefined))
      }
    />
  );
}

/** The bot profile's Tables section: every table, and what this bot may do with it. */
export function BotTables({ botId, onBrowse }: { botId: Id; onBrowse: () => void }): JSX.Element {
  const actions = useActions();
  const [tables, setTables] = useState<TableSummary[] | null>(null);
  const load = useCallback(async () => {
    const got = await actions.ask('table.list', {});
    if (got) setTables(got);
  }, [actions]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => actions.listen('table.changed', () => void load()), [actions, load]);

  if (tables === null) return <p className="hint">Reading tables…</p>;
  if (tables.length === 0) {
    return (
      <>
        <p className="hint hint--strong">No tables yet. Make one in Tables, or ask this agent to make one.</p>
        <div className="row-gap">
          <button type="button" className="btn" onClick={onBrowse}>
            Open Tables
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <ul className="tbl__access">
        {tables.map((t) => (
          <li key={t.id}>
            <span className="tbl__access-name">{t.name}</span>
            <AccessSelect
              tableId={t.id}
              botId={botId}
              current={t.access.find((a) => a.botId === botId)?.mode ?? null}
              onChange={load}
            />
          </li>
        ))}
      </ul>
      <p className="hint">
        Applies at once. A change the agent makes to a table asks first, the same as any other change, unless it runs
        without approvals.
      </p>
    </>
  );
}
