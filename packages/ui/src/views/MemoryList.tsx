import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isStructuralLine, type MemoryEvent, type MemoryItem, type MemoryKind, type MemoryScope } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Select, type SelectOption } from '../components/Select.js';
import { Bookmark, Plus } from '../components/Icon.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import './memory.css';

/**
 * Everything a bot remembers, one line at a time, with where each line came
 * from -- and the person's own memory above it.
 *
 * The text views (a bot's Notes, Shared knowledge below) still work and are
 * the same lines: editing here rewrites the line there, and the other way
 * round. This page is for what text cannot show: who wrote a line, when, from
 * which conversation, how often it is used, and the history behind "why does
 * the bot know this?".
 */

const KIND_LABEL: Record<MemoryKind, string> = {
  fact: 'Fact',
  preference: 'Preference',
  decision: 'Decision',
  lesson: 'Lesson',
  taste: 'Taste',
  episode: 'Episode',
};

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

type ScopeFilter = 'all' | 'user' | 'workspace' | 'thread' | 'client' | 'repo' | `bot:${string}`;

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/** A line as a person reads it: no bullet, no pin marker (the pin has its own button). */
export function readable(text: string): string {
  return text.replace(/^\s*[-*+]\s+/, '').replace(/^\[pin\]\s*/i, '').trim();
}

