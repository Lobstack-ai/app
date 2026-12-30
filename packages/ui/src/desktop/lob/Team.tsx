import { DeleteAsk } from '../os/agents/DeleteAsk.js';
import { useEffect, useRef, useState } from 'react';
import { TEAM_TEMPLATES, teamAgentNames, type BriefItem, type Channel, type Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, channelMembers, realChannels } from '../../state/store.js';
import { useChannelOverview, waitingThreadOf } from '../../components/ChannelTeam.js';
import { BotSigil } from '../../components/Sigil.js';
import { checkChannelName, displayChannelName, membersError } from '../../lib/channel.js';
import { channelLead, memberStatus, suggestedAsks } from '../../lib/channelTeam.js';
import { formatRelative } from '../../lib/format.js';
import { ApprovalCard } from './Approval.js';
import { G, p } from '../p.js';
import { Body, Btn, Grow, Head, Link, Pop, Sure, Toggle, type MenuRow } from '../parts.js';
import { FormSheet } from './Over.js';
import { Job } from './Jobs.js';
import { useJobs } from './jobWords.js';
import { Plays } from './Plays.js';

/** A team: what it is for, a box to ask it in, who is on it and what each is doing, and the notes they all read. */

const SEND = 'M12 18V6M7 11l5-5 5 5';
const DOT = { waiting: 'var(--amber)', working: 'var(--dot-working)', ready: 'var(--dot-idle)' } as const;

