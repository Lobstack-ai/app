import { useEffect, useRef, useState } from 'react';
import type { BriefItem, Channel, ChannelOverview, Id, Thread } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { botById, channelMembers } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { displayChannelName } from '../lib/channel.js';
import { formatRelative, roleLine } from '../lib/format.js';
import { channelLead, memberStatus, suggestedAsks } from '../lib/channelTeam.js';
import { BotSigil } from '../components/Sigil.js';
import { ArrowUp, Check, Pencil, Plus, Speech, Trash } from '../components/Icon.js';
import { EmptyState } from '../components/EmptyState.js';
import { OverflowMenu, type MenuItem } from '../components/Menu.js';
import { SkeletonRows } from '../components/Skeleton.js';
import { useChannelOverview, waitingThreadOf, WaitingList } from '../components/ChannelTeam.js';
import '../components/composer.css';
import './views.css';
import './home.css';
import './channelHome.css';

/**
 * A channel's home (tasks/2026-10-29-agent-channels.md, step 6).
 *
 * A channel is a team with a lead, and this is the page that says so: what
 * the team is for, a box to ask it something without picking who answers,
 * who is on it and what each is doing right now, what is waiting on you, the
 * notes the team keeps (the brief), and its conversations. The rail and the
 * palette open this for a channel; a DM still opens its conversation, since
 * a DM is one agent and there is no team to look at.
 *
 * Everything live comes from one read, `channel.overview`, re-read on the
 * events that change it (useChannelOverview). The channel's own fields --
 * purpose, brief, the switches -- are read from the store, which
 * `channel.updated` keeps in step, so an edit shows the moment it is saved.
 */

/* ------------------------------------------------------------------ */
/* Header: what this team is for                                       */
/* ------------------------------------------------------------------ */

