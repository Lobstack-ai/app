import { useCallback, useEffect, useRef, useState } from 'react';
import { HIT_CLOSE, HIT_OPEN, type Thread } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { saveBytesAs } from '../../lib/attachmentUrl.js';
import { formatRelative } from '../../lib/format.js';
import { G, p } from '../p.js';
import { Btn, Pop } from '../parts.js';
import { FormSheet } from './Over.js';

const nameOf = (t: Pick<Thread, 'title'>): string => t.title.trim() || 'New conversation';

/** Beside Manage: a new conversation, and the ones before it. */
export function Conversations({ onSave }: { onSave: (what: 'skill' | 'routine') => void }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const thread = state.thread;
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Thread[] | null>(null);
  const [find, setFind] = useState('');
  const [menu, setMenu] = useState<{ t: Thread; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<Thread | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const channelId = thread?.channelId;
  const load = useCallback(async () => {
    if (channelId) setList(await actions.threadsIn(channelId));
  }, [actions, channelId]);
  useEffect(() => {
    if (!open) return undefined;
    void load();
    return actions.listen('thread.updated', () => void load());
  }, [open, load, actions]);
  useEffect(() => setOpen(false), [thread?.id]);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('#ctxmenu, .p-st-sheet')) setOpen(false);
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('ctxmenu')) return;
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector<HTMLElement>('button')?.focus();
    };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', esc, true);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const q = find.trim().toLowerCase();
  /* What was said in them, not only what they are called. */
  const [inside, setInside] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!open || q.length < 3 || !channelId) return setInside(new Map());
    const t = setTimeout(() => {
      actions.transport.request('history.search', { query: q, channelId, limit: 30 }).then(
        ({ hits }) => setInside(new Map(hits.filter((h) => h.messageId).map((h) => [h.threadId, h.snippet.split(HIT_OPEN).join('').split(HIT_CLOSE).join('')]))),
        () => setInside(new Map()),
      );
    }, 180);
    return () => clearTimeout(t);
  }, [actions, open, q, channelId]);
  if (!thread) return null;
  const shown = (list ?? []).filter((t) => t.status !== 'archived' && (!q || nameOf(t).toLowerCase().includes(q) || inside.has(t.id)));
  const save = async (t: Thread, format: 'markdown' | 'json'): Promise<void> => {
    const got = await actions.ask('thread.export', { threadId: t.id, format });
    if (got && (await saveBytesAs(got.name, new TextEncoder().encode(got.content), got.mediaType))) actions.store.toast('info', `Saved ${got.name}`);
  };
  const more = (t: Thread, x: number, y: number): void => setMenu({ t, x, y });
  return (
    <div className="lob-convs" ref={box}>
      <Btn kind="ghost icon" aria-label="Conversations" title="Conversations" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <G i="hist" s={16} />
      </Btn>
      {open ? (
        <div className={`${p('ch-menu')} lob-convs-m`} role="dialog" aria-label="Conversations">
          <button
            type="button"
            onClick={() => {
              const botId = thread.botId;
              if (botId && channelId) void actions.startThread(channelId, botId).then(() => setOpen(false));
            }}
          >
            <G i="plus" s={16} />
            <span>New Conversation</span>
          </button>
          <input className="lob-find" type="search" placeholder="Find a conversation" aria-label="Find a conversation" value={find} onChange={(e) => setFind(e.target.value)} />
          <div className="lob-convs-l">
            {list === null ? <p className={p('muted sm')}>Reading them…</p> : shown.length === 0 ? <p className={p('muted sm')}>{q ? 'Nothing by that name or with those words' : 'None yet'}</p> : null}
            {shown.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={t.id === thread.id ? 'true' : undefined}
                className={t.id === thread.id ? 'lob-on' : undefined}
                onClick={() => (t.id === thread.id ? setOpen(false) : void actions.openThread(t.id))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  more(t, e.clientX, e.clientY);
                }}
              >
                <span className={p('two grow')}>
                  <span className={p('clip')}>{nameOf(t)}</span>
                  <small className={p('muted clip')}>{t.clearedAt ? 'Cleared' : (q && inside.get(t.id)) || formatRelative(t.lastActiveAt)}</small>
                </span>
                <span
                  role="button"
                  tabIndex={0}
                  className="lob-more"
                  aria-label={`More for ${nameOf(t)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    more(t, r.right - 180, r.bottom + 4);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    e.stopPropagation();
                    const r = e.currentTarget.getBoundingClientRect();
                    more(t, r.right - 180, r.bottom + 4);
                  }}
                >
                  <G i="more" s={16} />
                </span>
              </button>
            ))}
          </div>
          <small className={p('muted')}>Kept on this computer</small>
        </div>
      ) : null}
      {menu ? (
        <Pop
          id="ctxmenu"
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Rename…', run: () => setRenaming(menu.t) },
            { label: 'Save as Text', run: () => void save(menu.t, 'markdown') },
            { label: 'Save as Data', run: () => void save(menu.t, 'json') },
            ...(menu.t.id === thread.id
              ? [null, { label: 'Make It a Skill…', run: () => (setOpen(false), onSave('skill')) }, { label: 'Make It an Automation…', run: () => (setOpen(false), onSave('routine')) }]
              : []),
          ]}
        />
      ) : null}
      {renaming ? (
        <FormSheet
          title="Rename Conversation"
          fields={[{ key: 'name', label: 'Name', value: renaming.title }]}
          onSave={async (v) => {
            const ok = await actions.ask('thread.rename', { threadId: renaming.id, title: v['name']!.trim() });
            if (!ok) return { ok: false, message: 'That didn’t save. Try again' };
            setRenaming(null);
            void load();
            return { ok: true };
          }}
          onClose={() => setRenaming(null)}
        />
      ) : null}
    </div>
  );
}
