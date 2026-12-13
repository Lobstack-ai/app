import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChannelOverview, EventName, Id, WaitingItem } from '@harness/core';
import { PlainScope, useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { channelLead, memberStatus, quotedTitle, stripMembers, type MemberStatus } from '../lib/channelTeam.js';
import { formatRelative, roleLine } from '../lib/format.js';
import { displayChannelName } from '../lib/channel.js';
import { crewCount, crewLine } from '../lib/crew.js';
import { ApprovalCard } from './ApprovalCard.js';
import { BotSigil } from './Sigil.js';
import { ArrowOut, ArrowUp, Inbox } from './Icon.js';
import './channelTeam.css';

/*
 * A channel as a team, live (tasks/2026-10-29-agent-channels.md, steps 6-8):
 * the one read that backs the channel home, the team strip in a channel
 * conversation's header and its "Waiting on you" tray, and the pieces those
 * screens share -- the waiting list and a member's live line.
 */

/**
 * Everything that can change what the overview says. Re-read on these,
 * debounced -- a run finishing moves its run, its message, presence and an
 * approval in one burst, and one read after the burst is the same answer as
 * five. Not polled: nothing changes here without one of these.
 */
const REFRESH_ON: EventName[] = [
  'channel.updated',
  'thread.updated',
  'message.created',
  'message.updated',
  'run.updated',
  'approval.requested',
  'approval.resolved',
  'presence.updated',
];
const DEBOUNCE_MS = 300;

/** The channel's overview, kept current. Null until the first read lands (and for no channel). */
export function useChannelOverview(channelId: Id | null): ChannelOverview | null {
  const actions = useActions();
  const [data, setData] = useState<ChannelOverview | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* The runs whose steps are this channel's live lines: a step anywhere else is not worth a read. */
  const liveRuns = useRef(new Set<Id>());

  const load = useCallback(() => {
    if (!channelId) return;
    const mine = ++seq.current;
    void actions.channelOverview(channelId).then((d) => {
      if (!d || mine !== seq.current) return;
      liveRuns.current = new Set(d.members.flatMap((m) => (m.activity ? [m.activity.runId] : [])));
      setData(d);
    });
  }, [actions, channelId]);

  useEffect(() => {
    setData(null);
    if (!channelId) return undefined;
    load();
    const soon = (): void => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(load, DEBOUNCE_MS);
    };
    const offs = REFRESH_ON.map((event) => actions.listen(event, soon));
    offs.push(actions.listen('step.created', ({ step }) => (liveRuns.current.has(step.runId) ? soon() : undefined)));
    return () => {
      for (const off of offs) off();
      if (timer.current) clearTimeout(timer.current);
      seq.current += 1;
    };
  }, [actions, channelId, load]);

  return data && data.channel.id === channelId ? data : null;
}

/** The conversation a member's waiting items are in, for "Waiting on you" with no run to point at. */
export function waitingThreadOf(items: readonly WaitingItem[], botId: Id): Id | null {
  const item = items.find((w) => (w.kind === 'approval' ? w.approval.botId : w.botId) === botId);
  if (!item) return null;
  return item.kind === 'approval' ? item.approval.threadId : item.threadId;
}

/* ------------------------------------------------------------------ */
/* Waiting on you                                                      */
/* ------------------------------------------------------------------ */

/**
 * What is waiting on you in a channel: approvals as the approval card draws
 * them everywhere else (approve, deny, the detail), questions with their
 * choices to click or a line to answer in. An answer goes to the agent that
 * asked, in its own conversation, as the card in that conversation would
 * send it -- the list does not need you to go there first.
 *
 * Plain in both modes (PlainScope): an approval here says what the agent
 * wants to do in words, with the call itself behind "Show details".
 */
export function WaitingList({ items, onOpen }: { items: readonly WaitingItem[]; onOpen?: () => void }): JSX.Element {
  return (
    <PlainScope.Provider value>
    <ul className="wait-list">
      {items.map((item) =>
        item.kind === 'approval' ? (
          <li key={item.approval.id} className="wait-item wait-item--approval">
            <ApprovalCard approval={item.approval} showContext />
          </li>
        ) : (
          <QuestionItem key={item.messageId} item={item} onOpen={onOpen} />
        ),
      )}
    </ul>
    </PlainScope.Provider>
  );
}