function Purpose({ channel }: { channel: Channel }): JSX.Element {
  const actions = useActions();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(channel.purpose);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!editing) setText(channel.purpose);
  }, [channel.purpose, editing]);

  const save = (): void => {
    const next = text.replace(/\s+/g, ' ').trim();
    if (next === channel.purpose) {
      setEditing(false);
      return;
    }
    setSaving(true);
    void actions.setChannelPurpose(channel.id, next).then(() => {
      setSaving(false);
      setEditing(false);
    });
  };

  if (editing) {
    return (
      <div className="chome-purpose is-editing">
        <textarea
          className="chome-purpose__input"
          value={text}
          rows={2}
          maxLength={500}
          autoFocus
          disabled={saving}
          aria-label="What this team is for"
          placeholder="One or two sentences: what this team is for."
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              save();
            } else if (e.key === 'Escape') {
              setText(channel.purpose);
              setEditing(false);
            }
          }}
        />
        <p className="chome-purpose__hint">Every agent here reads this before it answers. Enter to save, Esc to cancel.</p>
      </div>
    );
  }
  return (
    <button type="button" className={`chome-purpose${channel.purpose ? '' : ' is-empty'}`} onClick={() => setEditing(true)}>
      <span className="chome-purpose__text">{channel.purpose || 'Say what this team is for, so every agent here knows.'}</span>
      <Pencil size={13} />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Ask the team                                                        */
/* ------------------------------------------------------------------ */

function AskTeam({
  channel,
  leadName,
  conversations,
}: {
  channel: Channel;
  leadName: string | null;
  /** How many conversations the team has; null while loading. */
  conversations: number | null;
}): JSX.Element {
  const actions = useActions();
  const { askFocus, askDraft } = useAppState();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const nobody = leadName === null;

  /*
   * A team just started from a template lands here ready to be asked, once:
   * the box focused, with the team's first question already typed and the
   * cursor after it, so one Enter asks it -- or the person types over it.
   */
  useEffect(() => {
    if (askFocus !== channel.id || nobody) return;
    const el = box.current;
    if (askDraft && !text.trim()) {
      setText(askDraft);
      // After the text is in: the caret at the end, not before the question.
      globalThis.requestAnimationFrame?.(() => el?.setSelectionRange(askDraft.length, askDraft.length));
    }
    el?.focus();
    actions.store.set({ askFocus: null, askDraft: null });
    // `text` is read once, at the moment the team arrives; typing must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askFocus, askDraft, channel.id, nobody, actions]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [text]);

  const asks = suggestedAsks(channel, conversations);

  const submit = (): void => {
    if (busy || nobody || !text.trim()) return;
    setBusy(true);
    void actions.askTeam(channel.id, text.trim()).then((ok) => {
      setBusy(false);
      if (ok) setText('');
    });
  };

  return (
    <section className="hsect chome-ask" aria-label="Ask the team">
      <div className="composer__box chome-ask__box">
        <textarea
          ref={box}
          className="composer__input"
          rows={1}
          value={text}
          disabled={busy || nobody}
          placeholder={nobody ? 'Add an agent to this team first.' : 'Ask your team anything…'}
          aria-label="Ask the team"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <button type="button" className="composer__send" aria-label="Ask the team" disabled={busy || nobody || !text.trim()} onClick={submit}>
          <ArrowUp size={16} />
        </button>
      </div>
      {/*
        What to ask next (UX 8): the team template's other day-one questions,
        until the team has its first conversation. A chip puts its question
        in the box, caret at the end; it is asked only on Enter, like the
        starter.
      */}
      {nobody || asks.length === 0 ? null : (
        <div className="chome-next" role="group" aria-label="Things to ask">
          {asks.map((q) => (
            <button
              key={q}
              type="button"
              className="chome-next__chip"
              disabled={busy}
              onClick={() => {
                setText(q);
                const el = box.current;
                el?.focus();
                globalThis.requestAnimationFrame?.(() => el?.setSelectionRange(q.length, q.length));
              }}
            >
              {q}
            </button>
          ))}
        </div>
      )}
      {nobody ? null : (
        <p className="chome-ask__hint">
          The right agent picks it up. If it’s nobody’s job in particular, {leadName} does.
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* The team                                                            */
/* ------------------------------------------------------------------ */

/**
 * Who is on the team, what each is doing, and the team itself to change:
 * add an agent from the last card, and per card "Make lead" / "Remove from
 * the team" behind its "⋯". It used to be a checklist of every agent in a
 * drawer (Members), worded around @mentions; a person running a team adds
 * and removes people where they see them.
 */
function Team({ channel, overview }: { channel: Channel; overview: ChannelOverview | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const members = channelMembers(state, channel).filter((b) => !b.archived);
  const lead = channelLead(channel, members.map((b) => b.id));
  const others = state.bots.filter((b) => !b.archived && !channel.memberBotIds.includes(b.id));
  const setMembers = (ids: Id[]): void => void actions.setChannelMembers(channel.id, ids);

  const addItems: MenuItem[] = others.map((b) => ({
    label: b.name,
    glyph: <BotSigil id={b.id} name={b.name} size={18} />,
    onSelect: () => setMembers([...channel.memberBotIds, b.id]),
  }));

  return (
    <section className="hsect" aria-label="The team">
      <h2 className="sect__title">
        The team
        {members.length > 0 ? <span className="hsect__count">{members.length}</span> : null}
      </h2>
      {members.length === 0 ? (
        <p className="hsect__empty">Nobody is on this team yet. Add an agent, and anything asked here reaches it.</p>
      ) : null}
      <ul className="tcards">
        {[...members]
          .sort((a, b) => Number(b.id === lead) - Number(a.id === lead))
          .map((bot) => {
            const m = overview?.members.find((x) => x.botId === bot.id) ?? { botId: bot.id, activity: null, waiting: 0 };
            const s = overview ? memberStatus(m, waitingThreadOf(overview.waiting, bot.id)) : null;
            const items: MenuItem[] = [
              { label: `Message ${bot.name} directly`, onSelect: () => void actions.openBot(bot.id) },
              ...(bot.id === lead ? [] : [{ label: 'Make lead', onSelect: () => void actions.setChannelLead(channel.id, bot.id) }]),
              /* The last one stays: a team with nobody on it cannot be asked anything. */
              ...(channel.memberBotIds.length > 1
                ? [{ label: 'Remove from the team', danger: true, onSelect: () => setMembers(channel.memberBotIds.filter((id) => id !== bot.id)) }]
                : []),
            ];
            return (
              <li key={bot.id} className="tcard-wrap">
                <button
                  type="button"
                  className={`tcard${s ? ` is-${s.tone}` : ''}`}
                  title={s?.threadId ? 'Open the conversation' : `Message ${bot.name} directly`}
                  onClick={() => void (s?.threadId ? actions.openThread(s.threadId) : actions.openBot(bot.id))}
                >
                  {/* The card says the state in words; the face moves with it (sigil.css). */}
                  <BotSigil
                    id={bot.id}
                    name={bot.name}
                    size={36}
                    state={s && s.tone !== 'ready' ? s.tone : null}
                    className="sigil--told"
                  />
                  <span className="tcard__body">
                    <span className="tcard__name">
                      <span className="tcard__name-text">{bot.name}</span>
                      {bot.id === lead ? <span className="team-lead">Lead</span> : null}
                    </span>
                    {bot.role ? <span className="tcard__role">{roleLine(bot.role)}</span> : null}
                    {s ? (
                      <span className={`tcard__status is-${s.tone}`}>
                        <span className={`team-pip team-pip--${s.tone} team-pip--inline`} aria-hidden="true" />
                        <span className="tcard__headline">{s.headline}</span>
                      </span>
                    ) : (
                      <span className="tcard__status tcard__status--loading">&nbsp;</span>
                    )}
                    {s?.detail ? <span className="tcard__detail">{s.detail}</span> : null}
                  </span>
                </button>
                <div className="tcard__menu">
                  <OverflowMenu items={items} label={`${bot.name}: more`} />
                </div>
              </li>
            );
          })}
        {addItems.length > 0 ? (
          <li className="tcard-wrap tcard-wrap--add">
            <OverflowMenu
              items={addItems}
              label="Add an agent to the team"
              align="left"
              triggerClassName="tcard tcard--add"
              trigger={
                <>
                  <span className="tcard--add__plus" aria-hidden="true">
                    <Plus size={16} />
                  </span>
                  <span className="tcard--add__text">Add an agent</span>
                </>
              }
            />
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Waiting on you                                                      */
/* ------------------------------------------------------------------ */

/**
 * Only when something is: an empty "Waiting on you" with a line saying
 * nothing is waiting is a section to read past on every visit. It goes above
 * the team, first thing under the ask box, since it is the one part of the
 * page that needs the person.
 */
function Waiting({ overview }: { overview: ChannelOverview | null }): JSX.Element | null {
  const n = overview?.waiting.length ?? 0;
  if (!overview || n === 0) return null;
  return (
    <section className="hsect" aria-label="Waiting on you">
      <h2 className="sect__title">
        Waiting on you
        {n > 0 ? <span className="hsect__count hsect__count--hot">{n}</span> : null}
      </h2>
      <WaitingList items={overview.waiting} />
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* The brief                                                           */
/* ------------------------------------------------------------------ */

type BriefKey = 'decisions' | 'facts' | 'questions';

/* "Facts" is the data's word; "Good to know" is what a person pins there. */
const BRIEF_GROUPS: Array<{ key: BriefKey; title: string; add: string }> = [
  { key: 'decisions', title: 'Decisions', add: 'Add a decision' },
  { key: 'facts', title: 'Good to know', add: 'Add something to know' },
  { key: 'questions', title: 'Open questions', add: 'Add a question' },
];

/**
 * The team's notes, the person's to change (step 3's `channel.setBrief`):
 * every agent here reads them before it answers. Edit in place, remove, or
 * -- for a question -- mark it answered, which is the same as removing it:
 * a resolved question drops off. Who wrote each one is shown in Advanced;
 * in Simple they are simply the team's notes. Called "Team notes" on screen
 * ("brief" is the data's word). A group with nothing in it is just its
 * "Add …" link: three headings over "No decisions yet." lines was most of
 * a new team's page.
 */
function Brief({ channel }: { channel: Channel }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const brief = channel.brief;
  const [editing, setEditing] = useState<{ key: BriefKey; id: Id | null } | null>(null);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);

  const lists = (): Record<BriefKey, Array<{ id?: Id; text: string }>> => ({
    decisions: (brief?.decisions ?? []).map(({ id, text: t }) => ({ id, text: t })),
    facts: (brief?.facts ?? []).map(({ id, text: t }) => ({ id, text: t })),
    questions: (brief?.questions ?? []).map(({ id, text: t }) => ({ id, text: t })),
  });
  const send = (next: Record<BriefKey, Array<{ id?: Id; text: string }>>): void => {
    setSaving(true);
    void actions.setChannelBrief(channel.id, next).then(() => {
      setSaving(false);
      setEditing(null);
      setText('');
    });
  };
  const commit = (): void => {
    if (!editing) return;
    const words = text.trim();
    const next = lists();
    if (editing.id === null) {
      if (!words) {
        setEditing(null);
        return;
      }
      next[editing.key] = [...next[editing.key], { text: words }];
    } else {
      const was = next[editing.key].find((i) => i.id === editing.id);
      if (!was || was.text === words) {
        setEditing(null);
        return;
      }
      next[editing.key] = words
        ? next[editing.key].map((i) => (i.id === editing.id ? { id: i.id, text: words } : i))
        : next[editing.key].filter((i) => i.id !== editing.id);
    }
    send(next);
  };
  const remove = (key: BriefKey, id: Id): void => {
    const next = lists();
    next[key] = next[key].filter((i) => i.id !== id);
    send(next);
  };
  const byline = (item: BriefItem): string => {
    /* A team template's starter fact: the person chose it but never typed it. */
    if (item.by === 'template') return 'Starter note';
    const who = item.by === 'person' ? 'You' : botById(state, item.by)?.name ?? 'An agent';
    return `${who} · ${formatRelative(item.at)}`;
  };

  const field = (
    <input
      className="brief-item__input"
      value={text}
      autoFocus
      maxLength={280}
      disabled={saving}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          setEditing(null);
          setText('');
        }
      }}
    />
  );

  return (
    <section className="hsect chome-brief" aria-label="Team notes">
      <h2 className="sect__title">Team notes</h2>
      <p className="chome-brief__lede">Every agent here reads these before it answers.</p>
      {BRIEF_GROUPS.map((g) => {
        const items = brief?.[g.key] ?? [];
        const adding = editing?.key === g.key && editing.id === null;
        return (
          <div key={g.key} className={`brief-group${items.length === 0 && !adding ? ' is-empty' : ''}`}>
            {items.length > 0 || adding ? <h3 className="brief-group__title">{g.title}</h3> : null}
            <ul className="brief-list">
              {items.map((item) => {
                const mine = editing?.key === g.key && editing.id === item.id;
                return (
                  <li key={item.id} className={`brief-item${mine ? ' is-editing' : ''}`}>
                    {mine ? (
                      field
                    ) : (
                      <>
                        <span className="brief-item__main">
                          <span className="brief-item__text">{item.text}</span>
                          {simple ? null : <span className="brief-item__by">{byline(item)}</span>}
                        </span>
                        <span className="brief-item__tools">
                          <button
                            type="button"
                            className="brief-item__tool"
                            aria-label="Edit"
                            title="Edit"
                            disabled={saving}
                            onClick={() => {
                              setEditing({ key: g.key, id: item.id });
                              setText(item.text);
                            }}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="brief-item__tool"
                            aria-label={g.key === 'questions' ? 'Answered' : 'Remove'}
                            title={g.key === 'questions' ? 'Answered: take it off the list' : 'Remove'}
                            disabled={saving}
                            onClick={() => remove(g.key, item.id)}
                          >
                            {g.key === 'questions' ? <Check size={13} /> : <Trash size={13} />}
                          </button>
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
              {adding ? <li className="brief-item is-editing">{field}</li> : null}
            </ul>
            {adding ? null : (
              <button
                type="button"
                className="hlink brief-group__add"
                disabled={saving}
                onClick={() => {
                  setEditing({ key: g.key, id: null });
                  setText('');
                }}
              >
                <Plus size={12} />
                {g.add}
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* How the team works: the channel's switches                          */
/* ------------------------------------------------------------------ */

function TeamSettings({ channel }: { channel: Channel }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [digestBusy, setDigestBusy] = useState(false);
  return (
    <section className="hsect" aria-label="How this team works">
      <h2 className="sect__title">How this team works</h2>
      <label className="chome-switch">
        <span className="chome-switch__text">
          <span className="chome-switch__label">Agents offer to help</span>
          <span className="chome-switch__hint">After an answer, another agent here can offer to take the next step. You say yes or not now.</span>
        </span>
        <input
          type="checkbox"
          className="switch"
          role="switch"
          checked={channel.proactive}
          disabled={busy}
          aria-label="Agents offer to help"
          onChange={(e) => {
            setBusy(true);
            void actions.setChannelProactive(channel.id, e.target.checked).finally(() => setBusy(false));
          }}
        />
      </label>
      {/*
        The daily summary (step 10): on = a schedule on the lead
        (`channel.digestRoutineId`). Deleted on the Schedules page, the daemon
        clears the id, so this reads off again by itself.
      */}
      <label className="chome-switch">
        <span className="chome-switch__text">
          <span className="chome-switch__label">Daily summary</span>
          <span className="chome-switch__hint">
            Each weekday at 9:00 AM, the lead posts what got done, what’s stuck and what’s next. Nothing is posted on a quiet day.
          </span>
        </span>
        <input
          type="checkbox"
          className="switch"
          role="switch"
          checked={channel.digestRoutineId !== null}
          disabled={digestBusy}
          aria-label="Daily summary"
          onChange={(e) => {
            setDigestBusy(true);
            void actions.setChannelDigest(channel.id, e.target.checked).finally(() => setDigestBusy(false));
          }}
        />
      </label>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Conversations                                                       */
/* ------------------------------------------------------------------ */

function Conversations({ overview }: { overview: ChannelOverview | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  return (
    <section className="hsect" aria-label="Conversations">
      <h2 className="sect__title">
        Conversations
        {overview && overview.threads.length > 0 ? <span className="hsect__count">{overview.threads.length}</span> : null}
      </h2>
      {!overview ? (
        <SkeletonRows rows={3} lead="none" ruled label="Loading conversations" />
      ) : overview.threads.length === 0 ? (
        <EmptyState
          tight
          lob="default"
          title="No conversations yet"
          note="Ask your team anything above. The right agent picks it up."
        />
      ) : (
        <ul className="thr-list">
          {overview.threads.map(({ thread, lastBy }) => {
            const bot = lastBy && lastBy !== 'person' ? botById(state, lastBy) : undefined;
            const open = state.thread?.id === thread.id;
            return (
              <li key={thread.id} className={`thr${open ? ' is-open' : ''}`}>
                <button type="button" className="thr__name" onClick={() => void actions.openThread(thread.id)}>
                  <span className="thr__glyph">
                    <Speech />
                  </span>
                  <span className="thr__title">{thread.title.trim() || 'New conversation'}</span>
                </button>
                {lastBy === 'person' ? (
                  <span className="thr__bot">You</span>
                ) : lastBy ? (
                  <span className="thr__bot" style={botHueStyle(lastBy)}>
                    <BotSigil id={lastBy} name={bot?.name} size={20} />
                    {bot?.name ?? 'An agent'}
                  </span>
                ) : (
                  <span className="thr__bot">Nobody yet</span>
                )}
                <span className="thr__when">{formatRelative(thread.lastActiveAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* A DM's page: its conversations, as before                           */
/* ------------------------------------------------------------------ */

function DmThreads({ channel }: { channel: Channel }): JSX.Element {
  const actions = useActions();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  useEffect(() => {
    let live = true;
    void actions.threadsIn(channel.id).then((list) => {
      if (live) setThreads(list ?? []);
    });
    return () => {
      live = false;
    };
  }, [actions, channel.id]);
  return (
    <Conversations
      overview={
        threads
          ? { channel, threads: threads.map((thread) => ({ thread, lastBy: null })), waiting: [], members: [] }
          : null
      }
    />
  );
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

export function ChannelPage({ channelId }: { channelId: Id }): JSX.Element {
  const state = useAppState();
  const channel = state.channels.find((c) => c.id === channelId);
  const overview = useChannelOverview(channel?.kind === 'channel' ? channelId : null);
  if (!channel) {
    return (
      <div className="centre__empty">
        <p>That team is gone.</p>
      </div>
    );
  }
  return <ChannelHome channel={channel} overview={overview} />;
}

/** The home for a given overview. Separate so a test can hand it one. */
export function ChannelHome({ channel, overview }: { channel: Channel; overview: ChannelOverview | null }): JSX.Element {
  const state = useAppState();
  const members = channelMembers(state, channel).filter((b) => !b.archived);
  const lead = channelLead(channel, members.map((b) => b.id));
  const leadName = lead ? (botById(state, lead)?.name ?? null) : null;

  return (
    <div className="page chome">
      <header className="page__head">
        <h1 className="page__title">{displayChannelName(channel.name)}</h1>
        {channel.kind === 'channel' ? <Purpose channel={channel} /> : null}
      </header>

      <div className="page__body home-room">
        {channel.kind === 'channel' ? (
          <div className="home">
            <div className="home__main">
              <AskTeam channel={channel} leadName={leadName} conversations={overview ? overview.threads.length : null} />
              <Waiting overview={overview} />
              <Team channel={channel} overview={overview} />
              <Conversations overview={overview} />
            </div>
            <aside className="home__aside">
              <Brief channel={channel} />
              <TeamSettings channel={channel} />
            </aside>
          </div>
        ) : (
          <DmThreads channel={channel} />
        )}
      </div>
    </div>
  );
}