export function TeamPage({ channel, front }: { channel: Channel; front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const overview = useChannelOverview(channel.id);
  const members = channelMembers(state, channel).filter((b) => !b.archived);
  const lead = channelLead(channel, members.map((b) => b.id));
  const others = state.bots.filter((b) => !b.archived && !channel.memberBotIds.includes(b.id));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [naming, setNaming] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; rows: MenuRow[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [leaving, setLeaving] = useState<Id | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const { askFocus, askDraft } = state;
  const waiting = state.pendingApprovals.filter((a) => (overview?.waiting ?? []).some((w) => w.kind === 'approval' && w.approval.id === a.id));
  const asks = suggestedAsks(channel, overview?.threads.length ?? null);
  const name = displayChannelName(channel.name);
  /* Its own jobs, until they are over: then they are in its conversations. */
  const threads = new Set((overview?.threads ?? []).map((t) => t.thread.id));
  const jobs = useJobs().filter((j) => threads.has(j.threadId) && j.relay.state !== 'done' && j.relay.state !== 'stopped');

  /* A team just made lands here ready to be asked, its first question in the box. */
  useEffect(() => {
    if (askFocus !== channel.id || members.length === 0) return;
    if (askDraft && !text.trim()) setText(askDraft);
    field.current?.focus();
    actions.store.set({ askFocus: null, askDraft: null });
  }, [askFocus, askDraft, channel.id, actions]);

  const ask = async (words: string): Promise<void> => {
    if (busy || !words.trim() || members.length === 0) return;
    setBusy(true);
    if (await actions.askTeam(channel.id, words.trim())) setText('');
    setBusy(false);
  };
  const at = (e: React.MouseEvent, rows: MenuRow[], w = 200): void => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ x: r.right - w, y: r.bottom + 6, rows });
  };
  const setMembers = (ids: Id[]): void => void actions.setChannelMembers(channel.id, ids);

  return (
    <>
      <Head title={name} sub={members.length === 1 ? '1 agent' : `${members.length} agents`}>
        <Grow />
        <Btn kind="ghost sm" onClick={() => setNaming(true)}>
          What It’s For
        </Btn>
        <Btn kind="white" disabled={others.length === 0} onClick={(e) => at(e, others.map((b) => ({ label: b.name, run: () => setMembers([...channel.memberBotIds, b.id]) })))}>
          Add an Agent
        </Btn>
        <Btn kind="ghost icon" aria-label={`More for ${name}`} title="More" aria-haspopup="menu" onClick={(e) => at(e, [{ label: `Delete ${name}…`, run: () => setDeleting(true) }])}>
          <G d="M5 12h.01M12 12h.01M19 12h.01" s={18} w={3} />
        </Btn>
      </Head>
      <Body front={front} className="scroll home">
        <div className={p('h-main')}>
          {deleting ? <DeleteAsk target={{ channelId: channel.id }} name={name} onClose={() => setDeleting(false)} onDone={() => (actions.setView({ kind: 'home' }), actions.store.toast('info', `${name} and its conversations are deleted. Its agents are still here`))} /> : null}
          <div>
            <div className={p('h1')}>What Should the Team Do?</div>
            <p className={`${p('muted')} lob-none`} style={{ marginTop: 6 }}>
              {channel.purpose.trim() || 'The right agent picks it up'}
            </p>
            <form
              className={p('ask big')}
              onSubmit={(e) => {
                e.preventDefault();
                void ask(text);
              }}
            >
              <input ref={field} value={text} disabled={members.length === 0} placeholder={members.length === 0 ? 'Add an agent to this team first' : `Ask ${name}`} aria-label={`Ask ${name}`} autoComplete="off" onChange={(e) => setText(e.target.value)} />
              <button type="submit" className={p('send')} aria-label="Ask" disabled={busy}>
                <G d={SEND} s={16} w={2} />
              </button>
            </form>
            {asks.length > 0 && members.length > 0 ? (
              <div className={p('row g8 wrap')} style={{ marginTop: 10 }}>
                {asks.map((q) => (
                  <button key={q} type="button" className={p('pill sug')} onClick={() => (setText(q), field.current?.focus())}>
                    {q}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {waiting.length > 0 ? (
            <div>
              <div className={p('sh')}>
                <b>Approvals</b>
                <span className={p('num')} style={{ color: 'var(--amber)' }}>
                  {waiting.length}
                </span>
              </div>
              <div className="lob-cards">
                {waiting.map((a) => (
                  <ApprovalCard key={a.id} approval={a} away />
                ))}
              </div>
            </div>
          ) : null}
          {jobs.length > 0 ? (
            <div className={p('jbs')}>
              <div className={p('sh')}>
                <b>Running Now</b>
              </div>
              {jobs.map((j) => (
                <Job key={j.id} job={j} />
              ))}
            </div>
          ) : null}
          <Plays channel={channel} members={members} />
          <div className={p('panel')}>
            <div className={p('sh pad')}>
              <b>The Team</b>
            </div>
            {members.length === 0 ? <p className={`${p('muted')} lob-none`} style={{ padding: '0 16px 14px' }}>Nobody is on this team yet</p> : null}
            {[...members]
              .sort((a, b) => Number(b.id === lead) - Number(a.id === lead))
              .map((b) => {
                const m = overview?.members.find((x) => x.botId === b.id) ?? { botId: b.id, activity: null, waiting: 0 };
                const s = memberStatus(m, waitingThreadOf(overview?.waiting ?? [], b.id));
                const rows: MenuRow[] = [
                  { label: `Talk to ${b.name}`, run: () => void actions.openBot(b.id) },
                  ...(b.id === lead ? [] : [{ label: 'Make It the Lead', run: () => void actions.setChannelLead(channel.id, b.id) }]),
                  ...(channel.memberBotIds.length > 1 ? [null, { label: 'Take It Off the Team…', run: () => setLeaving(b.id) }] : []),
                ];
                return (
                  <div key={b.id} className={p('arow')} onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, rows }))}>
                    <BotSigil id={b.id} name={b.name} size={32} />
                    <button type="button" className={`${p('two grow')} lob-plainb`} onClick={() => void (s.threadId ? actions.openThread(s.threadId) : actions.openBot(b.id))}>
                      <b>
                        {b.name}
                        {b.id === lead ? <span className={`${p('muted')} lob-lead`}>Leads</span> : null}
                      </b>
                      <span className={p('muted clip')}>{s.detail ?? (b.role.trim().replace(/^./, (c) => c.toUpperCase()) || 'Ready')}</span>
                    </button>
                    <span className={p('state')} style={{ color: s.tone === 'waiting' ? 'var(--amber)' : 'var(--t3)' }}>
                      <i style={{ background: DOT[s.tone as keyof typeof DOT] ?? DOT.ready }} />
                      <span className={p('clip')}>{s.headline}</span>
                    </span>
                    <Btn kind="ghost icon" aria-label={`More for ${b.name}`} aria-haspopup="menu" onClick={(e) => at(e, rows)}>
                      <G i="more" s={16} />
                    </Btn>
                  </div>
                );
              })}
          </div>
          <div className={p('panel')}>
            <div className={p('sh pad')}>
              <b>Conversations</b>
            </div>
            {overview === null ? <p className={`${p('muted')} lob-none`} style={{ padding: '0 16px 14px' }}>Reading them…</p> : null}
            {overview?.threads.length === 0 ? <p className={`${p('muted')} lob-none`} style={{ padding: '0 16px 14px' }}>None yet. Ask the team something above</p> : null}
            {overview?.threads.map(({ thread, lastBy }) => (
              <button key={thread.id} type="button" className={p('arow')} onClick={() => void actions.openThread(thread.id)}>
                {lastBy && lastBy !== 'person' ? <BotSigil id={lastBy} name={botById(state, lastBy)?.name} size={32} /> : <G i="chat" s={18} />}
                <span className={p('two grow')}>
                  <b className={p('clip')}>{thread.title.trim() || 'New conversation'}</b>
                  <span className={p('muted')}>{lastBy === 'person' ? 'You' : lastBy ? (botById(state, lastBy)?.name ?? 'An agent') : 'Nobody yet'}</span>
                </span>
                <small className={p('muted')}>{formatRelative(thread.lastActiveAt)}</small>
              </button>
            ))}
          </div>
        </div>
        <div className={p('h-side')}>
          <Notes channel={channel} />
          <div className={p('panel pad')}>
            <div className={p('sh')}>
              <b>How It Works</b>
            </div>
            <Switch label="Agents offer to help" note="After an answer, another agent here can offer to take the next step" on={channel.proactive} set={(on) => actions.setChannelProactive(channel.id, on)} />
            <Switch label="Daily summary" note="Each weekday at 9:00 AM: what got done, what’s stuck and what’s next. Nothing on a quiet day" on={channel.digestRoutineId !== null} set={(on) => actions.setChannelDigest(channel.id, on)} />
          </div>
        </div>
      </Body>
      {menu ? <Pop id="ctxmenu" at={menu} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
      {leaving ? (
        <Sure title={`Take ${botById(state, leaving)?.name ?? 'it'} off ${name}?`} yes="Take It Off" onClose={() => setLeaving(null)} onYes={() => (setLeaving(null), setMembers(channel.memberBotIds.filter((id) => id !== leaving)))}>
          It stays on this computer, and keeps what it knows
        </Sure>
      ) : null}
      {naming ? (
        <FormSheet
          title="What It’s For"
          lede="Every agent here reads this before it answers"
          fields={[{ key: 'purpose', label: 'One or two sentences', value: channel.purpose, optional: true }]}
          onSave={async (v) => {
            await actions.setChannelPurpose(channel.id, (v['purpose'] ?? '').replace(/\s+/g, ' ').trim());
            setNaming(false);
            return { ok: true };
          }}
          onClose={() => setNaming(false)}
        />
      ) : null}
    </>
  );
}

function Switch({ label, note, on, set }: { label: string; note: string; on: boolean; set: (on: boolean) => Promise<unknown> }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <div className={p('crow')}>
      <span className={p('two grow')}>
        <span>{label}</span>
        <small>{note}</small>
      </span>
      <Toggle
        label={label}
        on={on}
        disabled={busy}
        onChange={(v) => {
          setBusy(true);
          void set(v).finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

type Key = 'decisions' | 'facts' | 'questions';
const GROUPS: ReadonlyArray<readonly [Key, string, string]> = [
  ['decisions', 'Decisions', 'Add a Decision'],
  ['facts', 'Good to Know', 'Add Something to Know'],
  ['questions', 'Open Questions', 'Add a Question'],
];

/** What every agent on the team reads before it answers. */
function Notes({ channel }: { channel: Channel }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [edit, setEdit] = useState<{ key: Key; id: Id | null; text: string } | null>(null);
  const lists = (): Record<Key, Array<{ id?: Id; text: string }>> => {
    const of = (k: Key): Array<{ id?: Id; text: string }> => (channel.brief?.[k] ?? []).map(({ id, text }) => ({ id, text }));
    return { decisions: of('decisions'), facts: of('facts'), questions: of('questions') };
  };
  const save = (next: ReturnType<typeof lists>): void => void actions.setChannelBrief(channel.id, next).then(() => setEdit(null));
  const commit = (): void => {
    if (!edit) return;
    const words = edit.text.trim();
    const next = lists();
    if (edit.id === null) {
      if (!words) return setEdit(null);
      next[edit.key].push({ text: words });
    } else next[edit.key] = words ? next[edit.key].map((i) => (i.id === edit.id ? { ...i, text: words } : i)) : next[edit.key].filter((i) => i.id !== edit.id);
    save(next);
  };
  const by = (i: BriefItem): string => (i.by === 'template' ? 'Starter note' : `${i.by === 'person' ? 'You' : (botById(state, i.by)?.name ?? 'An agent')} · ${formatRelative(i.at)}`);
  const field = (
    <input
      className={`${p('pedit')} lob-note`}
      autoFocus
      maxLength={280}
      value={edit?.text ?? ''}
      aria-label="Note"
      onChange={(e) => edit && setEdit({ ...edit, text: e.target.value })}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setEdit(null);
        }
      }}
    />
  );
  return (
    <div className={p('panel pad')}>
      <div className={p('sh')}>
        <b>Team Notes</b>
      </div>
      <p className={`${p('muted')} lob-none`}>Every agent here reads these before it answers</p>
      {GROUPS.map(([key, title, add]) => {
        const items = channel.brief?.[key] ?? [];
        return (
          <div key={key} className="lob-notes">
            {items.length > 0 ? <small className={p('muted')}>{title}</small> : null}
            {items.map((i) =>
              edit?.id === i.id ? (
                <div key={i.id}>{field}</div>
              ) : (
                <div key={i.id} className={p('crow')}>
                  <button type="button" className={`${p('two grow')} lob-plainb`} title="Change it" onClick={() => setEdit({ key, id: i.id, text: i.text })}>
                    <span>{i.text}</span>
                    <small>{by(i)}</small>
                  </button>
                  <Btn
                    kind="ghost icon"
                    aria-label={key === 'questions' ? 'Answered' : 'Remove'}
                    title={key === 'questions' ? 'Answered' : 'Remove'}
                    onClick={() => {
                      const was = lists();
                      const next = lists();
                      next[key] = next[key].filter((x) => x.id !== i.id);
                      save(next);
                      actions.store.toast('info', key === 'questions' ? 'Off the list' : 'Note removed', { label: 'Undo', run: () => void actions.setChannelBrief(channel.id, was) });
                    }}
                  >
                    <G i={key === 'questions' ? 'check' : 'x'} s={14} />
                  </Btn>
                </div>
              ),
            )}
            {edit?.key === key && edit.id === null ? field : <Link onClick={() => setEdit({ key, id: null, text: '' })}>{add}</Link>}
          </div>
        );
      })}
    </div>
  );
}

/** New Team: a ready-made crew, or your own agents together. */
export function NewTeam({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [name, setName] = useState('');
  const [on, setOn] = useState<readonly Id[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const check = name.trim() ? checkChannelName(name, realChannels(state).map((c) => c.name)) : null;
  const make = async (what: string, go: () => Promise<{ ok: true } | { ok: false; message: string }>): Promise<void> => {
    if (busy) return;
    setBusy(what);
    setSaid(null);
    const got = await go();
    setBusy(null);
    if (!got.ok) setSaid(got.message.replace(/\.$/, ''));
  };
  const own = (): void => {
    if (!check?.ok) return setSaid(check?.message.replace(/\.$/, '') ?? 'Give the team a name');
    const wrong = membersError([...on]);
    if (wrong) return setSaid(wrong.replace(/\.$/, ''));
    void make('own', () => actions.createChannel(check.name, [...on]) as Promise<{ ok: true } | { ok: false; message: string }>);
  };
  return (
    <>
      <Head title="New Team" />
      <Body front={front} className="sx-pg first">
        <div className={p('sx-in')}>
          <h2>Start a Team</h2>
          <p>A few agents with one purpose, and a lead who hands out the work. Give the team a job, and the right one takes it.</p>
          <div className={p('gl')}>
            {TEAM_TEMPLATES.map((t) => (
              <div key={t.id} className={p('gl-r')}>
                <G i="users" s={18} />
                <span className={p('two grow')}>
                  <span>{t.name}</span>
                  <small className={p('muted')}>
                    {t.plays.map((x) => x.name).join(', ')}
                  </small>
                </span>
                <Btn title={`${t.blurb} ${teamAgentNames(t).join(', ')}`} disabled={busy !== null} onClick={() => void make(t.id, () => actions.createTeam(t.id) as Promise<{ ok: true } | { ok: false; message: string }>)}>
                  {busy === t.id ? 'Setting Up…' : 'Start'}
                </Btn>
              </div>
            ))}
          </div>
          {bots.length > 0 ? (
            <form
              className="lob-own"
              onSubmit={(e) => {
                e.preventDefault();
                own();
              }}
            >
              <div className={p('sh')}>
                <b>Or Put Your Own Together</b>
              </div>
              <label className={p('fld')}>
                <span>Name</span>
                <input value={name} placeholder="Month end" maxLength={60} onChange={(e) => (setName(e.target.value), setSaid(null))} />
              </label>
              <div className={p('gl')}>
                {bots.map((b) => (
                  <label key={b.id} className={p('gl-r')}>
                    <input type="checkbox" checked={on.includes(b.id)} onChange={() => (setOn(on.includes(b.id) ? on.filter((x) => x !== b.id) : [...on, b.id]), setSaid(null))} />
                    <BotSigil id={b.id} name={b.name} size={28} />
                    <span className={p('two grow')}>
                      <span>{b.name}</span>
                      <small className={p('muted clip')}>{b.role}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className={p('row g8')}>
                {said ? (
                  <small className={p('amb grow')} role="alert">
                    {said}
                  </small>
                ) : (
                  <Grow />
                )}
                <Btn onClick={() => actions.setView({ kind: 'home' })}>Cancel</Btn>
                <button type="submit" className={p('btn white')} disabled={busy !== null || !name.trim() || on.length === 0}>
                  {busy === 'own' ? 'Making It…' : 'Make the Team'}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      </Body>
    </>
  );
}

/** Another company on this computer: its own agents, apps, files and history. */
export function NewCompany({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const taken = state.workspaces.some((w) => w.name.toLowerCase() === name.trim().toLowerCase());
  const go = async (): Promise<void> => {
    if (!name.trim() || taken || busy) return;
    setBusy(true);
    const got = await actions.createWorkspace(name.trim());
    setBusy(false);
    if (!got.ok) setSaid(got.message.replace(/\.$/, ''));
  };
  return (
    <>
      <Head title="Add Another Company" />
      <Body front={front} className="sx-pg first">
        <form
          className={p('sx-in')}
          onSubmit={(e) => {
            e.preventDefault();
            void go();
          }}
        >
          <h2>Add Another Company</h2>
          <p>Its own agents, apps, files and history. Nothing in one can see anything in the other, and both keep working while you’re in either.</p>
          <label className={p('fld')}>
            <span>Name</span>
            <input value={name} autoFocus maxLength={60} placeholder="Northwind" onChange={(e) => (setName(e.target.value), setSaid(null))} />
            {taken || said ? (
              <small className={p('amb')} role="alert">
                {taken ? `${name.trim()} is already on this computer` : said}
              </small>
            ) : (
              <small className={p('muted')}>You can change it later</small>
            )}
          </label>
          <div className={p('sx-a')}>
            <button type="submit" className={p('btn white')} disabled={!name.trim() || taken || busy}>
              {busy ? 'Adding It…' : 'Add It'}
            </button>
            <Btn kind="ghost" onClick={() => actions.setView({ kind: 'home' })}>
              Not Now
            </Btn>
          </div>
        </form>
      </Body>
    </>
  );
}
