import { useEffect, useMemo, useRef, useState } from 'react';
import type { HistoryHit } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { fuzzyScore } from '../../lib/fuzzy.js';
import { useNavHistory } from '../../lib/navHistory.js';
import { useRail } from '../../lib/railState.js';
import { messageEntries, paletteGroups, type Entry, type Group } from '../../components/CommandPalette.js';
import { BotSigil } from '../../components/Sigil.js';
import { DESK_APPS } from '../apps.js';
import { agentFor, handTo } from '../ask.js';
import { AppIcon, G, p } from '../p.js';
import { Older } from '../parts.js';
import type { AppId } from '../windows.js';

/** The one search box: give an agent a job, or find anything. */

const CHIPS = ['All', 'Agents', 'Apps', 'Conversations', 'Settings', 'Actions'] as const;
type Chip = (typeof CHIPS)[number];

interface Row extends Entry {
  chip: Exclude<Chip, 'All'>;
  heading: string;
  /** A bigger picture, for the preview. */
  big?: JSX.Element;
  go: string;
}

/** Reads like a job or a question, so asking comes first; a name comes last. */
export const readsLikeAJob = (q: string): boolean =>
  /\?$|^(what|when|who|how|why|which|can|is|are|did)\b/i.test(q) || (/^(pay|send|email|find|book|draft|write|reply|schedule|compare|check|prepare|remind|post|fix|review|look|sort|tell|get|cancel|invite|make|create)\b.+/i.test(q) && q.split(/\s+/).length > 2);

