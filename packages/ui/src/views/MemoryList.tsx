import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  isListedMemory,
  MEMORY_KIND_LABEL,
  memoryBucket,
  memoryDay,
  memoryDisplay,
  type MemoryEvent,
  type MemoryItem,
  type MemoryScope,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Collapsible } from '../components/Collapsible.js';
import { OverflowMenu } from '../components/Menu.js';
import { Bookmark, Download, Pencil, Plus, Search } from '../components/Icon.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { Group, Pill } from './settings/ui.js';
import './memory.css';

/**
 * Everything agents remember, grouped the way a person thinks about it
 * (docs/design/memory-for-everyone.md):
 *
 *   About you             the person, on this computer only
 *   About your business   what every agent reads (the knowledge editor)
 *   <Agent>               what it knows, then what it has done
 *
 * One search box and four chips instead of two dropdowns; each group folds
 * with its count showing, so a workspace with hundreds of past jobs is a page
 * of headings, not a page of cards. A line is shown whole, clamped to three
 * lines with "Show more", never cut in the data.
 *
 * The text views (an agent's Notes, the knowledge editor) are the same lines:
 * editing here rewrites the line there, and the other way round.
 */

const ACTION_LABEL: Record<MemoryEvent['action'], string> = {
  create: 'Added',
  edit: 'Changed',
  forget: 'Forgotten',
  restore: 'Restored',
  pin: 'Pinned',
  unpin: 'Unpinned',
  use: 'Used in a conversation',
  export: 'Exported',
  import: 'Imported',
};

export type MemoryFilter = 'all' | 'pinned' | 'facts' | 'history';

const FILTERS: Array<{ id: MemoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'facts', label: 'Facts' },
  { id: 'history', label: 'History' },
];

/** More than this many lines in total and the agents' groups start folded. */
const FOLD_OVER = 15;
/** Past jobs shown before "Show all". Newest first. */
const HISTORY_PREVIEW = 3;

/** A line as a person reads it: no bullet, no markers (the pin has its own button). */
export function readable(text: string): string {
  return memoryDisplay({ text, kind: 'fact', pinned: false }).text;
}

/** True when an item passes the chips, the search and the forgotten switch. */
export function memoryMatches(it: MemoryItem, filter: MemoryFilter, query: string, showForgotten: boolean): boolean {
  if (!isListedMemory(it)) return false;
  if (!showForgotten && it.forgottenAt) return false;
  if (filter === 'pinned' && !it.pinned) return false;
  if (filter === 'facts' && it.kind === 'episode') return false;
  if (filter === 'history' && it.kind !== 'episode') return false;
  const q = query.trim().toLowerCase();
  return !q || it.text.toLowerCase().includes(q);
}

