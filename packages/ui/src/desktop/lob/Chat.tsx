import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Approval, Id, Message, Run } from '@harness/core';
import { useActions, useAppState, useSkillHint } from '../../state/app.js';
import { botById, channelById } from '../../state/store.js';
import { useThreadChanges } from '../../components/ChangesPanel.js';
import { BotSigil } from '../../components/Sigil.js';
import { filesFrom } from '../../lib/attach.js';
import { displayChannelName } from '../../lib/channel.js';
import { useIntro } from '../../lib/chatIntro.js';
import { copyText } from '../../lib/clipboard.js';
import { fillComposer } from '../../lib/composerFill.js';
import { dragged, endDrag, holdsDrag } from '../fileDrag.js';
import { dropPaths } from './dropPaths.js';
import { BottomFollow, distanceFromBottom } from '../../lib/followBottom.js';
import { leave, leftOffAt } from '../../lib/leftOff.js';
import { doing } from '../agentsNow.js';
import { G, p } from '../p.js';
import { Btn, Grow, Pop, type MenuRow } from '../parts.js';
import { Compose, PickFiles, type ComposeHandle } from './Compose.js';
import { Conversations } from './Conversations.js';
import { useEarlier } from '../../lib/earlier.js';
import { Hello, HelloTeam, Intro } from './Intro.js';
import { rowsFor, Turn } from './Message.js';
import { FOLDED } from './Fold.js';
import { FormSheet } from './Over.js';
import { review } from './review.js';

const SHIELD = 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z';
const NONE: readonly Approval[] = [];

