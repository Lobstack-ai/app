import { useEffect, useMemo, useRef, useState } from 'react';
import type { FilePreview, FolderGrant } from '@harness/core';
import { isInsideFolder } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { AppTile } from '../AppTile.js';
import { agentFor, handTo } from '../ask.js';
import { isAdded, type AppsItem } from '../../lib/appsCatalog.js';
import { openNewAgent } from '../os/agents/newAgentAt.js';
import { costOf } from '../os/ReceiptsPage.js';
import { PAGES } from '../os/settings/pages.js';
import { AppIcon, G, p } from '../p.js';
import { kept } from '../kept.js';
import { counts, FILTERS, isQuestion, making, readsLikeAJob, shownOf, withAsk, type Filter } from '../search/rank.js';
import { keepWords, searchWords } from '../search/searchAt.js';
import { eventWhen, folderName, useFound, type Hit } from '../search/useFound.js';
import type { Glyph } from '../glyphs.js';
import { FolderIcon } from './DeskIcons.js';
import { command } from './command.js';
import { giveTo } from './useItemMenu.js';

/** The one search box: give an agent a job, work something out, or find anything. Ctrl Space, the dock, or just type in Start. */

/** The last things looked for, on this computer only. */
const lately = kept('harness.search.recent', { list: [] as string[] });
const TRY = ['What’s due this week?', 'What did my agents finish today?'];
const ARROW = 'M5 12h14M13 6l6 6-6 6';
const PAST = 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z';
const EQUALS = 'M5 9h14M5 15h14';
const CHANGE = 'M7 10l5-5 5 5M7 14l5 5 5-5';
const DAYS = 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4';
const PICTURE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const FILM = /\.(mp4|mov|webm|mkv|avi)$/i;
const GROUP_ICON: Partial<Record<Hit['group'], Glyph>> = { Mail: 'mail', Receipts: 'receipt', Settings: 'gear' };