function QuestionItem({ item, onOpen }: { item: Extract<WaitingItem, { kind: 'question' }>; onOpen?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bot = botById(state, item.botId);
  const name = bot?.name ?? 'An agent';
  const [text, setText] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const answer = (body: string): void => {
    if (busy || !body.trim()) return;
    setBusy(true);
    void actions.answerIn(item.threadId, body.trim(), item.botId).then((ok) => {
      setBusy(false);
      if (ok) setSent(body.trim());
    });
  };
  const open = (): void => {
    onOpen?.();
    void actions.openThreadAt(item.threadId, item.messageId);
  };

  return (
    <li className={`wait-item wait-q${sent ? ' is-sent' : ''}`}>
      <div className="wait-q__head">
        <BotSigil id={item.botId} name={name} size={20} />
        <span className="wait-q__who">
          <strong>{name}</strong> asks
          <span className="wait-q__where">
            {' '}
            in {item.threadTitle.trim() ? quotedTitle(item.threadTitle) : 'a conversation'} · {formatRelative(item.at)}
          </span>
        </span>
        <button type="button" className="hlink wait-q__open" onClick={open}>
          Open
          <ArrowOut size={11} />
        </button>
      </div>
      <p className="wait-q__text">{item.question}</p>
      {sent ? (
        <p className="wait-q__sent" role="status">
          Sent “{sent}” to {name}.
        </p>
      ) : item.choices.length > 0 ? (
        <div className="wait-q__choices" role="group" aria-label={item.question}>
          {item.choices.map((choice) => (
            <button key={choice} type="button" className="wait-q__choice" disabled={busy} onClick={() => answer(choice)}>
              {choice}
            </button>
          ))}
        </div>
      ) : (
        <form
          className="wait-q__reply"
          onSubmit={(e) => {
            e.preventDefault();
            answer(text);
          }}
        >
          <input
            className="wait-q__input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`Answer ${name}…`}
            aria-label={`Answer ${name}`}
            disabled={busy}
          />
          <button type="submit" className="composer__send wait-q__send" aria-label="Send answer" disabled={busy || !text.trim()}>
            <ArrowUp size={14} />
          </button>
        </form>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* The team strip and the tray, in a channel conversation's header      */
/* ------------------------------------------------------------------ */

/** Close a popover on a click outside it or Escape. */
function useDismiss(open: boolean, close: () => void): React.RefObject<HTMLDivElement> {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);
  return box;
}

const TONE_WORDS: Record<MemberStatus['tone'], string> = { working: 'working', waiting: 'needs you', ready: 'ready' };

/**
 * Who is on the team, live, where the one agent the conversation was opened
 * with used to be (step 7): the crew's Lob faces, each in its state for this
 * team (the face moves; no online dots), and one sentence saying who is
 * working and who is waiting on you. A face opens a small card saying what it
 * is doing and where. Then "Waiting on you (N)" when anything is (step 8).
 */
export function ChannelTeamBar({ channelId }: { channelId: Id }): JSX.Element | null {
  const overview = useChannelOverview(channelId);
  if (!overview) return null;
  return <ChannelTeamBarView overview={overview} />;
}

/** The bar for a given overview. Separate so a test can hand it one. */
export function ChannelTeamBarView({
  overview,
  initialOpen = null,
}: {
  overview: ChannelOverview;
  /** Open on render: a member's card or the tray. For tests and screenshots. */
  initialOpen?: Id | 'tray' | null;
}): JSX.Element | null {
  const state = useAppState();
  const lead = channelLead(overview.channel, overview.members.map((m) => m.botId));
  const { shown, more } = stripMembers(overview.members, lead);
  const [open, setOpen] = useState<Id | 'tray' | 'more' | null>(initialOpen);
  const close = useCallback(() => setOpen(null), []);
  const box = useDismiss(open !== null, close);
  /* Moving to another conversation closes whatever was open; the first render does not. */
  const thread = state.thread?.id;
  const lastThread = useRef(thread);
  useEffect(() => {
    if (lastThread.current === thread) return;
    lastThread.current = thread;
    setOpen(null);
  }, [thread]);
  const n = overview.waiting.length;
  if (overview.members.length === 0) return null;
  const statuses = overview.members.map((m) => ({ m, s: memberStatus(m, waitingThreadOf(overview.waiting, m.botId)) }));
  const working = statuses.filter((x) => x.s.tone === 'working').map((x) => botById(state, x.m.botId)?.name ?? 'An agent');
  const waiting = statuses.filter((x) => x.s.tone === 'waiting').map((x) => botById(state, x.m.botId)?.name ?? 'An agent');
  /* Short in the bar ("2 working · 1 waiting on you"); the names on hover and to a screen reader. */
  const now = crewCount(working.length, waiting.length);
  const said = crewLine(working, waiting);

  const memberCard = (botId: Id): JSX.Element | null => {
    const member = overview.members.find((m) => m.botId === botId);
    return member ? <MemberPopover overview={overview} botId={botId} lead={lead} onDone={close} /> : null;
  };

  return (
    <div className="team-bar" ref={box}>
      <ul className="team-strip" aria-label="Who is on this team">
        {shown.map((m) => {
          const bot = botById(state, m.botId);
          const s = memberStatus(m, waitingThreadOf(overview.waiting, m.botId));
          return (
            <li key={m.botId} className="team-strip__item">
              <button
                type="button"
                className={`team-strip__face is-${s.tone}${open === m.botId ? ' is-open' : ''}`}
                aria-expanded={open === m.botId}
                aria-haspopup="dialog"
                aria-label={`${bot?.name ?? 'An agent'}, ${TONE_WORDS[s.tone]}`}
                title={`${bot?.name ?? 'An agent'} · ${s.headline}`}
                onClick={() => setOpen((o) => (o === m.botId ? null : m.botId))}
              >
                <BotSigil
                  id={m.botId}
                  name={bot?.name}
                  size={22}
                  state={s.tone === 'working' ? 'working' : s.tone === 'waiting' ? 'waiting' : null}
                  className="sigil--told"
                />
              </button>
            </li>
          );
        })}
        {more > 0 ? (
          <li className="team-strip__item">
            <button
              type="button"
              className={`team-strip__more${open === 'more' ? ' is-open' : ''}`}
              aria-expanded={open === 'more'}
              aria-label={`${more} more on this team`}
              onClick={() => setOpen((o) => (o === 'more' ? null : 'more'))}
            >
              +{more}
            </button>
          </li>
        ) : null}
      </ul>
      <span className={`team-bar__now${n > 0 ? ' is-waiting' : ''}`} role="status" title={said} aria-label={said}>
        {now}
      </span>
      {n > 0 ? (
        <button
          type="button"
          className={`thread-head__chip team-waiting${open === 'tray' ? ' is-open' : ''}`}
          aria-expanded={open === 'tray'}
          aria-label={`Waiting on you: ${n}`}
          aria-haspopup="dialog"
          onClick={() => setOpen((o) => (o === 'tray' ? null : 'tray'))}
        >
          <Inbox size={14} />
          <span className="thread-head__chip-name">Waiting on you</span>
          <span className="team-waiting__n">{n}</span>
        </button>
      ) : null}

      {open === 'tray' ? (
        <div className="team-pop team-pop--tray" role="dialog" aria-label="Waiting on you">
          <p className="team-pop__title">Waiting on you in {displayChannelName(overview.channel.name)}</p>
          <div className="team-pop__scroll">
            <WaitingList items={overview.waiting} onOpen={close} />
          </div>
        </div>
      ) : open === 'more' ? (
        <div className="team-pop team-pop--more" role="dialog" aria-label="The rest of the team">
          <ul className="team-more">
            {overview.members
              .filter((m) => !shown.some((s) => s.botId === m.botId))
              .map((m) => {
                const bot = botById(state, m.botId);
                const s = memberStatus(m, waitingThreadOf(overview.waiting, m.botId));
                return (
                  <li key={m.botId}>
                    <button type="button" className="team-more__row" onClick={() => setOpen(m.botId)}>
                      <BotSigil id={m.botId} name={bot?.name} size={20} />
                      <span className="team-more__name">{bot?.name ?? 'An agent'}</span>
                      <span className={`team-more__tone is-${s.tone}`}>{s.headline}</span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>
      ) : open ? (
        memberCard(open)
      ) : null}
    </div>
  );
}

/** One member's card: who, what it is doing here and where, and the way there. */
function MemberPopover({ overview, botId, lead, onDone }: { overview: ChannelOverview; botId: Id; lead: Id | null; onDone: () => void }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const member = overview.members.find((m) => m.botId === botId);
  if (!member) return null;
  const bot = botById(state, botId);
  const s = memberStatus(member, waitingThreadOf(overview.waiting, botId));
  const here = s.threadId !== null && s.threadId === state.thread?.id;
  return (
    <div className="team-pop team-pop--member" role="dialog" aria-label={bot?.name ?? 'An agent'}>
      <div className="team-pop__who">
        <BotSigil id={botId} name={bot?.name} size={32} />
        <span className="team-pop__names">
          <span className="team-pop__name">
            {bot?.name ?? 'An agent'}
            {botId === lead ? <span className="team-lead">Lead</span> : null}
          </span>
          {bot?.role ? <span className="team-pop__role">{roleLine(bot.role)}</span> : null}
        </span>
      </div>
      <p className={`team-pop__status is-${s.tone}`}>
        <span className={`team-pip team-pip--${s.tone} team-pip--inline`} aria-hidden="true" />
        {s.headline}
      </p>
      {s.detail ? <p className="team-pop__detail">{s.detail}</p> : null}
      <div className="team-pop__actions">
        {/*
         * Open: the conversation it is working (or waiting) in. When that is
         * this one, Open brings its message into view instead -- the button is
         * there either way, so the card always has a way to what it describes.
         */}
        {s.threadId ? (
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => {
              onDone();
              const runId = member.activity?.runId;
              const messageId = runId ? (state.runs.find((r) => r.id === runId) ?? state.liveRuns[runId])?.messageId ?? null : null;
              if (here) {
                if (messageId) actions.focusMessage(messageId);
              } else {
                void actions.openThreadAt(s.threadId!, messageId);
              }
            }}
          >
            Open
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn--sm btn--quiet"
          onClick={() => {
            onDone();
            void actions.openBot(botId);
          }}
        >
          Message {bot?.name ?? 'them'} directly
        </button>
      </div>
    </div>
  );
}
