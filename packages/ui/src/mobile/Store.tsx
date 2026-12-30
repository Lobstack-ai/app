import { useEffect, useMemo, useState } from 'react';
import { BOT_TEMPLATES, templateAvatar, type BotTemplate } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { BotSigil } from '../components/Sigil.js';
import { isAdded, appItems, searchItems, skillItems, type AppsItem } from '../lib/appsCatalog.js';
import { leashWords } from '../lib/policy.js';
import { freeName } from '../lib/starterJobs.js';
import { fromTemplate, makeAgent, templateKinds } from '../views/FirstBot.js';
import type { SkillLibraryEntry } from '@harness/core';
import { useComputers } from './data.js';
import { useExtras, useNav } from './nav.js';
import { Back, Btn, Screen, Unreachable, useHalf } from './parts.js';
import { Ic, m } from './m.js';

/** Store: agents, apps and skills, installed on your computer after you see what each can do. */

const SHELVES = ['For You', 'Agents', 'Apps', 'Skills'] as const;
type Shelf = (typeof SHELVES)[number];
/** The agents that suit most people first; the rest are under Agents. */
const FIRST = ['ledger', 'reply-drafter', 'research', 'pipeline'];

export function Store(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const nav = useNav();
  const extras = useExtras();
  const half = useHalf();
  const [shelf, setShelf] = useState<Shelf>(state.apps?.filter === 'skills' ? 'Skills' : 'For You');
  const [words, setWords] = useState(state.apps?.query ?? '');
  const [library, setLibrary] = useState<SkillLibraryEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    void actions.refreshCatalog();
    void actions.refreshConnectors();
    void actions.refreshSkills();
    void actions.skillLibrary().then((l) => live && setLibrary(l ?? []));
    return () => {
      live = false;
    };
  }, [actions]);
  const apps = useMemo(() => appItems(state.catalog, state.connectors).sort((a, b) => Number(a.soon) - Number(b.soon)), [state.catalog, state.connectors]);
  const skills = useMemo(() => skillItems(library ?? [], state.skills), [library, state.skills]);
  const q = words.trim();
  const jobs = q
    ? BOT_TEMPLATES.filter((t) => `${t.name} ${t.role} ${t.blurb}`.toLowerCase().includes(q.toLowerCase()))
    : shelf === 'Agents'
      ? BOT_TEMPLATES
      : shelf === 'For You'
        ? BOT_TEMPLATES.filter((t) => FIRST.includes(t.id))
        : [];
  const things: AppsItem[] = q ? [...searchItems(apps, q), ...searchItems(skills, q)].slice(0, 40) : shelf === 'Apps' ? apps : shelf === 'Skills' ? skills : shelf === 'For You' ? apps.filter((a) => !a.soon).slice(0, 4) : [];

  const get = (item: AppsItem): void => {
    /* Connecting an app takes a login or a key: the computer's own form, when there is one here. */
    if (extras.store !== undefined) {
      if (item.type === 'app') {
        if (item.connectorId) actions.store.setAppsPage({ kind: 'app', connectorId: item.connectorId });
        else actions.store.setAppsSheet({ kind: 'add', connectorKind: item.key });
      } else if (item.skillId) actions.store.setAppsPage({ kind: 'skill', skillId: item.skillId });
      else actions.store.setAppsSheet({ kind: 'skill', slug: item.key });
      return;
    }
    if (item.type === 'app') half.show(item.name, <OnComputer name={item.name} />);
    else if (!item.skillId) void actions.addSkillFromLibrary(item.key).then((s) => s && actions.store.toast('info', `Installed ${s.title}`));
  };

  if (extras.store) {
    return (
      <Screen id="store" place="store:open">
        <Back
          onClick={() => {
            actions.store.setAppsPage(null);
            actions.store.setAppsSheet(null);
          }}
        >
          Store
        </Back>
        {extras.store}
      </Screen>
    );
  }
  return (
    <Screen id="store">
      <Back onClick={nav.back}>{nav.from.name === 'agents' ? 'Agents' : 'Computers'}</Back>
      <h1 className={m('h1')}>Store</h1>
      <p className={m('sub')}>Installs on your computer. You see what it can do first</p>
      <Unreachable line="The Store opens when it’s back" />
      <label className={m('search')}>
        <Ic i="search" s={18} />
        <input value={words} placeholder="Search agents, apps, skills" aria-label="Search the Store" autoComplete="off" onChange={(e) => setWords(e.target.value)} />
      </label>
      <div className={m('chips')}>
        {SHELVES.map((s) => (
          <button
            key={s}
            type="button"
            className={m('chip', !q && s === shelf && 'on')}
            aria-pressed={!q && s === shelf}
            onClick={() => {
              setWords('');
              setShelf(s);
            }}
          >
            {s}
          </button>
        ))}
      </div>
      <div className={m('card')} style={{ marginTop: 10 }}>
        {jobs.map((t) => (
          <Row
            key={t.id}
            tile={<BotSigil id={t.id} name={t.name} avatar={templateAvatar(t.id) ?? null} size={52} className="mob-tile" />}
            name={t.name}
            line={t.blurb}
            tag="Lobstack"
            onGet={() => half.show(`Install ${t.name}?`, <Install template={t} />)}
          />
        ))}
        {things.map((x) => (
          <Row
            key={`${x.type}:${x.key}`}
            tile={
              x.type === 'app' ? (
                <ConnectorTile kind={x.key} size={52} />
              ) : (
                <span className={m('tile mono')}>
                  <Ic i="lines" s={24} />
                </span>
              )
            }
            name={x.name}
            line={x.type === 'app' ? x.entry.blurb : x.description}
            tag={x.type === 'app' ? 'App' : 'Skill'}
            installed={isAdded(x)}
            soon={x.type === 'app' && x.soon}
            onGet={() => get(x)}
          />
        ))}
        {jobs.length + things.length === 0 ? <div className={m('li muted')}>{q ? `Nothing for “${q}”` : 'Reading the Store…'}</div> : null}
      </div>
      <p className={m('faint')} style={{ fontSize: 12, lineHeight: '17px', margin: '12px 4px' }}>
        Apps from other companies belong to their makers. Their names and logos are theirs
      </p>
    </Screen>
  );
}

