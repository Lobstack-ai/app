import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Thread } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { saveBytesAs } from '../lib/attachmentUrl.js';
import { Pencil, Plus, Speech } from './Icon.js';
import { Tooltip } from './Tooltip.js';
import './conversations.css';

/**
 * Every conversation with this bot (or in this channel), newest first.
 *
 * Each conversation is its own thread with its own engine session per bot, so
 * starting a new one starts clean and an old one picks up exactly where it
 * was. They are kept on this computer; Settings → General decides for how long.
 *
 * A popover from the top bar rather than a column: the rail stays the rail,
 * and the list is one click away from any conversation, which is when it is
 * wanted.
 */
export function ConversationsButton(): JSX.Element | null {
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const thread = state.thread;

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  useEffect(() => setOpen(false), [thread?.id]);

  if (!thread) return null;
  return (
    <div className="convs" ref={box}>
      {/* The bar's one rule (A-29): an aria-label and the shared tooltip. */}
      <Tooltip tip="Past conversations, and a new one" side="bottom">
        <button
          type="button"
          className={`thread-head__chip${open ? ' is-open' : ''}`}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen((v) => !v)}
          aria-label="Conversations"
        >
          <Speech />
          <span className="thread-head__chip-name">Conversations</span>
        </button>
      </Tooltip>
      {open ? <ConversationsPanel channelId={thread.channelId} currentId={thread.id} onDone={() => setOpen(false)} /> : null}
    </div>
  );
}

function ConversationsPanel({ channelId, currentId, onDone }: { channelId: string; currentId: string; onDone: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const channel = state.channels.find((c) => c.id === channelId);
  const dmBot = channel?.kind === 'dm' ? state.bots.find((b) => channel.memberBotIds.includes(b.id)) ?? state.bots.find((b) => b.id === state.thread?.botId) : undefined;

  const load = useCallback(async () => setThreads(await actions.threadsIn(channelId)), [actions, channelId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => actions.listen('thread.updated', () => void load()), [actions, load]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (threads ?? []).filter((t) => t.status !== 'archived' && (!q || (t.title || 'untitled').toLowerCase().includes(q)));
  }, [threads, filter]);

  const startNew = (): void => {
    const botId = dmBot?.id ?? state.thread?.botId;
    if (botId) void actions.startThread(channelId, botId).then(onDone);
  };

  // Export asks which format in the row itself: a menu would open inside a
  // list that scrolls, and clip on the last rows.
  const [choosing, setChoosing] = useState<string | null>(null);
  async function exportOne(t: Thread, format: 'markdown' | 'json'): Promise<void> {
    setChoosing(null);
    const got = await actions.ask('thread.export', { threadId: t.id, format });
    if (got) await saveBytesAs(got.name, new TextEncoder().encode(got.content), got.mediaType);
  }

  return (
    <div className="convs__panel" role="dialog" aria-label="Conversations">
      <div className="convs__head">
        <button type="button" className="btn btn--primary btn--sm" onClick={startNew}>
          <Plus size={12} /> New conversation
        </button>
        <input
          className="field convs__filter"
          type="search"
          placeholder="Filter by name"
          aria-label="Filter conversations"
          value={filter}
          autoFocus
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <ul className="convs__list">
        {threads === null ? <li className="convs__empty">Loading…</li> : null}
        {threads !== null && shown.length === 0 ? <li className="convs__empty">{filter ? 'No conversation by that name.' : 'No conversations yet.'}</li> : null}
        {shown.map((t) => (
          <li key={t.id} className={`convs__row${t.id === currentId ? ' is-current' : ''}`}>
            {renaming === t.id ? (
              <RenameField
                value={t.title}
                onDone={async (next) => {
                  setRenaming(null);
                  if (next && next !== t.title) await actions.ask('thread.rename', { threadId: t.id, title: next });
                }}
              />
            ) : (
              <button
                type="button"
                className="convs__open"
                aria-current={t.id === currentId ? 'true' : undefined}
                onClick={() => {
                  if (t.id !== currentId) void actions.openThread(t.id);
                  onDone();
                }}
              >
                <span className="convs__title">{t.title.trim() || 'Untitled conversation'}</span>
                <span className="convs__when">{t.clearedAt ? 'Cleared' : formatRelative(t.lastActiveAt)}</span>
              </button>
            )}
            {choosing === t.id ? (
              <div className="convs__actions is-choosing" role="group" aria-label={`Export ${t.title || 'conversation'} as`}>
                <button type="button" className="btn btn--quiet btn--sm" autoFocus onClick={() => void exportOne(t, 'markdown')} title="One file to read or paste anywhere">
                  Markdown
                </button>
                <button type="button" className="btn btn--quiet btn--sm" onClick={() => void exportOne(t, 'json')} title="Every message with who sent it and when">
                  JSON
                </button>
              </div>
            ) : (
              <div className="convs__actions">
                <button type="button" className="convs__icon" aria-label={`Rename ${t.title || 'conversation'}`} title="Rename" onClick={() => setRenaming(t.id)}>
                  <Pencil size={12} />
                </button>
                <button type="button" className="btn btn--quiet btn--sm" onClick={() => setChoosing(t.id)} title="Save as Markdown or JSON">
                  Export
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="convs__foot">Kept on this computer. How long is in Settings → General.</p>
    </div>
  );
}

function RenameField({ value, onDone }: { value: string; onDone: (next: string) => void | Promise<void> }): JSX.Element {
  const [draft, setDraft] = useState(value);
  return (
    <input
      className="field convs__rename"
      autoFocus
      value={draft}
      maxLength={120}
      aria-label="Conversation name"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void onDone(draft.trim())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') void onDone(value);
      }}
    />
  );
}
