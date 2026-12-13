import { useState } from 'react';
import type { ComputerAction } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative } from '../lib/format.js';
import { Cross, Plus } from '../components/Icon.js';
import { Group, Pill, Row } from './settings/ui.js';
import { useComputerStatus } from './settings/computerStatus.js';
import './labs.css';

/*
 * Settings › What agents can do › Desktop control (E8.2): the apps an agent
 * may use on this computer, the kill switch, and the daemon's record of what
 * was done. The switch itself is in Advanced › Early features, with the other
 * early features (what was Labs).
 *
 * What it says is what the daemon enforces: only the apps listed here; every
 * action asks; "for this session" is one app for ten minutes; never with
 * nobody watching; never a password or a payment; Ctrl+Alt+Esc stops it all.
 * The audit below is the daemon's own record, not this window's memory.
 */

export function DesktopControlGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const status = useComputerStatus();
  const ws = state.workspace;
  const on = ws?.labsDesktop === true;
  const apps = ws?.desktopApps ?? [];
  const [adding, setAdding] = useState('');
  const [audit, setAudit] = useState<ComputerAction[] | null>(null);

  const setApps = (next: string[]): void => void actions.updateWorkspace({ desktopApps: next });
  const add = (): void => {
    const name = adding.trim();
    if (!name || apps.some((a) => a.toLowerCase() === name.toLowerCase())) return;
    setApps([...apps, name]);
    setAdding('');
  };

  return (
    <Group
      id="desktop"
      label="Desktop control"
      note={
        status?.platform === 'darwin'
          ? 'macOS asks you to allow Lobstack under Privacy & Security: Accessibility to click and type, Screen Recording to see.'
          : 'Never a password or payment details: an agent asks you to type those.'
      }
    >
      {status?.halted ? (
        <div className="labs__halted sx-card__msg" role="status">
          <span>Stopped with the kill switch. Nothing on the computer is touched until you resume.</span>
          <Pill onClick={() => void actions.ask('computer.resume', {})}>Resume</Pill>
        </div>
      ) : null}
      <Row
        name="Apps agents may use"
        hint={
          on
            ? 'Only these, only after you say yes for that run, and every action asks'
            : 'Desktop control is off. Turn it on in Settings › Advanced › Early features.'
        }
      >
        {apps.length > 0 ? (
          <ul className="labs__apps">
            {apps.map((a) => (
              <li key={a} className="labs__app">
                <span>{a}</span>
                <button type="button" className="labs__remove" aria-label={`Remove ${a}`} onClick={() => setApps(apps.filter((x) => x !== a))}>
                  <Cross size={11} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="labs__add">
          <input
            className="field sx-field"
            placeholder={status?.platform === 'win32' ? 'An app, e.g. notepad or EXCEL' : 'An app, e.g. Notes or Numbers'}
            aria-label="App name"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
          />
          <Pill disabled={!adding.trim()} onClick={add}>
            <Plus size={11} /> Add
          </Pill>
        </div>
      </Row>
      <Row
        name="Stop computer use"
        hint={
          <>
            Or press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">Alt</kbd> <kbd className="kbd">Esc</kbd> in any app
          </>
        }
        control={<Pill onClick={() => void actions.ask('computer.stop', {})}>Stop now</Pill>}
      />
      <Row
        name="What agents did"
        hint="Every action, with the screen before and after"
        control={
          audit === null ? (
            <Pill onClick={() => void actions.ask('computer.audit', { limit: 100 }).then((a) => setAudit(a ?? []))}>
              Show the record
            </Pill>
          ) : (
            <Pill onClick={() => setAudit(null)}>Hide</Pill>
          )
        }
      >
        {audit === null ? null : audit.length === 0 ? (
          <p className="hint">Nothing yet.</p>
        ) : (
          <ul className="labs__audit">
            {audit.map((a) => (
              <li key={a.id} className={`labs__row is-${a.outcome}`}>
                <span className="labs__what">
                  {botById(state, a.botId)?.name ?? 'An agent'} · {a.tool.replace('_', ' ')}
                  {a.app ? ` in ${a.app}` : ''}
                </span>
                <span className="labs__outcome">{a.outcome === 'done' ? 'Done' : a.outcome === 'refused' ? 'Refused' : 'Failed'}</span>
                <span className="labs__when">{formatRelative(a.createdAt)}</span>
                {a.error ? <span className="labs__why">{a.error}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </Row>
    </Group>
  );
}