function Row({ tile, name, line, tag, installed = false, soon = false, onGet }: { tile: JSX.Element; name: string; line: string; tag: string; installed?: boolean; soon?: boolean; onGet: () => void }): JSX.Element {
  return (
    <div className={m('li')}>
      {tile}
      <span className={m('grow two')}>
        <b style={{ fontWeight: 500 }}>{name}</b>
        <small className="mob-two">{line}</small>
        <small style={{ marginTop: 3 }}>
          <span className={m('tag')}>{tag}</span>
        </small>
      </span>
      <button type="button" className={m('get')} aria-label={`${installed ? 'Open' : soon ? 'About' : 'Get'} ${name}`} onClick={onGet}>
        {installed ? 'Open' : soon ? 'Soon' : 'Get'}
      </button>
    </div>
  );
}

function OnComputer({ name }: { name: string }): JSX.Element {
  const half = useHalf();
  return (
    <>
      <b style={{ fontSize: 18 }}>Connect {name} on Your Computer</b>
      <p className={m('muted')} style={{ fontSize: 14, lineHeight: '20px', margin: '4px 0 16px' }}>
        It needs you to log in there. Open the Store on your computer and pick {name}
      </p>
      <Btn kind="white" onClick={half.hide}>
        Done
      </Btn>
    </>
  );
}

/** What an agent will be able to do, before it is made. */
function Install({ template: t }: { template: BotTemplate }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const nav = useNav();
  const half = useHalf();
  const { here } = useComputers();
  const [busy, setBusy] = useState(false);
  const apps = templateKinds(t)
    .map((k) => state.catalog.find((c) => c.kind === k)?.label)
    .filter((l): l is string => Boolean(l))
    .slice(0, 4);
  const go = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const s = actions.store.getSnapshot();
    const bot = await makeAgent(actions, { ...fromTemplate(t, s.skills, s.connectors), name: freeName(t.name, s.bots.map((b) => b.name)) }, { open: false });
    setBusy(false);
    if (!bot) return;
    half.hide();
    actions.store.toast('info', `${bot.name} is on ${here}`);
    nav.go({ name: 'agent', id: bot.id });
  };
  const group = (title: string, lines: readonly string[]): JSX.Element => (
    <div className={m('g')}>
      <small>{title}</small>
      {lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
    </div>
  );
  return (
    <>
      <div className={m('row')}>
        <BotSigil id={t.id} name={t.name} avatar={templateAvatar(t.id) ?? null} size={52} className="mob-tile" />
        <span className={m('grow two')}>
          <b style={{ fontSize: 17 }}>Install {t.name}?</b>
          <small>Lobstack · Free</small>
        </span>
      </div>
      <div className={m('sel')}>
        <Ic i="laptop" s={20} />
        <span className={m('grow two')}>
          <span style={{ fontSize: 14 }}>Install on</span>
          <small>{here}</small>
        </span>
      </div>
      {group('What it does', [t.blurb])}
      {apps.length > 0 ? group('It works best with', [apps.join(', ')]) : null}
      {group('It will ask you first', [t.approvalPolicy === 'auto' ? 'Before it pays, deletes or sends as you' : leashWords(t.approvalPolicy).replace(/^Asks b/, 'B')])}
      <div className={m('row')} style={{ gap: 10, marginTop: 18 }}>
        <Btn onClick={half.hide}>Cancel</Btn>
        <Btn kind="white" disabled={busy} onClick={() => void go()}>
          {busy ? 'Installing…' : 'Install'}
        </Btn>
      </div>
    </>
  );
}
