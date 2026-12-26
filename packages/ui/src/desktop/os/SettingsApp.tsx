import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { ChevronRight, Home, Search } from '../../components/Icon.js';
import { SETTINGS_SECTIONS, sectionEntry } from '../../views/settings/sections.js';
import { SettingsSectionView } from '../../views/Settings.js';
import { formatCents } from '../../lib/format.js';
import { workName } from '../../lib/runtimes.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import '../../views/settings/settings.css';
import { Pane, Side, SideRow } from '../frame.js';

/** Settings: a home that answers the usual questions, then one page for each part. */
export function SettingsApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const open = state.settings;
  const [home, setHome] = useState(open === null);
  const [query, setQuery] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const account = state.account?.status === 'ready' ? state.account.account : null;

  useEffect(() => {
    if (open) setHome(false);
  }, [open]);
  useLayoutEffect(() => {
    const target = open?.anchor ? body.current?.querySelector(`#sx-${open.anchor}`) : null;
    if (target) target.scrollIntoView({ block: 'start' });
    else body.current?.parentElement?.scrollTo(0, 0);
  }, [open, home]);

  const q = query.trim().toLowerCase();
  const found = SETTINGS_SECTIONS.filter((s) => !q || `${s.label} ${s.hint}`.toLowerCase().includes(q));
  const name = account?.name || account?.email || 'This Computer';
  const section = open?.section ?? 'general';
  return (
    <>
      <Side label="Settings">
        <div className="os-me">
          <span aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
          <span className="os-two">
            <span>{name}</span>
            <small>{account?.name ? account.email : 'Not logged in'}</small>
          </span>
        </div>
        <label className="os-find">
          <Search size={14} />
          <input type="search" value={query} placeholder="Find a setting" aria-label="Find a setting" onChange={(e) => setQuery(e.target.value)} />
        </label>
        {q ? null : <SideRow icon={<Home size={15} />} label="Home" on={home} onClick={() => setHome(true)} />}
        {found.map((s) => (
          <SideRow
            key={s.id}
            icon={<s.icon size={15} />}
            label={s.label}
            on={!home && section === s.id}
            onClick={() => {
              setHome(false);
              actions.store.openSettings(s.id);
            }}
          />
        ))}
        {found.length === 0 ? <p className="os-faint os-none">No setting matches “{query.trim()}”.</p> : null}
      </Side>
      <Pane front={front} title={home ? 'Home' : sectionEntry(section).label}>
        <div className="os-settings sx__body" ref={body} data-section={home ? 'home' : section}>
          {home ? <SettingsHome /> : <SettingsSectionView key={section} section={section} />}
        </div>
      </Pane>
    </>
  );
}

function SettingsHome(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const go = (tab: 'runtime' | 'permissions' | 'devices' | 'vault' | 'memory' | 'about') => (): void => actions.store.openSettings(tab);
  const month = state.spend?.totalUsd;
  const rows = [
    { label: 'What runs your agents', value: workName(null, state.models, own), open: go('runtime') },
    { label: 'What agents can do', value: 'What always asks first', open: go('permissions') },
    { label: 'Passwords and cards', value: 'Agents use them without seeing them', open: go('vault') },
    { label: 'What agents remember', value: 'About you and your business', open: go('memory') },
    { label: 'Phones and computers', value: 'Approve from anywhere', open: go('devices') },
  ];
  return (
    <div className="os-sethome">
      <section className="os-this">
        <span className="os-this__wall" aria-hidden="true" />
        <span className="os-two">
          <strong>{state.workspace?.name ?? 'Lobstack'}</strong>
          <small>LobstackOS{state.daemonVersion ? ` ${state.daemonVersion}` : ''}</small>
        </span>
        <button type="button" className="btn btn--sm" onClick={go('about')}>
          Check for Updates
        </button>
      </section>
      <ul className="os-list os-list--boxed">
        {rows.map((r) => (
          <li key={r.label}>
            <button type="button" onClick={r.open}>
              <span className="os-grow">{r.label}</span>
              <small>{r.value}</small>
              <ChevronRight size={14} />
            </button>
          </li>
        ))}
      </ul>
      {month === undefined ? null : (
        <section className="os-this">
          <span className="os-two os-grow">
            <small>Spent on Models This Month</small>
            <strong className="os-this__sum">{formatCents(month)}</strong>
          </span>
          <button type="button" className="btn btn--sm" onClick={() => actions.setView({ kind: 'spend' })}>
            See Costs
          </button>
        </section>
      )}
    </div>
  );
}