/** Pinned first, then the person's order; past jobs newest first. */
export function memoryOrder(list: readonly MemoryItem[]): MemoryItem[] {
  return [...list].sort((a, b) => {
    if (a.kind === 'episode' && b.kind === 'episode') return b.createdAt.localeCompare(a.createdAt);
    return Number(b.pinned) - Number(a.pinned) || a.ord - b.ord || a.createdAt.localeCompare(b.createdAt);
  });
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function MemoryList({ knowledge }: { knowledge?: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [userAvailable, setUserAvailable] = useState(true);
  const [filter, setFilter] = useState<MemoryFilter>('all');
  const [query, setQuery] = useState('');
  const [showForgotten, setShowForgotten] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const got = await actions.ask('memory.list', { includeForgotten: true });
    if (got) {
      setItems(got.items);
      setUserAvailable(got.userAvailable);
    }
  }, [actions]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => actions.listen('memory.changed', () => void load()), [actions, load]);

  const botName = useCallback((id: string) => state.bots.find((b) => b.id === id)?.name ?? 'A deleted agent', [state.bots]);
  const by = useCallback(
    (it: MemoryItem): string | null => {
      if (it.source === 'migration') return null;
      if (it.createdBy.kind === 'person') return 'you';
      if (it.createdBy.kind === 'bot') return it.scope === 'bot' && it.createdBy.id === it.scopeId ? null : botName(it.createdBy.id);
      return null;
    },
    [botName],
  );

  const listed = useMemo(() => (items ?? []).filter((it) => isListedMemory(it) && (showForgotten || !it.forgottenAt)), [items, showForgotten]);
  const shown = useMemo(() => listed.filter((it) => memoryMatches(it, filter, query, showForgotten)), [listed, filter, query, showForgotten]);
  const narrowed = filter !== 'all' || query.trim() !== '';

  const counts = useMemo(
    () => ({
      all: listed.length,
      pinned: listed.filter((i) => i.pinned).length,
      facts: listed.filter((i) => i.kind !== 'episode').length,
      history: listed.filter((i) => i.kind === 'episode').length,
    }),
    [listed],
  );

  const groups = useMemo(() => {
    const of = (pred: (i: MemoryItem) => boolean): MemoryItem[] => memoryOrder(shown.filter(pred));
    const agents = new Map<string, { knows: MemoryItem[]; done: MemoryItem[] }>();
    for (const it of shown.filter((i) => i.scope === 'bot')) {
      const a = agents.get(it.scopeId) ?? { knows: [], done: [] };
      (it.kind === 'episode' ? a.done : a.knows).push(it);
      agents.set(it.scopeId, a);
    }
    // Agents with nothing remembered yet are named on one line, not given a group each.
    const quiet = narrowed ? [] : state.bots.filter((b) => !agents.has(b.id)).map((b) => b.name).sort((a, b) => a.localeCompare(b));
    const ordered = [...agents]
      .map(([id, a]) => ({ id, name: botName(id), knows: memoryOrder(a.knows), done: memoryOrder(a.done) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      you: of((i) => i.scope === 'user'),
      business: of((i) => i.scope === 'workspace'),
      agents: ordered,
      quiet,
      other: (['client', 'repo', 'thread'] as const)
        .map((scope) => ({ scope, list: of((i) => memoryBucket(i) === scope) }))
        .filter((g) => g.list.length > 0),
    };
  }, [shown, state.bots, botName, narrowed]);

  async function exportAs(format: 'md' | 'json'): Promise<void> {
    const got = await actions.ask('memory.export', {});
    if (!got) return;
    const stamp = new Date().toISOString().slice(0, 10);
    // One file per click, each with the right name: two save dialogs in a row is how a .md ended up named .json.
    if (format === 'md') await saveBytesAs(`lobstack-memory-${stamp}.md`, new TextEncoder().encode(got.markdown), 'text/markdown');
    else await saveBytesAs(`lobstack-memory-${stamp}.json`, new TextEncoder().encode(got.json), 'application/json');
  }

  async function importFile(file: File): Promise<void> {
    const got = await actions.ask('memory.import', { json: await file.text() });
    if (!got) return;
    actions.store.toast(
      'info',
      got.imported === 0
        ? `Nothing new to import${got.skipped ? `: ${got.skipped} already here or for agents this workspace does not have` : ''}.`
        : `Imported ${got.imported} ${got.imported === 1 ? 'memory' : 'memories'}${got.skipped ? `, skipped ${got.skipped}` : ''}.`,
    );
    await load();
  }

  if (!items) return <p className="hint">Loading memory…</p>;

  const fold = listed.length > FOLD_OVER && !narrowed;
  // Remounting the groups when a search starts or ends opens every group that has a match, and folds them again after.
  const mode = narrowed ? 'narrowed' : 'browse';
  const nothing = narrowed && shown.length === 0;

  return (
    <div className="mem">
      <div className="mem__bar" role="search">
        <label className="sx-search mem__search">
          <Search size={13} />
          <input
            className="mem__search-input"
            type="search"
            placeholder="Search memory"
            aria-label="Search memory"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="mem__chips" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`mem__chip${filter === f.id ? ' is-on' : ''}`}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {f.label} <span className="mem__chip-n">{counts[f.id]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="mem__under">
        <label className="mem__toggle">
          <input type="checkbox" checked={showForgotten} onChange={(e) => setShowForgotten(e.target.checked)} />
          Show forgotten
        </label>
        <div className="mem__bar-end">
          <OverflowMenu
            label="Export memory"
            triggerClassName="sx-pill"
            trigger={
              <>
                <Download size={12} /> Export
              </>
            }
            items={[
              { label: 'Readable copy (.md)', onSelect: () => void exportAs('md') },
              { label: 'Backup to import later (.json)', onSelect: () => void exportAs('json') },
            ]}
          />
          <Pill onClick={() => fileInput.current?.click()} label="Import a memory backup (.json)">
            Import
          </Pill>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f);
            }}
          />
        </div>
      </div>

      {nothing ? (
        <p className="mem__empty mem__empty--page" role="status">
          {query.trim() ? `No memory matches “${query.trim()}”.` : emptyFor(filter)}
        </p>
      ) : null}

      {!narrowed || groups.you.length ? (
        <Group label="About you" note={narrowed ? undefined : 'On this computer only. Every agent reads it, in every workspace. An agent asks before adding to it.'}>
          {userAvailable ? (
            <>
              {narrowed ? null : <AddLine scope="user" placeholder="Add something about you, like “Based in Chicago” or “Prefers short answers”" />}
              <ItemList label="About you" items={groups.you} by={by} empty="Nothing yet. Add something every agent should know about you." />
            </>
          ) : (
            <p className="hint err sx-card__msg">Your personal memory file could not be opened. The log says why.</p>
          )}
        </Group>
      ) : null}

      {narrowed ? (
        groups.business.length ? (
          <Group label="About your business">
            <ItemList label="About your business" items={groups.business} by={by} empty="" />
          </Group>
        ) : null
      ) : (
        knowledge
      )}

      {groups.agents.length || groups.quiet.length ? (
        <section className="mem__agents" aria-label="What each agent knows and has done">
          <h3 className="sx-group__label mem__agents-label">Your agents</h3>
          <div className="sx-card mem__agents-card">
            {groups.agents.map((a) => (
              <Collapsible
                key={`${a.id}:${mode}:${fold}`}
                className="collapse--sub mem__sec"
                level="h3"
                label={a.name}
                defaultOpen={!fold}
                summary={summaryFor(a.knows.length, a.done.length)}
              >
                <AgentMemory name={a.name} knows={a.knows} done={a.done} by={by} narrowed={narrowed} />
              </Collapsible>
            ))}
            {groups.quiet.length ? (
              <p className="mem__quiet">
                Nothing remembered yet: {groups.quiet.join(', ')}. Agents remember as they work and as you correct them.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {groups.other.map((g) => (
        <Group key={g.scope} label={OTHER_LABEL[g.scope]}>
          <ItemList
            label={OTHER_LABEL[g.scope]}
            items={g.list}
            by={by}
            empty=""
            place={(it) => (g.scope === 'client' ? `For ${it.scopeId}` : g.scope === 'repo' ? `For ${state.repos.find((r) => r.id === it.scopeId)?.name ?? 'a removed repository'}` : null)}
          />
        </Group>
      ))}
    </div>
  );
}

const OTHER_LABEL: Record<'client' | 'repo' | 'thread', string> = {
  client: 'For clients',
  repo: 'For repositories',
  thread: 'For single conversations',
};

function emptyFor(filter: MemoryFilter): string {
  if (filter === 'pinned') return 'Nothing is pinned. Pin a line to make sure agents always see it.';
  if (filter === 'history') return 'No past jobs yet. Agents keep a short record after each finished job.';
  if (filter === 'facts') return 'No facts yet. Agents add them as you correct them, or add one yourself.';
  return 'Nothing remembered yet.';
}

function summaryFor(knows: number, done: number): string {
  if (knows === 0 && done === 0) return 'Nothing yet';
  return [knows ? `knows ${count(knows, 'thing', 'things')}` : null, done ? count(done, 'past job', 'past jobs') : null].filter(Boolean).join(' · ');
}

function AgentMemory({
  name,
  knows,
  done,
  by,
  narrowed,
}: {
  name: string;
  knows: MemoryItem[];
  done: MemoryItem[];
  by: (it: MemoryItem) => string | null;
  narrowed: boolean;
}): JSX.Element {
  const [allHistory, setAllHistory] = useState(false);
  const history = allHistory || narrowed ? done : done.slice(0, HISTORY_PREVIEW);
  return (
    <div className="mem__agent">
      {knows.length || !narrowed ? (
        <div className="mem__sub">
          <h4 className="mem__sub-title">What {name} knows</h4>
          <ItemList
            label={`What ${name} knows`}
            items={knows}
            by={by}
            empty={`Nothing yet. ${name} adds facts here when you correct it, and you can add them on its profile.`}
          />
        </div>
      ) : null}
      {done.length || !narrowed ? (
        <div className="mem__sub">
          <h4 className="mem__sub-title">What {name} has done</h4>
          <ItemList label={`What ${name} has done`} items={history} by={by} empty={`No past jobs yet. ${name} keeps a short record after each finished job.`} />
          {done.length > history.length ? (
            <button type="button" className="linkish mem__more-jobs" onClick={() => setAllHistory(true)}>
              Show all {done.length} past jobs
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ItemList({
  label,
  items,
  by,
  empty,
  place,
}: {
  label: string;
  items: MemoryItem[];
  by: (it: MemoryItem) => string | null;
  empty: string;
  place?: (it: MemoryItem) => string | null;
}): JSX.Element {
  return (
    <ul className="mem__list" aria-label={label}>
      {items.length === 0 && empty ? <li className="mem__empty">{empty}</li> : null}
      {items.map((it) => (
        <Row key={it.id} item={it} by={by(it)} place={place?.(it) ?? null} />
      ))}
    </ul>
  );
}

function AddLine({ scope, placeholder }: { scope: MemoryScope; placeholder: string }): JSX.Element {
  const actions = useActions();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  async function add(): Promise<void> {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    const got = await actions.ask('memory.create', { scope, text: t });
    setBusy(false);
    if (got) setText('');
  }
  return (
    <form
      className="mem__add"
      onSubmit={(e) => {
        e.preventDefault();
        void add();
      }}
    >
      <input
        className="field"
        value={text}
        maxLength={1000}
        placeholder={placeholder}
        aria-label="New memory about you"
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" className="btn btn--sm" disabled={!text.trim() || busy}>
        <Plus size={12} /> Add
      </button>
    </form>
  );
}

/** The quiet line under an item: what it is, when, and how much it is used. */
export function metaLine(item: MemoryItem, by: string | null, place: string | null = null): string[] {
  const d = memoryDisplay(item);
  return [
    item.kind === 'episode' ? 'Past job' : MEMORY_KIND_LABEL[item.kind],
    memoryDay(item.createdAt),
    place,
    by && item.kind !== 'episode' ? `added by ${by}` : null,
    item.useCount > 0 ? (item.useCount === 1 ? 'used once' : `used ${item.useCount} times`) : null,
    d.unverified ? 'not yet confirmed' : null,
    item.forgottenAt ? `forgotten ${memoryDay(item.forgottenAt)}` : null,
  ].filter((x): x is string => Boolean(x));
}

function Row({ item, by, place }: { item: MemoryItem; by: string | null; place: string | null }): JSX.Element {
  const actions = useActions();
  const d = memoryDisplay(item);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(d.text);
  const [trail, setTrail] = useState<MemoryEvent[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const textRef = useRef<HTMLParagraphElement>(null);
  const forgotten = Boolean(item.forgottenAt);
  const editable = !forgotten && item.kind !== 'episode';

  // "Show more" only when the clamp actually hides something: measured, not guessed from the length.
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || expanded) return undefined;
    const measure = (): void => setOverflows(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [d.text, expanded, editing]);

  async function save(): Promise<void> {
    setEditing(false);
    // One line, without a regex over whitespace (see core tidyBlankLines).
    const next = draft.split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
    if (!next || next === d.text) {
      setDraft(d.text);
      return;
    }
    // Keep the bullet and the markers the line had, so the Notes text reads the same.
    const bullet = /^\s*[-*+]\s+/.exec(item.text)?.[0] ?? '';
    const pin = /^\s*(?:[-*+]\s+)?\[pin\]/i.test(item.text) ? '[pin] ' : '';
    await actions.ask('memory.update', { id: item.id, text: `${bullet}${pin}${next}` });
  }

  async function why(): Promise<void> {
    if (trail) {
      setTrail(null);
      return;
    }
    const got = await actions.ask('memory.events', { id: item.id });
    if (got) setTrail(got.events);
  }

  const meta = metaLine(item, by, place);

  return (
    <li className={`mem__row${forgotten ? ' is-forgotten' : ''}${item.pinned ? ' is-pinned' : ''}`}>
      <button
        type="button"
        className={`mem__pin${item.pinned ? ' is-on' : ''}`}
        aria-pressed={item.pinned}
        aria-label={item.pinned ? 'Pinned: always given to the agent. Unpin' : 'Pin: always give this to the agent'}
        title={item.pinned ? 'Pinned: always given to the agent' : 'Pin so the agent always sees it'}
        disabled={forgotten}
        onClick={() => void actions.ask('memory.update', { id: item.id, pinned: !item.pinned })}
      >
        <Bookmark size={13} />
      </button>
      <div className="mem__body">
        {editing ? (
          <textarea
            className="field mem__edit"
            autoFocus
            rows={Math.min(6, Math.max(2, Math.ceil(draft.length / 80)))}
            value={draft}
            maxLength={1000}
            aria-label="Edit memory"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void save()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
              if (e.key === 'Escape') {
                setDraft(d.text);
                setEditing(false);
              }
            }}
          />
        ) : (
          <>
            <p ref={textRef} className={`mem__text${expanded ? '' : ' is-clamped'}`}>
              {d.text}
            </p>
            {overflows || expanded ? (
              <button type="button" className="linkish mem__more" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
                {expanded ? 'Show less' : 'Show more'}
              </button>
            ) : null}
          </>
        )}
        <div className="mem__foot">
          <p className="mem__meta">
            {meta.map((m) => (
              <span key={m} className={m === 'not yet confirmed' ? 'mem__unconfirmed' : undefined} title={m === 'not yet confirmed' ? 'Picked up while reading outside content, like a web page or an email. Check it before relying on it.' : undefined}>
                {m}
              </span>
            ))}
          </p>
          <div className="mem__actions">
            {editable ? (
              <button type="button" className="btn btn--quiet btn--sm" aria-label="Edit" title="Edit" onClick={() => setEditing(true)}>
                <Pencil size={12} />
              </button>
            ) : null}
            <button type="button" className="btn btn--quiet btn--sm" aria-expanded={Boolean(trail)} title="Where this came from" onClick={() => void why()}>
              Why?
            </button>
            {forgotten ? (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => void actions.ask('memory.restore', { id: item.id })}>
                Restore
              </button>
            ) : (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => void actions.ask('memory.forget', { id: item.id })}>
                Forget
              </button>
            )}
          </div>
        </div>
        {trail ? (
          <ol className="mem__trail" aria-label="History">
            {trail
              .filter((e, i, all) => e.action !== 'use' || i === all.findLastIndex((x) => x.action === 'use'))
              .map((e) => (
                <li key={e.id}>
                  <span className="mem__trail-when">{memoryDay(e.at)}</span>{' '}
                  {e.action === 'use'
                    ? `Used in conversations ${trail.filter((x) => x.action === 'use').length} times, last on this day`
                    : `${ACTION_LABEL[e.action]} by ${e.actor.kind === 'person' ? 'you' : e.actor.kind === 'bot' ? 'an agent' : 'Lobstack'}`}
                  {e.action === 'edit' && e.before && e.after ? (
                    <span className="mem__trail-diff">
                      {' '}
                      “{readable(e.before)}” → “{readable(e.after)}”
                    </span>
                  ) : null}
                  {e.runId ? (
                    <>
                      {' · '}
                      <button type="button" className="linkish" onClick={() => actions.setView({ kind: 'run', runId: e.runId! })}>
                        Open the run
                      </button>
                    </>
                  ) : null}
                </li>
              ))}
          </ol>
        ) : null}
      </div>
    </li>
  );
}