export function MemoryList(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [userAvailable, setUserAvailable] = useState(true);
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [kind, setKind] = useState<MemoryKind | 'all'>('all');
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

  const botName = useCallback(
    (id: string) => state.bots.find((b) => b.id === id)?.name ?? 'A removed agent',
    [state.bots],
  );
  const whose = useCallback(
    (it: MemoryItem): string => {
      if (it.scope === 'user') return 'About you';
      if (it.scope === 'workspace') return 'Workspace knowledge';
      if (it.scope === 'thread') return 'One conversation';
      // A client's id is its tag ("acme-corp"); a repo's is its id, named from the workspace's repos.
      if (it.scope === 'client') return `For client ${it.scopeId}`;
      if (it.scope === 'repo') return `For ${state.repos.find((r) => r.id === it.scopeId)?.name ?? 'a removed repository'}`;
      // An episode sits in a bot's scope but is a record of a past job, not a line in its notes.
      if (it.kind === 'episode') return `${botName(it.scopeId)}’s past jobs`;
      return `${botName(it.scopeId)}’s notes`;
    },
    [botName, state.repos],
  );
  const by = useCallback(
    (it: MemoryItem): string => {
      if (it.createdBy.kind === 'person') return 'you';
      if (it.createdBy.kind === 'bot') return botName(it.createdBy.id);
      return 'Lobstack';
    },
    [botName],
  );

  const scopeOptions: SelectOption<ScopeFilter>[] = useMemo(
    () => [
      { value: 'all', label: 'Everywhere' },
      { value: 'user', label: 'About you' },
      { value: 'workspace', label: 'Workspace knowledge' },
      ...state.bots.map((b) => ({ value: `bot:${b.id}` as ScopeFilter, label: `${b.name}’s notes` })),
      { value: 'thread', label: 'Single conversations' },
      { value: 'client', label: 'Clients' },
      { value: 'repo', label: 'Repositories' },
    ],
    [state.bots],
  );
  const kindOptions: SelectOption<MemoryKind | 'all'>[] = [
    { value: 'all', label: 'Every kind' },
    ...(Object.keys(KIND_LABEL) as MemoryKind[]).map((k) => ({ value: k, label: KIND_LABEL[k] })),
  ];

  const shown = useMemo(() => {
    if (!items) return [];
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (it.scope === 'user') return false; // listed in its own section
      if (isStructuralLine(it.text)) return false; // a heading in Notes, not a memory
      if (!showForgotten && it.forgottenAt) return false;
      if (scope === 'user') return false;
      if (scope === 'workspace' && it.scope !== 'workspace') return false;
      if (scope === 'thread' && it.scope !== 'thread') return false;
      if (scope === 'client' && it.scope !== 'client') return false;
      if (scope === 'repo' && it.scope !== 'repo') return false;
      if (scope.startsWith('bot:') && !(it.scope === 'bot' && it.scopeId === scope.slice(4))) return false;
      if (kind !== 'all' && it.kind !== kind) return false;
      if (q && !it.text.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, scope, kind, query, showForgotten]);

  const mine = useMemo(
    () => (items ?? []).filter((it) => it.scope === 'user' && (showForgotten || !it.forgottenAt)),
    [items, showForgotten],
  );

  async function exportAll(): Promise<void> {
    const got = await actions.ask('memory.export', {});
    if (!got) return;
    const stamp = new Date().toISOString().slice(0, 10);
    await saveBytesAs(`lobstack-memory-${stamp}.json`, new TextEncoder().encode(got.json), 'application/json');
    await saveBytesAs(`lobstack-memory-${stamp}.md`, new TextEncoder().encode(got.markdown), 'text/markdown');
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

  return (
    <div className="mem">
      <section className="sect">
        <div className="mem__head">
          <h3 className="sect__title">About you</h3>
          <div className="mem__head-actions">
            <button type="button" className="btn btn--sm" onClick={() => void exportAll()}>
              Export
            </button>
            <button type="button" className="btn btn--sm" onClick={() => fileInput.current?.click()}>
              Import
            </button>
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
        <p className="hint">
          Kept on this computer and read by every agent in every workspace. Never synced, never shared. An agent
          asks you before it adds anything here.
        </p>
        {userAvailable ? (
          <>
            <AddLine scope="user" placeholder="Add something about you: “Based in Chicago”, “Prefers short answers”" />
            <ul className="mem__list" aria-label="About you">
              {mine.length === 0 ? <li className="mem__empty">Nothing yet.</li> : null}
              {mine.map((it) => (
                <Row key={it.id} item={it} whose={whose(it)} by={by(it)} />
              ))}
            </ul>
          </>
        ) : (
          <p className="hint err">Your personal memory file could not be opened, so this section is unavailable. The log says why.</p>
        )}
      </section>

      <section className="sect">
        <h3 className="sect__title">Everything agents remember</h3>
        <div className="mem__filters">
          <input
            className="field mem__search"
            type="search"
            placeholder="Search memory"
            aria-label="Search memory"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select value={scope} options={scopeOptions} onChange={setScope} ariaLabel="Where" className="mem__select" />
          <Select value={kind} options={kindOptions} onChange={setKind} ariaLabel="Kind" className="mem__select" />
          <label className="mem__toggle">
            <input type="checkbox" checked={showForgotten} onChange={(e) => setShowForgotten(e.target.checked)} />
            Show forgotten
          </label>
        </div>
        <ul className="mem__list" aria-label="Memories">
          {shown.length === 0 ? (
            <li className="mem__empty">
              {query || scope !== 'all' || kind !== 'all' ? 'Nothing matches.' : 'Nothing remembered yet. Agents add notes as you correct them.'}
            </li>
          ) : null}
          {shown.map((it) => (
            <Row key={it.id} item={it} whose={whose(it)} by={by(it)} />
          ))}
        </ul>
      </section>
    </div>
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
        aria-label="New memory"
        onChange={(e) => setText(e.target.value)}
      />
      <button type="submit" className="btn btn--sm" disabled={!text.trim() || busy}>
        <Plus size={12} /> Add
      </button>
    </form>
  );
}

function Row({ item, whose, by }: { item: MemoryItem; whose: string; by: string }): JSX.Element {
  const actions = useActions();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(readable(item.text));
  const [trail, setTrail] = useState<MemoryEvent[] | null>(null);
  const forgotten = Boolean(item.forgottenAt);

  async function save(): Promise<void> {
    setEditing(false);
    const next = draft.trim();
    if (!next || next === readable(item.text)) {
      setDraft(readable(item.text));
      return;
    }
    // Keep the bullet the line had, so the Notes text reads the same.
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

  return (
    <li className={`mem__row${forgotten ? ' is-forgotten' : ''}`}>
      <button
        type="button"
        className={`mem__pin${item.pinned ? ' is-on' : ''}`}
        aria-pressed={item.pinned}
        aria-label={item.pinned ? 'Unpin: may be left out when memory is over budget' : 'Pin: always kept, whatever the budget'}
        title={item.pinned ? 'Pinned: always kept' : 'Pin to always keep'}
        disabled={forgotten}
        onClick={() => void actions.ask('memory.update', { id: item.id, pinned: !item.pinned })}
      >
        <Bookmark size={13} />
      </button>
      <div className="mem__body">
        {editing ? (
          <input
            className="field mem__edit"
            autoFocus
            value={draft}
            maxLength={1000}
            aria-label="Edit memory"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void save()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                setDraft(readable(item.text));
                setEditing(false);
              }
            }}
          />
        ) : (
          <button type="button" className="mem__text" disabled={forgotten} onClick={() => setEditing(true)} title="Click to edit">
            {readable(item.text)}
          </button>
        )}
        <p className="mem__meta">
          <span>{KIND_LABEL[item.kind]}</span>
          <span>{whose}</span>
          <span>
            {item.source === 'migration' ? `From the notes as they were, ${day(item.createdAt)}` : `Added by ${by}, ${day(item.createdAt)}`}
          </span>
          {item.useCount > 0 ? <span>Used {item.useCount === 1 ? 'once' : `${item.useCount} times`}</span> : null}
          {forgotten ? <span>Forgotten {day(item.forgottenAt!)}</span> : null}
        </p>
        {trail ? (
          <ol className="mem__trail" aria-label="History">
            {trail
              .filter((e, i, all) => e.action !== 'use' || i === all.findLastIndex((x) => x.action === 'use'))
              .map((e) => (
                <li key={e.id}>
                  <span className="mem__trail-when">{day(e.at)}</span>{' '}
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
      <div className="mem__actions">
        <button type="button" className="btn btn--quiet btn--sm" aria-expanded={Boolean(trail)} onClick={() => void why()}>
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
    </li>
  );
}
