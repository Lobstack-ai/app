import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isListedMemory, memoryBucket, type MemoryItem, type MemoryScope } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { plain, useTaste } from '../../../components/TastePanel.js';
import { saveBytesAs } from '../../../lib/attachmentUrl.js';
import { memoryMatches, memoryOrder, readable, type MemoryFilter } from '../../../views/MemoryList.js';
import { KNOWLEDGE_PLACEHOLDER, knowledgeCostHint } from '../../../views/settings/MemorySection.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Pop } from '../../parts.js';
import { Lead, Quiet, Scard, Sh3, Shl, Srow, Trow, Waiting } from './rows.js';

/** Privacy and Security › What Agents Remember: about you, your company, and each agent. */

const FILTERS: ReadonlyArray<readonly [MemoryFilter, string]> = [
  ['all', 'Everything'],
  ['pinned', 'Pinned'],
  ['facts', 'Facts'],
  ['history', 'Past Jobs'],
];
const PIN = 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7';
const STEP = 6;

export function Memory(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [items, setItems] = useState<MemoryItem[] | null>(null);
  const [mine, setMine] = useState(true);
  const [q, setQ] = useState('');
  const [show, setShow] = useState<MemoryFilter>('all');
  const [gone, setGone] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    const got = await actions.ask('memory.list', { includeForgotten: true });
    if (!got) return;
    setItems(got.items);
    setMine(got.userAvailable);
  }, [actions]);
  useEffect(() => void load(), [load]);
  useEffect(() => actions.listen('memory.changed', () => void load()), [actions, load]);
  const shown = useMemo(() => (items ?? []).filter((i) => isListedMemory(i) && memoryMatches(i, show, q, gone)), [items, show, q, gone]);
  if (!items) return <Waiting problem={null} again={load} words="Reading what agents remember…" />;
  const save = async (how: 'md' | 'json'): Promise<void> => {
    const got = await actions.ask('memory.export', {});
    if (got) await saveBytesAs(`What agents remember.${how}`, new TextEncoder().encode(how === 'md' ? got.markdown : got.json), how === 'md' ? 'text/markdown' : 'application/json');
  };
  const bring = async (f: File | undefined): Promise<void> => {
    if (!f) return;
    const got = await actions.ask('memory.import', { json: await f.text() });
    if (got) actions.store.toast('info', got.imported === 0 ? 'Nothing new in that file' : got.imported === 1 ? 'Brought in 1 note' : `Brought in ${got.imported} notes`);
  };
  const of = (test: (i: MemoryItem) => boolean): MemoryItem[] => memoryOrder(shown.filter(test));
  const narrow = q.trim() !== '' || show !== 'all';
  const bots = state.bots.filter((b) => !b.archived);
  const orphans = new Set(shown.filter((i) => i.scope === 'bot' && !bots.some((b) => b.id === i.scopeId)).map((i) => i.scopeId));
  const other = of((i) => !['user', 'workspace', 'bot'].includes(memoryBucket(i)) && i.scope !== 'bot' && i.scope !== 'user' && i.scope !== 'workspace');
  return (
    <>
      <Lead>Agents read these before they start. Change or forget any of them</Lead>
      <Scard>
        <div className={p('crow')}>
          <label className={p('search grow')}>
            <G i="search" s={14} />
            <input value={q} placeholder="Find a note" aria-label="Find a note" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
          </label>
          <Pick label="Which notes" value={show} options={FILTERS} onPick={setShow} />
          <Btn
            kind="ghost icon"
            aria-label="More"
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setMenu({ x: r.right - 220, y: r.bottom + 6 });
            }}
          >
            <G i="more" s={16} />
          </Btn>
        </div>
        <Trow name="Show forgotten notes" note="So you can bring one back" on={gone} onChange={setGone} />
      </Scard>
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Save a Copy to Read', run: () => void save('md') },
            { label: 'Save a Copy to Bring Back', run: () => void save('json') },
            null,
            { label: 'Bring Notes In…', run: () => file.current?.click() },
          ]}
        />
      ) : null}
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        className="os-file"
        tabIndex={-1}
        onChange={(e) => {
          void bring(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {narrow && shown.length === 0 ? <Quiet>No note matches that</Quiet> : null}
      {mine ? <Notes title="About You" note="On this computer only. Every agent reads it" scope="user" list={of((i) => i.scope === 'user')} hide={narrow} hint="Something about you, like “Based in Chicago”" /> : <Quiet>Your own notes couldn’t be opened. The log in Advanced says why</Quiet>}
      {narrow ? <Notes title="About Your Company" list={of((i) => i.scope === 'workspace')} hide /> : <Knowledge />}
      {bots.map((b) => (
        <Notes key={b.id} title={b.name} lead={<BotSigil id={b.id} name={b.name} size={20} />} scope="bot" scopeId={b.id} list={of((i) => i.scope === 'bot' && i.scopeId === b.id)} hide={narrow} hint={`Something ${b.name} should know`} />
      ))}
      {[...orphans].map((id) => (
        <Notes key={id} title="An agent you removed" list={of((i) => i.scopeId === id)} hide />
      ))}
      <Notes title="For One Client, Project or Conversation" list={other} hide />
      <Tastes />
    </>
  );
}

/** One group of notes. `hide`: leave it out when it has none. */
function Notes({ title, note, lead, list, scope, scopeId, hint, hide = false }: { title: string; note?: string; lead?: React.ReactNode; list: readonly MemoryItem[]; scope?: MemoryScope; scopeId?: string; hint?: string; hide?: boolean }): JSX.Element | null {
  const actions = useActions();
  const [most, setMost] = useState(STEP);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  if (hide && list.length === 0) return null;
  const add = async (): Promise<void> => {
    if (!text.trim() || !scope) return;
    if (await actions.ask('memory.create', { scope, ...(scopeId ? { scopeId } : {}), text: text.trim(), kind: 'fact' })) {
      setText('');
      setAdding(false);
    }
  };
  const forget = async (i: MemoryItem): Promise<void> => {
    if (await actions.ask('memory.forget', { id: i.id })) actions.store.toast('info', 'Forgotten', { label: 'Undo', run: () => void actions.ask('memory.restore', { id: i.id }) });
  };
  return (
    <>
      <Sh3 action={scope && !adding ? <Shl onClick={() => setAdding(true)}>Add a Note</Shl> : null}>
        {lead ? (
          <span className={p('row g8')}>
            {lead}
            {title}
          </span>
        ) : (
          title
        )}
      </Sh3>
      <Scard>
        {adding ? (
          <form
            className={p('crow')}
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <input className="os-in is-wide" autoFocus value={text} placeholder={hint} aria-label="A new note" onChange={(e) => setText(e.target.value)} />
            <Btn kind="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Btn>
            <button className={p('btn')} disabled={!text.trim()}>
              Add
            </button>
          </form>
        ) : null}
        {list.length === 0 && !adding ? <Quiet>{note ?? 'Nothing yet. It remembers as it works, and as you correct it'}</Quiet> : null}
        {list.slice(0, most).map((i) =>
          editing?.id === i.id ? (
            <form
              key={i.id}
              className={p('crow')}
              onSubmit={(e) => {
                e.preventDefault();
                if (editing.text.trim()) void actions.ask('memory.update', { id: i.id, text: editing.text.trim() }).then(() => setEditing(null));
              }}
            >
              <input
                className="os-in is-wide"
                autoFocus
                value={editing.text}
                aria-label="Change this note"
                onChange={(e) => setEditing({ id: i.id, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== 'Escape') return;
                  e.stopPropagation();
                  setEditing(null);
                }}
              />
              <Btn kind="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Btn>
              <button className={p('btn')}>Save</button>
            </form>
          ) : (
            <Srow
              key={i.id}
              note={[i.kind === 'episode' ? 'A past job' : i.createdBy.kind === 'person' ? 'You wrote it' : '', new Date(i.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), i.forgottenAt ? 'forgotten' : ''].filter(Boolean).join(' · ')}
              end={
                i.forgottenAt ? (
                  <Btn onClick={() => void actions.ask('memory.restore', { id: i.id })}>Bring Back</Btn>
                ) : (
                  <>
                    <Btn kind={i.pinned ? 'ghost icon on' : 'ghost icon'} aria-pressed={i.pinned} aria-label={i.pinned ? 'Unpin' : 'Pin'} title={i.pinned ? 'Unpin' : 'Pin, so it is always read'} onClick={() => void actions.ask('memory.update', { id: i.id, pinned: !i.pinned })}>
                      <G d={PIN} s={14} />
                    </Btn>
                    <Btn kind="ghost" onClick={() => setEditing({ id: i.id, text: readable(i.text) })}>
                      Change
                    </Btn>
                    <Btn kind="ghost icon" aria-label="Forget" title="Forget" onClick={() => void forget(i)}>
                      <G i="x" s={14} />
                    </Btn>
                  </>
                )
              }
            >
              {readable(i.text)}
            </Srow>
          ),
        )}
        {list.length > most ? (
          <div className={p('crow')}>
            <button type="button" className={p('link')} onClick={() => setMost(most + 40)}>
              Show More of {list.length}
            </button>
          </div>
        ) : null}
      </Scard>
    </>
  );
}

function Knowledge(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = state.workspace?.knowledgeMd ?? '';
  const [text, setText] = useState(now);
  useEffect(() => setText(now), [now]);
  return (
    <>
      <Sh3>About Your Company</Sh3>
      <Scard>
        <textarea
          className="os-area"
          rows={6}
          aria-label="What every agent should know about your company"
          placeholder={KNOWLEDGE_PLACEHOLDER}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            if (text !== now) void actions.updateWorkspace({ knowledgeMd: text }).then((ok) => ok && actions.store.toast('info', 'Saved'));
          }}
        />
        <div className={p('crow muted sm')}>{knowledgeCostHint(text)}</div>
      </Scard>
    </>
  );
}