export function SearchPanel({ onApp }: { onApp: (app: AppId) => void }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const history = useNavHistory();
  const rail = useRail();
  const open = state.paletteOpen;
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<Chip>('All');
  const [index, setIndex] = useState(0);
  const [found, setFound] = useState<{ query: string; hits: HistoryHit[] }>({ query: '', hits: [] });
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim();

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setChip('All');
    setIndex(0);
    void actions.refreshCatalog();
  }, [open, actions]);

  useEffect(() => {
    if (!open || q.length < 3) {
      setFound({ query: '', hits: [] });
      return undefined;
    }
    const t = setTimeout(() => {
      actions.transport.request('history.search', { query: q, limit: 8 }).then(
        (r) => setFound({ query: q, hits: r.hits }),
        () => setFound({ query: q, hits: [] }),
      );
    }, 180);
    return () => clearTimeout(t);
  }, [q, open, actions]);

  const bots = state.bots.filter((b) => !b.archived);
  const rows = useMemo<Row[]>(() => {
    if (!open) return [];
    const base: Group[] = paletteGroups(state, actions, history, rail, query);
    const of = (g: Group): Row[] =>
      g.entries.map((e) => {
        const chipOf: Row['chip'] = g.heading === 'Agents' ? 'Agents' : g.heading === 'Teams' || g.heading === 'Recent' ? 'Conversations' : g.heading === 'Actions' ? 'Actions' : 'Settings';
        return { ...e, chip: chipOf, heading: g.heading === 'Go to' ? 'Places and Settings' : g.heading, go: e.botId ? `Talk to ${e.label}` : 'Open', ...(e.botId ? { big: <BotSigil id={e.botId} name={e.label} size={48} /> } : {}) };
      });
    const apps: Row[] = DESK_APPS.filter((a) => !a.quiet).map((a) => ({ a, s: q ? fuzzyScore(q, a.name, a.note, []) : 1 }))
      .filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s)
      .map(({ a }) => ({ id: `app-${a.id}`, label: a.name, hint: a.note, glyph: <AppIcon src={a.icon} size={22} />, big: <AppIcon src={a.icon} size={56} />, chip: 'Apps', heading: 'Apps', go: 'Open', run: () => onApp(a.id) }));
    const messages: Row[] = messageEntries(state, actions, found.query === q ? found.hits : []).map((e) => ({ ...e, chip: 'Conversations', heading: 'Conversations', go: 'Open the Conversation' }));
    if (!q) return [...base.filter((g) => g.heading === 'Recent' || g.heading === 'Agents').flatMap(of), ...(chip === 'All' ? [] : apps), ...(chip === 'All' ? [] : base.filter((g) => g.heading !== 'Recent' && g.heading !== 'Agents').flatMap(of))];
    const all = [...base.flatMap(of), ...apps, ...messages];
    // Agents and apps first, then where to go, what to do, and what was said.
    const at = ['Agents', 'Apps', 'Teams', 'Places and Settings', 'Actions', 'Conversations'];
    return all.sort((x, y) => at.indexOf(x.heading) - at.indexOf(y.heading));
  }, [open, state, actions, history, rail, query, q, found, chip, history.getVersion()]);

  const agent = q.length >= 4 && chip === 'All' ? agentFor(q, bots) : undefined;
  const shown = useMemo(() => {
    const some = chip === 'All' ? rows.filter((r, i, l) => l.slice(0, i).filter((x) => x.heading === r.heading).length < 4) : rows.filter((r) => r.chip === chip).slice(0, 50);
    if (!agent) return some;
    const ask: Row = {
      id: 'ask',
      label: `Ask ${agent.name}: “${q}”`,
      hint: 'Asks before anything that can’t be undone',
      glyph: <BotSigil id={agent.id} name={agent.name} size={22} />,
      big: <BotSigil id={agent.id} name={agent.name} size={48} />,
      chip: 'Agents',
      heading: '',
      go: `Ask ${agent.name}`,
      run: () => void handTo(actions, agent.id, q),
    };
    return readsLikeAJob(q) || some.length === 0 ? [ask, ...some] : [...some, ask];
  }, [rows, chip, agent, q, actions]);

  const at = shown.length === 0 ? -1 : Math.min(index, shown.length - 1);
  const one = shown[at];
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  if (!open) return null;

  const close = (): void => actions.store.setPalette(false);
  const choose = (row: Row | undefined): void => {
    if (!row) return;
    close();
    row.run();
  };

  return (
    <div id="srch" role="dialog" aria-label="Search" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className={p('sr-box')}>
        <label className={p('sr-in')}>
          <G i="search" s={20} />
          <input
            autoFocus
            id="sr-q"
            role="combobox"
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
                setIndex(Math.max(0, Math.min(shown.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(one);
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                close();
              }
            }}
          />
          <span className={p('key')}>Esc</span>
        </label>
        <div className={p('sr-f')} role="group" aria-label="Show only">
          {CHIPS.map((c) => (
            <button
              key={c}
              type="button"
              className={p('st-chip', chip === c && 'on')}
              aria-pressed={chip === c}
              onClick={() => {
                setChip(c);
                setIndex(0);
              }}
            >
              {c}
            </button>
          ))}
        </div>
        <div className={p('sr-body')}>
          <div className={p('sr-list')} id="sr-list" role="listbox" aria-label="Results" ref={list}>
            {shown.length === 0 ? (
              <div className={p('sr-none')}>
                <b>{q ? `Nothing called “${q}”` : 'Nothing here yet'}</b>
                <span className={p('muted')}>Try fewer words, or ask an agent</span>
              </div>
            ) : null}
            {shown.map((r, i) => (
              <div key={`${r.heading}:${r.id}`} role="presentation" style={{ display: 'contents' }}>
                {r.heading && shown[i - 1]?.heading !== r.heading ? (
                  <div className={p('sr-g')} aria-hidden="true">
                    {r.heading}
                  </div>
                ) : null}
                <button type="button" id={`sr-${i}`} role="option" aria-selected={i === at} tabIndex={-1} className={p('sr-r', i === at && 'on', r.id === 'ask' && 'sr-ask')} onPointerMove={() => i !== at && setIndex(i)} onClick={() => choose(r)}>
                  <Older className="os-glyph">{r.glyph}</Older>
                  <span className={p('two grow')}>
                    <span className={p('clip')}>{r.parts ? r.parts.map((x, k) => (x.hit ? <strong key={k}>{x.text}</strong> : <span key={k}>{x.text}</span>)) : r.label}</span>
                    <small className={p('muted clip')}>{r.hint}</small>
                  </span>
                  {i === at ? <span className={p('key')}>Enter</span> : null}
                </button>
              </div>
            ))}
          </div>
          <div className={p('sr-side')}>
            {one ? (
              <div className={p('sr-pv')}>
                {one.big ?? <Older className="os-glyph os-glyph--big">{one.glyph}</Older>}
                <b>{one.label}</b>
                <p className={p('muted')}>{one.id === 'ask' ? `${agent!.name} uses only what you’ve given it, and asks before it pays, sends or deletes` : one.hint}</p>
                <div className={p('row g8')}>
                  <button type="button" className={p('btn white sm')} onClick={() => choose(one)}>
                    {one.go}
                  </button>
                </div>
              </div>
            ) : (
              <div className={p('sr-empty')}>
                <G i="search" s={28} w={1.3} />
                <span className={p('muted')}>Give an agent a job, ask a question, or find agents, apps, conversations and settings</span>
              </div>
            )}
          </div>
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