const kb = (n: number | null): string => (n === null ? 'Folder' : n < 1000 ? `${n} bytes` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(1)} GB`);

type Row = Hit & { ask?: { botId?: string; note: string; go: string } };

export function SearchPanel(): JSX.Element | null {
  const { paletteOpen } = useAppState();
  return paletteOpen ? <Search /> : null;
}

function Search(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [query, setQuery] = useState(() => searchWords().words);
  const [filter, setFilter] = useState<Filter>('All');
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { list: recent } = lately.use();
  const q = query.trim();
  const { all, busy } = useFound(true, query);

  /* It opens with the last words picked, ready to type over; with words given to it, at their end. */
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = field.current!;
    const { seq } = searchWords();
    el.focus();
    if (given === seq) el.select();
    else el.setSelectionRange(el.value.length, el.value.length);
    given = seq;
    return () => {
      if (document.activeElement === document.body || document.activeElement === null) before?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => keepWords(query), [query]);

  const close = (): void => actions.store.setPalette(false);
  const bots = state.bots.filter((b) => !b.archived);
  const ask = useMemo<Row | null>(() => {
    if (filter !== 'All' || q.length < 4) return null;
    const row = { id: 'ask', group: 'Agents' as const };
    const make = making(q);
    if (make?.what === 'workspace') return { ...row, name: make.about ? `Make a workspace: “${make.about}”` : 'Make a new workspace', note: 'Its own windows, folder and agents', go: () => command(`newSpace:${make.about}`), ask: { note: 'You pick its folder and agents first. Your other windows stay where they are', go: 'Start' } };
    if (make) return { ...row, name: make.about ? `Make an agent: “${make.about}”` : 'Make a new agent', note: 'Describe it, then check what it can do', go: () => openNewAgent(make.about ? { desc: make.about } : {}), ask: { note: 'You’ll see what it can read and what it asks before you make it', go: 'Start' } };
    const bot = agentFor(q, bots);
    if (!bot) return null;
    return { ...row, name: `Ask ${bot.name}: “${q}”`, note: 'Asks before anything that can’t be undone', go: () => void handTo(actions, bot.id, q).then((ok) => ok && command('open:lobstack')), ask: { botId: bot.id, note: `${bot.name} uses only what you’ve given it, and asks before it pays, sends or deletes`, go: `Ask ${bot.name}` } };
  }, [filter, q, state.bots, actions]);

  const rows: Row[] = withAsk<Row>(shownOf(all, filter), ask, isQuestion(q) || readsLikeAJob(q) || ask?.ask?.botId === undefined);
  const n = counts(all);
  const at = rows.length === 0 ? -1 : Math.min(index, rows.length - 1);
  const one = rows[at];
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const choose = (row: Row | undefined): void => {
    if (!row) return;
    if (q) lately.set({ list: [q, ...lately.get().list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 4) });
    close();
    row.go();
  };
  const type = (words: string): void => {
    setQuery(words);
    setIndex(0);
    field.current?.focus();
  };
  const suggestion = (words: string, d: string): JSX.Element => (
    <button key={words} type="button" className={p('sr-r')} onClick={() => type(words)}>
      <G d={d} s={16} c="var(--t3)" />
      <span className={p('grow')}>{words}</span>
    </button>
  );

  return (
    <div id="srch" role="dialog" aria-label="Search" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className={p('sr-box')}>
        <label className={p('sr-in')}>
          <G i="search" s={20} />
          <input
            ref={field}
            id="sr-q"
            role="combobox"
            aria-label="Ask or search"
            aria-expanded="true"
            aria-controls="sr-list"
            aria-activedescendant={at >= 0 ? `sr-${at}` : undefined}
            value={query}
            placeholder="Ask an agent, or find anything"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (rows.length === 0) return list.current?.querySelector<HTMLElement>('button')?.focus();
                setIndex(Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
              } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                choose(one);
              }
            }}
          />
          <span className={p('key')}>Esc</span>
        </label>
        <div className={p('sr-f')} role="group" aria-label="Show only">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              className={p('st-chip', filter === f && 'on')}
              aria-pressed={filter === f}
              disabled={q !== '' && n[f] === 0 && f !== 'All' && filter !== f}
              onClick={() => {
                setFilter(f);
                setIndex(0);
                field.current?.focus();
              }}
            >
              {f}
              {q && n[f] > 0 ? (
                <>
                  {' '}
                  <span className={p('num muted')}>{n[f]}</span>
                </>
              ) : null}
            </button>
          ))}
        </div>
        <div className={p('sr-body', rows.length === 0 && 'solo')}>
          <div className={p('sr-list')} id="sr-list" role="listbox" aria-label="Results" ref={list}>
            {rows.length === 0 && q ? (
              <div className={p('sr-none')}>
                <b>{busy ? 'Looking…' : `Nothing called “${q}”`}</b>
                <span className={p('muted')}>{busy ? 'In your files, mail and everything else here' : 'Try fewer words, or ask an agent'}</span>
              </div>
            ) : null}
            {!q ? (
              <div className="os-recent">
                <div className={p('sr-g')}>Try</div>
                {TRY.map((x) => suggestion(x, ARROW))}
                {recent.length > 0 ? <div className={p('sr-g')}>Recent</div> : null}
                {recent.map((x) => suggestion(x, PAST))}
              </div>
            ) : null}
            {rows.map((r, i) => (
              <div key={r.id} role="presentation" style={{ display: 'contents' }}>
                {!r.ask && (i === 0 || rows[i - 1]!.ask || rows[i - 1]!.group !== r.group) ? (
                  <div className={p('sr-g')} aria-hidden="true">
                    {r.group}
                    <small className={p('muted num')}>{all.filter((x) => x.group === r.group).length}</small>
                  </div>
                ) : null}
                <button type="button" id={`sr-${i}`} role="option" aria-selected={i === at} tabIndex={-1} className={p('sr-r', i === at && 'on', r.ask && 'sr-ask')} onPointerMove={(e) => i !== at && (e.movementX || e.movementY) && setIndex(i)} onClick={() => choose(r)}>
                  <Small row={r} />
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{r.name}</span>
                    <small className={p('muted clip')}>{r.note}</small>
                  </span>
                  {i === at ? <span className={p('key')}>Enter</span> : null}
                </button>
              </div>
            ))}
          </div>
          <div className={p('sr-side')}>{one ? <Preview key={one.id} row={one} onOpen={() => choose(one)} onClose={close} /> : null}</div>
        </div>
        <div className={p('sr-foot')}>
          <G d="M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z" s={12} />
          <span>Searching happens on this computer</span>
          <span className={p('grow')} />
          <span className={p('key')}>↑</span>
          <span className={p('key')}>↓</span>
          <small className={p('muted')}>to move</small>
        </div>
      </div>
    </div>
  );
}
let given = 0;

function Sigil({ id, size }: { id: string; size: number }): JSX.Element {
  const state = useAppState();
  return <BotSigil id={id} name={botById(state, id)?.name ?? ''} size={size} />;
}
function StoreMark({ item, size }: { item: AppsItem; size: number }): JSX.Element {
  if (item.type === 'app') return <AppTile kind={item.key} size={size} />;
  return (
    <span className={p('st-tile')} style={{ width: size, height: size, borderRadius: size / 4, background: 'var(--chip)' }} aria-hidden="true">
      <G i="book" s={Math.round(size / 2)} c="var(--t2)" />
    </span>
  );
}
function Small({ row: r }: { row: Row }): JSX.Element {
  if (r.ask) return r.ask.botId ? <Sigil id={r.ask.botId} size={22} /> : <G i="plus" s={18} c="var(--t2)" />;
  if (r.answer) return r.answer.icon === 'clock' ? <G d={PAST} s={16} c="var(--t2)" /> : r.answer.icon === 'globe' ? <G i="globe" s={16} c="var(--t2)" /> : <G d={r.answer.icon === 'equals' ? EQUALS : CHANGE} s={16} c="var(--t2)" />;
  if (r.botId) return <Sigil id={r.botId} size={22} />;
  if (r.app) return <AppIcon src={r.app.icon} size={22} />;
  if (r.store) return <StoreMark item={r.store} size={22} />;
  if (r.file) return r.file.kind === 'folder' ? <G i="folder" s={16} /> : PICTURE.test(r.file.name) || FILM.test(r.file.name) ? <G i="img" s={16} c="var(--t2)" /> : <G i="doc" s={16} c="var(--t2)" />;
  if (r.page) return <PageIcon row={r} size={16} />;
  if (r.event) return <G d={DAYS} s={16} c="var(--t2)" />;
  return <G i={GROUP_ICON[r.group] ?? 'doc'} s={16} c="var(--t2)" />;
}
function PageIcon({ row: r, size }: { row: Row; size: number }): JSX.Element {
  if (r.page === 'login') return <G i="key" s={size} c="var(--t2)" />;
  const { i, d } = PAGES[r.page!];
  return <G {...(i ? { i } : { d: d ?? '' })} s={size} c="var(--t2)" />;
}

const Go = ({ children, onClick }: { children: string; onClick: () => void }): JSX.Element => (
  <button type="button" className={p('btn white sm')} onClick={onClick}>
    {children}
  </button>
);

/** What the picked row is, and what can be done with it. */
function Preview({ row: r, onOpen, onClose }: { row: Row; onOpen: () => void; onClose: () => void }): JSX.Element {
  if (r.answer)
    return (
      <div className={p('sr-pv sr-ansp')}>
        <small className={p('muted')}>{r.answer.note}</small>
        <b className={p('num')}>{r.answer.answer}</b>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>{r.answer.button}</Go>
        </div>
      </div>
    );
  if (r.ask)
    return (
      <div className={p('sr-pv')}>
        {r.ask.botId ? <Sigil id={r.ask.botId} size={48} /> : <G i="plus" s={28} c="var(--t2)" />}
        <b>{r.name}</b>
        <p className={p('muted')}>{r.ask.note}</p>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>{r.ask.go}</Go>
        </div>
      </div>
    );
  if (r.file) return <FilePane row={r} onOpen={onOpen} onClose={onClose} />;
  if (r.mail)
    return (
      <div className={p('sr-pv')}>
        <G i="mail" s={22} c="var(--t2)" />
        <b>{r.name}</b>
        <small className={p('muted')}>{r.note}</small>
        <p className={p('sr-mtx')}>{r.mail.preview}</p>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>Open in Mail</Go>
        </div>
      </div>
    );
  if (r.event)
    return (
      <div className={p('sr-pv')}>
        <span className={p('sr-evd')} style={{ background: 'var(--blue)' }} />
        <b>{r.name}</b>
        <small className={p('muted')}>{eventWhen(r.event)}</small>
        {r.event.place || r.event.notes ? <p className={p('muted sr-mtx')}>{[r.event.place, r.event.notes].filter(Boolean).join('\n')}</p> : null}
        <div className={p('row g8')}>
          <Go onClick={onOpen}>Open in Calendar</Go>
        </div>
      </div>
    );
  if (r.run)
    return (
      <div className={p('sr-pv')}>
        <Sigil id={r.run.botId} size={36} />
        <b>{r.name}</b>
        <small className={p('muted')}>{r.note}</small>
        <div className={p('sr-kv')}>
          <span className={p('muted')}>Status</span>
          <span>{{ done: 'Finished', failed: 'Stopped by a problem', cancelled: 'Stopped', running: 'Working', awaiting_approval: 'Needs your approval' }[r.run.status as string] ?? 'Waiting'}</span>
        </div>
        <div className={p('sr-kv')}>
          <span className={p('muted')}>Cost</span>
          <span>{costOf(r.run)}</span>
        </div>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>Open Receipts</Go>
        </div>
      </div>
    );
  if (r.botId)
    return (
      <div className={p('sr-pv')}>
        <Sigil id={r.botId} size={48} />
        <b>{r.name}</b>
        <small className={p('muted')}>{r.note}</small>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>{r.id.startsWith('bot:') ? `Talk to ${r.name}` : 'Open the Conversation'}</Go>
        </div>
      </div>
    );
  if (r.app)
    return (
      <div className={p('sr-pv')}>
        <AppIcon src={r.app.icon} size={56} />
        <b>{r.name}</b>
        <small className={p('muted')}>On this computer</small>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>Open</Go>
        </div>
      </div>
    );
  if (r.store)
    return (
      <div className={p('sr-pv')}>
        <StoreMark item={r.store} size={56} />
        <b>{r.name}</b>
        <small className={p('muted')}>{r.store.type === 'app' ? 'App' : 'Skill'}</small>
        <p className={p('muted')}>{r.store.type === 'app' ? r.store.entry.blurb : r.store.description}</p>
        <div className={p('row g8')}>
          <Go onClick={onOpen}>{isAdded(r.store) ? 'Open in Store' : 'See in Store'}</Go>
        </div>
      </div>
    );
  return (
    <div className={p('sr-pv')}>
      <PageIcon row={r} size={28} />
      <b>{r.name}</b>
      <small className={p('muted')}>{r.note}</small>
      <div className={p('row g8')}>
        <Go onClick={onOpen}>Open</Go>
      </div>
    </div>
  );
}

function FilePane({ row: r, onOpen, onClose }: { row: Row; onOpen: () => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const f = r.file!;
  const [seen, setSeen] = useState<FilePreview | null>(null);
  const [grants, setGrants] = useState<FolderGrant[] | null>(null);
  useEffect(() => {
    let live = true;
    if (f.kind === 'file' && ((PICTURE.test(f.name) && (f.size ?? 0) < 8_000_000) || f.line !== null)) actions.transport.request('files.preview', { path: f.path }).then((v) => live && setSeen(v), () => undefined);
    void actions.listFolders().then((g) => live && setGrants(g));
    return () => {
      live = false;
    };
  }, [f.path, actions]);
  const see = [...new Set((grants ?? []).filter((g) => isInsideFolder(f.path, g.path)).map((g) => botById(state, g.botId)?.name))].filter(Boolean);
  const bot = agentFor(f.name, state.bots.filter((b) => !b.archived));
  return (
    <div className={p('sr-pv')}>
      {seen?.kind === 'image' ? <img src={`data:${seen.mime};base64,${seen.base64}`} alt="" /> : <div className={p('sr-pvi')}>{f.kind === 'folder' ? <FolderIcon size={56} /> : <G i="doc" s={44} w={1.2} c="var(--t2)" />}</div>}
      <b>{f.name}</b>
      <small className={p('muted')}>
        {kb(f.size)} · {folderName(f.folder)}
      </small>
      {f.line ? <p className={p('sr-mtx')}>{f.line}</p> : null}
      <div className={p('sr-kv')}>
        <span className={p('muted')}>Changed</span>
        <span>{new Date(f.modifiedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
      </div>
      <div className={p('sr-kv')}>
        <span className={p('muted')}>Agents that can see it</span>
        <span>{grants === null ? '' : see.length > 0 ? see.join(', ') : 'None, until you say so'}</span>
      </div>
      <div className={p('row g8')}>
        <Go onClick={onOpen}>Open</Go>
        {bot && f.kind === 'file' ? (
          <button
            type="button"
            className={p('btn subtle sm')}
            onClick={() => {
              onClose();
              command('open:lobstack');
              void giveTo(actions, bot.id, [f.path]);
            }}
          >
            Ask an Agent
          </button>
        ) : null}
      </div>
    </div>
  );
}