/** What was noticed from edits and corrections. Nothing is kept until it is kept. */
function Tastes(): JSX.Element {
  const actions = useActions();
  const taste = useTaste(null);
  const [looking, setLooking] = useState(false);
  const look = async (): Promise<void> => {
    setLooking(true);
    const got = await actions.ask('taste.learn', {});
    setLooking(false);
    taste.reload();
    if (got) actions.store.toast('info', got.length === 0 ? 'Nothing new' : got.length === 1 ? '1 new suggestion' : `${got.length} new suggestions`);
  };
  return (
    <>
      <Sh3
        action={
          <Shl disabled={looking} onClick={() => void look()}>
            {looking ? 'Looking…' : 'Look for More'}
          </Shl>
        }
      >
        How You Like Things
      </Sh3>
      <Scard>
        {taste.loaded && taste.proposals.length + taste.kept.length === 0 ? <Quiet>Nothing yet. When you change what agents make, or say why you turned something down, patterns show up here for you to keep</Quiet> : null}
        {taste.proposals.map((x) => (
          <Srow
            key={x.id}
            note={`Noticed ${x.evidence.length === 1 ? 'once' : `${x.evidence.length} times`}. Nothing is kept until you keep it`}
            end={
              <>
                <Btn kind="ghost" onClick={() => void actions.ask('taste.dismiss', { proposalId: x.id }).then(taste.reload)}>
                  No
                </Btn>
                <Btn onClick={() => void actions.ask('taste.keep', { proposalId: x.id }).then(taste.reload)}>Keep</Btn>
              </>
            }
          >
            {x.text}
          </Srow>
        ))}
        {taste.kept.map((m) => (
          <Srow
            key={m.id}
            note="Every agent follows it"
            end={
              <Btn kind="ghost" onClick={() => void actions.ask('memory.forget', { id: m.id }).then(taste.reload)}>
                Forget
              </Btn>
            }
          >
            {plain(m.text)}
          </Srow>
        ))}
      </Scard>
    </>
  );
}