/** A conversation with an agent or a team. */
export function Chat({ job, onManageTeam }: { job?: string | undefined; onManageTeam?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const thread = state.thread;
  const channel = channelById(state, thread?.channelId);
  const team = channel?.kind === 'channel' ? channel : undefined;
  const bot = botById(state, thread?.botId);
  const intro = useIntro(thread ? { id: thread.id, botId: thread.botId } : null);
  const offer = useSkillHint();
  const branch = useThreadChanges(thread?.id ?? null, thread !== null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState<'skill' | 'routine' | null>(null);
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; id: Id | null; text: string } | null>(null);
  const [unseen, setUnseen] = useState(false);
  const [far, setFar] = useState(false);
  const [back, setBack] = useState<Id | null>(null);
  const chat = useRef<HTMLDivElement>(null);
  const box = useRef<ComposeHandle>(null);
  const follow = useRef<BottomFollow | null>(null);
  const seen = useRef<{ thread: Id | null; last: Id | undefined }>({ thread: null, last: undefined });
  const threadId = thread?.id ?? null;
  const name = team ? displayChannelName(team.name) : (bot?.name ?? 'Agent');

  /* Newest at the bottom, unless you scrolled up to read. What is highlighted never moves. */
  useEffect(() => {
    const el = chat.current;
    if (!el) return undefined;
    const f = new BottomFollow(el, setUnseen);
    follow.current = f;
    setUnseen(false);
    f.pin();
    setFar(false);
    setBack(threadId ? leftOffAt(threadId) : null);
    /* The first message whose end is still below the top of the window, or none at the end. */
    const at = (): Id | null => {
      if (distanceFromBottom(el) < el.clientHeight * 0.75) return null;
      const top = el.getBoundingClientRect().top + 24;
      return [...el.querySelectorAll('[data-message-id]')].find((x) => x.getBoundingClientRect().bottom > top)?.getAttribute('data-message-id') ?? null;
    };
    let place: Id | null = null;
    let moved = false;
    const onScroll = (): void => {
      f.scrolled();
      setFar(distanceFromBottom(el) > el.clientHeight * 0.75);
      place = at();
      if (place) moved = true;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const onFold = (): void => {
      f.release();
      /* Once it has opened: still at the end, it goes on following. */
      setTimeout(() => f.scrolled(), 320);
    };
    el.addEventListener(FOLDED, onFold);
    const held = (): boolean => {
      const s = getSelection();
      return s !== null && !s.isCollapsed && el.contains(s.anchorNode);
    };
    const grew = (): void => {
      if (held()) f.arrived();
      else f.resized();
    };
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(grew);
    ro?.observe(el);
    const watch = (): void => [...el.children].forEach((c) => ro?.observe(c));
    watch();
    const mo = new MutationObserver(() => {
      watch();
      grew();
    });
    mo.observe(el, { childList: true });
    const off = actions.listen('message.delta', (d) => {
      if (d.threadId === threadId) f.arrived();
    });
    return () => {
      ro?.disconnect();
      mo.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener(FOLDED, onFold);
      if (threadId && (moved || !leftOffAt(threadId))) leave(threadId, place);
      off();
      if (follow.current === f) follow.current = null;
    };
  }, [threadId, actions]);
  useEffect(() => {
    const ids = state.messageIds;
    const was = seen.current;
    seen.current = { thread: threadId, last: ids.at(-1) };
    if (was.thread !== threadId || ids.length === 0 || ids.at(-1) === was.last || state.focusMessageId) return;
    if (actions.store.getMessage(ids.at(-1)!)?.authorKind === 'human' || actions.store.getMessage(ids.at(-2) ?? '')?.authorKind === 'human') follow.current?.pin();
    else follow.current?.arrived();
  }, [state.messageIds, threadId, state.focusMessageId, actions]);
  /* In plain sight already, or they have gone on talking: there is nowhere to go back to. */
  useEffect(() => {
    const el = back ? chat.current?.querySelector(`[data-message-id="${CSS.escape(back)}"]`) : null;
    if (!el) return;
    const mine = actions.store.getMessage(state.messageIds.at(-1)!);
    if (el.getBoundingClientRect().bottom > chat.current!.getBoundingClientRect().top + 24 || (mine?.authorKind === 'human' && Date.now() - Date.parse(mine.createdAt) < 10_000)) setBack(null);
  }, [back, state.messageIds, actions]);
  /* A message asked for by a search or a link: brought into view, and marked for a moment. */
  useEffect(() => {
    const id = state.focusMessageId;
    const el = id ? chat.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`) : null;
    if (!el) return undefined;
    follow.current?.release();
    el.scrollIntoView({ block: 'center' });
    el.classList.add('lob-found');
    actions.store.set({ focusMessageId: null });
    const t = setTimeout(() => el.classList.remove('lob-found'), 2400);
    return () => clearTimeout(t);
  }, [state.focusMessageId, state.messageIds.length, actions]);

  const runs = useMemo(() => new Map<Id, Run>(state.runs.map((r) => [r.messageId, r])), [state.runs]);
  const asks = useMemo(() => {
    const by = new Map<Id, Approval[]>();
    for (const a of [...state.threadApprovals].sort((x, y) => x.createdAt.localeCompare(y.createdAt))) by.set(a.runId, [...(by.get(a.runId) ?? []), a]);
    return by;
  }, [state.threadApprovals]);
  const ids = state.messageIds.filter((id) => !actions.store.getMessage(id)?.partOf);
  const older = useEarlier(chat, state.messageIds[0], () => {
    follow.current?.release();
    return actions.loadEarlier();
  });

  const copy = useCallback(
    (text: string, said = 'Copied') =>
      void copyText(text).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? said : 'That didn’t copy. Try again')),
    [actions],
  );
  const selectAll = (): void => {
    const r = document.createRange();
    r.selectNodeContents(chat.current!);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
  };
  const whole = (): string =>
    actions.store
      .getSnapshot()
      .messageIds.filter((id) => !actions.store.getMessage(id)?.partOf)
      .map((id) => actions.store.getMessage(id))
      .flatMap((m) => (m && m.authorKind !== 'system' && m.bodyMd.trim() ? [`${m.authorKind === 'human' ? 'You' : (botById(state, m.authorId)?.name ?? 'Agent')}: ${m.bodyMd.trim()}`] : []))
      .join('\n\n');
  const copyWhole = async (): Promise<void> => {
    while (actions.store.getSnapshot().earlier > 0) if (!(await actions.loadEarlier())) return actions.store.toast('warn', 'The older part couldn’t be read, so nothing was copied. Try again');
    copy(whole(), 'The whole chat is copied');
  };
  const at = menu?.id ? actions.store.getMessage(menu.id) : undefined;
  const more = at ? rowsFor(state, actions, at) : [];
  const menuRows: MenuRow[] = menu
    ? [
        { label: 'Copy', note: 'Ctrl C', disabled: !menu.text, run: () => copy(menu.text) },
        { label: 'Copy This Message', disabled: !at?.bodyMd.trim(), run: () => copy(at?.bodyMd.trim() ?? '') },
        { label: 'Copy the Whole Chat', run: () => void copyWhole() },
        { label: 'Select All', note: 'Ctrl A', run: selectAll },
        null,
        {
          label: `Ask ${at?.authorKind === 'bot' ? (botById(state, at.authorId)?.name ?? name) : name} About This`,
          disabled: !menu.text,
          run: () => {
            getSelection()?.removeAllRanges();
            fillComposer(`About “${menu.text.slice(0, 160)}${menu.text.length > 160 ? '…' : ''}”: `);
          },
        },
        ...(more.length > 0 ? [null, ...more] : []),
      ]
    : [];

  const now = bot ? doing(state, bot, job) : null;
  const empty = ids.length === 0 && !state.threadLoading;
  const members = team ? team.memberBotIds.flatMap((id) => botById(state, id) ?? []) : [];
  const changed = branch.changes?.files.length ?? 0;
  return (
    <>
      <header className={p('mh ch-h')}>
        {team ? <G i="users" s={20} /> : bot ? <BotSigil id={bot.id} name={bot.name} size={30} state={now?.dot} /> : null}
        <span className={p('two')} style={{ minWidth: 0 }}>
          <b>{name}</b>
          <small className={p('muted clip')}>{team ? thread?.title.trim() || members.map((b) => b.name).join(', ') : now?.words}</small>
        </span>
        <Grow />
        {changed > 0 && thread ? (
          <Btn kind="ghost sm" onClick={() => review.open(thread.id)}>
            <G i="code" s={14} />
            <span>
              {changed} {changed === 1 ? 'File' : 'Files'} Changed
            </span>
          </Btn>
        ) : null}
        <Conversations onSave={setSaving} />
        <Btn kind="ghost sm" onClick={() => (team ? onManageTeam?.() : bot && actions.setView({ kind: 'agent', botId: bot.id }))}>
          <G d={SHIELD} s={14} />
          <span>Manage</span>
        </Btn>
      </header>
      <div
        className={p('chat chdrop', over && 'over')}
        id="chat"
        ref={chat}
        tabIndex={-1}
        aria-label={`Conversation with ${name}`}
        onDragEnter={(e) => {
          if (!e.dataTransfer.types.includes('Files') && !holdsDrag(e)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files') || holdsDrag(e)) e.preventDefault();
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={(e) => {
          const files = filesFrom(e.dataTransfer);
          const it = holdsDrag(e) ? dragged(e) : null;
          setOver(false);
          if (it) {
            e.preventDefault();
            endDrag();
            return dropPaths(e.currentTarget, [it.path]);
          }
          if (files.length === 0) return;
          e.preventDefault();
          box.current?.take(files);
        }}
        onContextMenu={(e) => {
          const t = e.target as HTMLElement;
          if (t.closest('input,textarea,.p-apr,.p-card,[contenteditable]')) return;
          e.preventDefault();
          e.stopPropagation();
          const s = getSelection();
          setMenu({ x: e.clientX, y: e.clientY, id: t.closest('[data-message-id]')?.getAttribute('data-message-id') ?? null, text: s && !s.isCollapsed && chat.current?.contains(s.anchorNode) ? String(s).replace(/\n{3,}/g, '\n\n').trim() : '' });
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !(e.target as HTMLElement).closest('input,textarea,[contenteditable]')) {
            e.preventDefault();
            selectAll();
          }
        }}
      >
        {state.threadLoading && ids.length === 0 ? <Reading /> : null}
        {state.earlier > 0 ? (
          <Btn kind="ghost" className="lob-older" aria-busy={older.busy} disabled={older.busy} onClick={older.show}>
            {older.busy ? 'Reading…' : 'Show Earlier Messages'}
          </Btn>
        ) : intro && bot ? <Intro record={intro} bot={bot} /> : empty ? team ? <HelloTeam name={name} members={members} purpose={team.purpose?.trim() || null} /> : bot ? <Hello bot={bot} /> : null : null}
        {ids.map((id, i) => {
          const run = runs.get(id);
          const m = actions.store.getMessage(id);
          const before = i > 0 ? actions.store.getMessage(ids[i - 1]!) : undefined;
          const day = m && before && m.createdAt > before.createdAt && dayOf(m.createdAt) !== dayOf(before.createdAt) ? dayOf(m.createdAt) : null;
          return (
            <Fragment key={id}>
              {day ? <div className="lob-day">{day}</div> : null}
              <Turn id={id} run={run} detail={run ? state.runDetails[run.id] : undefined} approvals={(run && asks.get(run.id)) || NONE} goesOn={!day && goesOn(before, m)} newest={i === ids.length - 1} />
            </Fragment>
          );
        })}
        {offer && thread ? (
          <div className={p('card apr')} role="group" aria-label="Keep how this was done?">
            <div className={p('apr-h')}>
              <G i="book" s={14} />
              <span>Keep how this was done?</span>
            </div>
            <div className={p('apr-b')}>
              <div className={p('apr-x')}>Save the steps from this conversation as a skill, and {name} reads them the next time work like it comes up</div>
            </div>
            <div className={p('row g8 apr-f')}>
              <Btn kind="white" onClick={() => setSaving('skill')}>
                Save as a Skill
              </Btn>
              <Btn kind="ghost" onClick={() => void actions.dismissSkillHint(thread.id)}>
                Not Now
              </Btn>
            </div>
          </div>
        ) : null}
        <div className={p('chd-ov')}>
          <G i="upload" s={28} />
          <b>Drop to give {name} these files</b>
          <span className={p('muted')}>{name} can read them. It can’t share or delete them</span>
        </div>
      </div>
      {unseen || far || (back && ids.includes(back)) ? (
        <div className="lob-new">
          {back && !far && ids.includes(back) ? (
            <Btn
              onClick={() => {
                const el = chat.current?.querySelector(`[data-message-id="${CSS.escape(back)}"]`);
                setBack(null);
                follow.current?.release();
                el?.scrollIntoView({ block: 'start' });
              }}
            >
              Where You Left Off
              <G d="M12 19V5M6 11l6-6 6 6" s={14} />
            </Btn>
          ) : null}
          {unseen || far ? (
            <Btn aria-label={unseen ? undefined : 'Go to the end'} title={unseen ? undefined : 'Go to the end'} onClick={() => follow.current?.pin()}>
              {unseen ? 'New reply' : 'Latest'}
              <G d="M12 5v14M6 13l6 6 6-6" s={14} />
            </Btn>
          ) : null}
        </div>
      ) : null}
      <Compose ref={box} onPicking={setPicking} />
      {picking ? <PickFiles who={name} onClose={() => setPicking(false)} onPick={(f) => box.current?.take(f)} /> : null}
      {menu ? <Pop id="ctxmenu" at={menu} rows={menuRows} onClose={() => setMenu(null)} /> : null}
      {saving && thread ? (
        <FormSheet
          title={saving === 'skill' ? 'Save as a Skill' : 'Save as an Automation'}
          lede={saving === 'skill' ? 'The steps from this conversation, written down so agents can follow them again' : 'It does this again when you say. It stays off until you turn it on'}
          fields={[{ key: 'name', label: 'Name', value: thread.title }]}
          onSave={async (v) => {
            await (saving === 'skill' ? actions.saveSkillFromThread(thread.id, v['name']!.trim()) : actions.saveRoutineFromThread(thread.id, v['name']!.trim()));
            setSaving(null);
            return { ok: true };
          }}
          onClose={() => setSaving(null)}
        />
      ) : null}
    </>
  );
}

/** Today, Yesterday, or the date. */
function dayOf(iso: string): string {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
/** The same agent, still talking: within five minutes of what it said last. */
export const goesOn = (before: Message | undefined, m: Message | undefined): boolean =>
  !!before && !!m && m.authorKind === 'bot' && before.authorKind === 'bot' && m.authorId === before.authorId && Date.parse(m.createdAt) - Date.parse(before.createdAt) < 5 * 60_000;

/** While a conversation opens. */
const Reading = (): JSX.Element => (
  <div className={p('them')} aria-busy="true">
    <span className="lob-wait" />
    <span className={p('muted')}>Opening the conversation…</span>
  </div>
);
