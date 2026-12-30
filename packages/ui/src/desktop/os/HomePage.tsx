import { canSpeak, hush, sayIt, useSpeech, voicePrefs } from '../../lib/speech.js';
import { goSettings } from '../shell/goSettings.js';
import { tell } from '../tell.js';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { isSeveral, jobNeedsPerson, type HomeOverview, type RunSummary } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, type AppState } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useReadinessFix } from '../../components/Readiness.js';
import { useOpenJobs } from '../../lib/delegatedWaiting.js';
import { checkNotes } from '../../components/canvas/checkNotes.js';
import { formatCents } from '../../lib/format.js';
import { scrollMotion } from '../../lib/presence.js';
import { STARTER_JOBS } from '../../lib/starterJobs.js';
import { blockedTitle, useNeedsYou } from '../../views/Home.js';
import { needsSignIn } from '../../views/NotSignedIn.js';
import { calendarAt, useNext } from '../agenda.js';
import { doing, jobsNow } from '../agentsNow.js';
import { agentFor } from '../ask.js';
import { AppIcon, G, p } from '../p.js';
import { Btn, Link } from '../parts.js';
import { briefPrefs } from '../prefs.js';
import { ApprovalCard } from '../lob/Approval.js';
import { readAsk } from '../lob/asks.js';
import { JobCard, SetupCard } from '../lob/Cards.js';
import { Jobs } from '../lob/Jobs.js';
import { jobsAt, useJobs } from '../lob/jobWords.js';
import { plan } from '../lob/planWords.js';
import { useThinksWith } from '../lob/thinksWith.js';
import { CompanyLogo } from '../CompanyLogo.js';
import { BrandTile } from '../Brand.js';
import { planWords, useModels } from '../models.js';
import { setupAskOf } from '../../components/SetupCard.js';
import { speakable } from '../../mobile/Voice.js';

/**
 * Lobstack › Home: what happened, one box to ask in, the jobs under way, what
 * needs you, and every agent.
 */

const SEEN = 'harness.home.seen';
const read = (): string => {
  try {
    return globalThis.localStorage?.getItem(SEEN) ?? '';
  } catch {
    return '';
  }
};

/** What each agent finished, newest first, one job each. `open` are the conversations whose job isn't over. */
export function finishedBy(recent: readonly RunSummary[], open: ReadonlySet<string> = new Set(), max = 3): Array<{ botId: string; job: string; more: number; threadId: string; runId: string }> {
  const by = new Map<string, { botId: string; job: string; more: number; threadId: string; runId: string }>();
  for (const r of recent) {
    /* A plan somebody still has to approve is not a finished job. */
    if (r.run.status !== 'done' || open.has(r.run.threadId)) continue;
    const had = by.get(r.run.botId);
    if (had) had.more += 1;
    else by.set(r.run.botId, { botId: r.run.botId, job: r.threadTitle.trim() || r.run.prompt.trim() || 'a job', more: 0, threadId: r.run.threadId, runId: r.run.id });
  }
  return [...by.values()].slice(0, max);
}

/** "Northwind · 6 agents · $0.42 on models today" */
export function homeLine(name: string, agents: number, spent: number | null): string {
  return [name.trim(), agents === 0 ? 'No agents yet' : agents === 1 ? '1 agent' : `${agents} agents`, spent === null || agents === 0 ? '' : `${formatCents(spent)} on models today`].filter(Boolean).join(' · ');
}

const STATE_WORD = { working: 'Working', waiting: 'Needs your approval', stuck: 'Stopped', idle: 'Idle' } as const;
const DOT = { working: 'var(--dot-working)', waiting: 'var(--amber)', stuck: 'var(--amber)', idle: 'var(--dot-idle)' } as const;
const clock = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const since = (iso: string): string => {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  return `${days === 0 ? '' : days === 1 ? 'yesterday at ' : `${d.toLocaleDateString(undefined, { weekday: 'long' })} at `}${clock(iso)}`;
};

/** Nothing needs you: say so, and show the last things you said yes to. */
export function AllDone(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const last = state.recentDecisions.filter((a) => a.state === 'granted' && a.decidedBy === 'person').slice(0, 2);
  return (
    <div className={p('gl sx-done')}>
      <div className={p('gl-r')}>
        <span className={p('sx-ok')}>
          <G i="check" s={16} />
        </span>
        <span className={p('two grow')}>
          <span>Nothing needs you</span>
          <small className={p('muted')}>Agents ask here before they send, pay or delete</small>
        </span>
      </div>
      {last.map((a) => (
        <button key={a.id} type="button" className={p('gl-r')} onClick={() => void actions.openThread(a.threadId)}>
          <BotSigil id={a.botId} name={botById(state, a.botId)?.name} size={24} />
          <span className={p('grow clip')}>{a.intention}</span>
          <small className={p('num')} style={{ color: 'var(--goldtext)' }}>
            You approved · {clock(a.decidedAt ?? a.createdAt)}
          </small>
        </button>
      ))}
    </div>
  );
}

export function HomePage({ overview }: { overview: HomeOverview | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const laid = useJobs();
  const onJobs = useMemo(() => new Set(laid.flatMap((j) => j.relay.steps.flatMap((s) => (s.status === 'working' && s.runId ? [s.runId] : [])))), [laid]);
  const all = useMemo(() => [...state.pendingApprovals].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [state.pendingApprovals]);
  const waiting = useMemo(() => all.filter((a) => !onJobs.has(a.runId)), [all, onJobs]);
  const handed = useOpenJobs();
  const plans = handed.filter((j) => jobNeedsPerson(j.status)).map((j) => j.id);
  const total = all.length + plans.length;
  const recent = overview?.recent ?? [];
  const finished = finishedBy(recent, new Set(handed.map((j) => j.threadId)));
  const stuck = recent.filter((r) => r.run.status === 'failed').slice(0, 2);
  const newest = recent[0]?.run.id ?? '';
  const [seen, setSeen] = useState(read);
  const [saying, setSaying] = useState(false);
  const speech = useSpeech();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [more, setMore] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const story = useRef<HTMLDivElement>(null);
  const needs = useNeedsYou();
  const [soon] = useNext(1);
  const nameOf = (id: string): string => botById(state, id)?.name ?? 'An agent';
  const first = waiting[0] ?? all[0];
  const showBrief = briefPrefs.use().on && newest !== '' && newest !== seen && finished.length > 0;

  /* Things you have asked for before, or that people start with: one press puts the words in the box and starts. */
  const again = useMemo(() => [...new Set(recent.map((r) => r.run.prompt.trim()).filter((t) => t.length > 8 && t.length < 72))].slice(0, 3), [recent]);

  const start = async (words: string): Promise<void> => {
    const job = words.trim();
    if (!job || sending) return;
    if (isSeveral(job) && bots.length > 0) {
      setText('');
      plan.open(job, (w) => {
        setText(w);
        requestAnimationFrame(() => field.current?.focus());
      });
      return;
    }
    const agent = agentFor(job, bots);
    if (!agent) return;
    setSending(true);
    const got = await actions.ask('relay.start', { text: job, steps: [{ botId: agent.id, part: job, ask: false }] });
    setSending(false);
    if (!got) return;
    setText('');
    jobsAt.put(got);
  };
  const goTo = (id: string): void => {
    const card = main.current?.querySelector<HTMLElement>(`[data-approval-id="${CSS.escape(id)}"]`);
    if (!card) return actions.setView({ kind: 'approvals', focus: id });
    card.scrollIntoView({ block: 'center', behavior: scrollMotion() });
    card.classList.add('p-bf-at');
    setTimeout(() => card.classList.remove('p-bf-at'), 1600);
    card.querySelector<HTMLElement>('.p-btn')?.focus({ preventScroll: true });
  };
  /* Said once, the first time the computer's own voice does the reading. */
  const offerVoice = (): void => {
    if (speech?.voice.state !== 'missing' || voicePrefs.get().who === 'computer') return;
    try {
      if (localStorage.getItem('lob.voice.told')) return;
      localStorage.setItem('lob.voice.told', '1');
    } catch {
      return;
    }
    tell('Lobstack has voices that sound more like people', { act: 'Hear Them', run: () => goSettings(actions, 'voice') });
  };
  const listen = (): void => {
    if (saying) {
      hush();
      return setSaying(false);
    }
    setSaying(true);
    sayIt(speakable(`While you were away. ${story.current?.innerText ?? ''}`), { done: () => setSaying(false) });
    offerVoice();
  };
  const startWith = (): ReactNode => {
    if (!first) return null;
    const it = readAsk(first, nameOf(first.botId));
    const to = it.rows.find(([k]) => k === 'To')?.[1] ?? /^(?:Email|Reply) to ([^·]+)/.exec(it.head)?.[1]?.trim();
    const words = it.amount && to ? `${nameOf(first.botId)}’s payment to ${to}` : /^(Email|Reply)/.test(it.head) && to ? `${nameOf(first.botId)}’s ${it.head.startsWith('Reply') ? 'reply' : 'email'} to ${to}` : `${it.title.replace(/\.$/, '')}, from ${nameOf(first.botId)}`;
    return (
      <>
        Start with <Ref onClick={() => goTo(first.id)}>{words}</Ref>
        {it.amount && to ? `, ${it.amount}` : ''}.
      </>
    );
  };

  const box = (
    <form
      className={p('ask big')}
      onSubmit={(e) => {
        e.preventDefault();
        void start(text);
      }}
    >
      <input id="job" ref={field} value={text} placeholder="Describe a job. The right agent takes it" aria-label="Describe a job" autoComplete="off" onChange={(e) => setText(e.target.value)} />
      <button type="submit" className={p('send')} aria-label="Hand off" disabled={sending}>
        <G d="M12 18V6M7 11l5-5 5 5" s={16} w={2} />
      </button>
    </form>
  );

  if (bots.length === 0) return <FirstAgent />;

  const shown = more ? waiting : waiting.slice(0, 8);
  return (
    <>
      <div className={p('h-main')} ref={main}>
        <div className={p(showBrief && 'bf-top')}>
          {showBrief ? (
            <section className={p('bf')} aria-label="The Brief">
              <div className={p('bf-h')}>
                <b>While You Were Away</b>
                {recent.at(-1)?.run.endedAt ? <small className={p('muted')}>Since {since(recent.at(-1)!.run.endedAt!)}</small> : null}
              </div>
              <div ref={story} className="lob-story">
                <p>
                  {finished.map((f) => (
                    <span key={f.botId}>
                      <b>{nameOf(f.botId)}</b> finished <Ref onClick={() => actions.setView({ kind: 'run', runId: f.runId })}>{f.job}</Ref>
                      {f.more > 0 ? ` and ${f.more} more` : ''}
                      {f.more === 0 && f.job.endsWith('…') ? ' ' : '. '}
                    </span>
                  ))}
                </p>
                {stuck.length > 0 ? (
                  <p className={p('bf-st')}>
                    <G i="warn" s={16} c="var(--amber)" />
                    <span>
                      {stuck.length === 1 ? 'One thing is stuck' : `${stuck.length} things are stuck`}:{' '}
                      {stuck.map((r, i) => (
                        <span key={r.run.id}>
                          {i > 0 ? ' and ' : ''}
                          <Ref onClick={() => void actions.openThread(r.run.threadId)}>{r.threadTitle.trim() || r.run.prompt.trim() || 'a job'}</Ref>
                        </span>
                      ))}
                      .
                    </span>
                  </p>
                ) : null}
                <p>
                  {total === 0 ? 'Nothing needs you.' : `${total === 1 ? 'One thing needs' : `${total} things need`} you. `}
                  {startWith()}
                  {soon ? (
                    <>
                      {' '}
                      Next for you: <Ref onClick={() => calendarAt.open(soon.event)}>{soon.event.title || 'No title'}</Ref>. {soon.words}
                    </>
                  ) : null}
                </p>
              </div>
              <div className={p('bf-f')}>
                {first ? (
                  <Btn kind="white" onClick={() => goTo(first.id)}>
                    {total === 1 ? 'Answer It' : 'Start There'}
                  </Btn>
                ) : null}
                {canSpeak() ? (
                  <Btn kind="ghost" onClick={listen}>
                    {saying ? <G d="M7 7h10v10H7z" s={16} /> : <G i="vol" s={16} />}
                    <span>{saying ? 'Stop' : 'Listen'}</span>
                  </Btn>
                ) : null}
                <span className={p('grow')} />
                <Btn
                  kind="ghost"
                  onClick={() => {
                    const keep = (v: string): void => {
                      setSeen(v);
                      try {
                        globalThis.localStorage?.setItem(SEEN, v);
                      } catch {
                        // It comes back next time, which is fine.
                      }
                    };
                    keep(newest);
                    actions.store.toast('info', 'The Brief comes back when there’s something new', { label: 'Undo', run: () => keep(seen ?? '') });
                  }}
                >
                  Got It
                </Btn>
              </div>
            </section>
          ) : null}
          <div className={p('h1')}>What Do You Need Done?</div>
          {box}
          {again.length > 0 ? (
            <div className={p('row g8 wrap')} style={{ marginTop: 10 }}>
              {again.map((t) => (
                <button key={t} type="button" className={p('pill sug')} onClick={() => void start(t)}>
                  {t}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {laid.length > 0 ? <Jobs jobs={laid} /> : null}
        {state.status !== 'open' ? <Offline /> : null}
        {needs.blocked.length + needs.checks.length + sharedFixes(state).length > 0 ? <ToFix needs={needs} /> : null}

        {waiting.length + plans.length > 0 ? (
          <div>
            <div className={p('sh')}>
              <b>Approvals</b>
              <span className={p('num')} style={{ color: 'var(--amber)' }}>
                {waiting.length + plans.length}
              </span>
            </div>
            <div className="lob-cards">
              {plans.map((id) => (
                <JobCard key={id} jobId={id} alone />
              ))}
              {shown.map((a) => (setupAskOf(a) ? <SetupCard key={a.id} approval={a} /> : <ApprovalCard key={a.id} approval={a} away />))}
              {waiting.length > shown.length ? (
                <div>
                  <Btn onClick={() => setMore(true)}>Show {waiting.length - shown.length} More</Btn>
                </div>
              ) : null}
            </div>
          </div>
        ) : total === 0 ? (
          <div>
            <div className={p('sh')}>
              <b>Approvals</b>
            </div>
            <AllDone />
          </div>
        ) : null}

        <div className={p('panel')}>
          <div className={p('sh pad')}>
            <b>Agents</b>
            <Link onClick={() => actions.setView({ kind: 'agents' })}>See All</Link>
          </div>
          {bots.map((b) => {
            const now = doing(state, b, jobs.get(b.id));
            return (
              <button key={b.id} type="button" className={p('arow')} onClick={() => void actions.openBot(b.id)}>
                <BotSigil id={b.id} name={b.name} size={32} />
                <span className={p('two grow')}>
                  <b>{b.name}</b>
                  <span className={p('muted')}>{now.words}</span>
                </span>
                <span className={p('state')} style={{ color: now.dot === 'waiting' || now.dot === 'stuck' ? 'var(--amber)' : 'var(--t3)' }}>
                  <i style={{ background: DOT[now.dot] }} />
                  {now.words === 'Waiting for you' ? now.words : STATE_WORD[now.dot]}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <Aside overview={overview} brief={showBrief} />
    </>
  );
}

const Ref = ({ children, onClick }: { children: ReactNode; onClick: () => void }): JSX.Element => (
  <span
    role="button"
    tabIndex={0}
    className={p('bf-a')}
    onClick={onClick}
    onKeyDown={(e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      onClick();
    }}
  >
    {children}
  </span>
);

/** Lobstack isn't answering, or the internet is out: what waits, and a way to look again. */
function Offline(): JSX.Element {
  const state = useAppState();
  const bots = state.bots.filter((b) => !b.archived);
  const working = bots.filter((b) => state.presence[b.id]?.state === 'working');
  return (
    <div>
      <div className={p('sh')}>
        <b>{state.status === 'failed' ? 'Lobstack Stopped' : 'You’re Offline'}</b>
        <Link onClick={() => location.reload()}>Try Again</Link>
      </div>
      <div className={p('gl')}>
        {working.length > 0 ? (
          working.map((b) => (
            <div key={b.id} className={p('gl-r')}>
              <BotSigil id={b.id} name={b.name} size={24} />
              <span className={p('grow clip')}>{b.name}</span>
              <small className={p('muted')}>Carries on when it’s back</small>
            </div>
          ))
        ) : (
          <div className={p('gl-r')}>
            <G i="wifioff" s={18} />
            <span className={p('grow')}>Nothing is lost. Agents carry on when it’s back</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Changes from the people you share this company with, that wait for you. */
const sharedFixes = (state: AppState): Array<{ id: string; title: string; note: string }> =>
  state.sharing.shared
    ? [
        ...state.sharing.conflicts.map((c) => ({ id: c.itemId, title: `${c.name} was changed in two places`, note: 'Choose which one to keep' })),
        ...(state.sharing.suggestions.length > 0 ? [{ id: 'suggested', title: state.sharing.suggestions.length === 1 ? 'Your team changed one thing' : `Your team changed ${state.sharing.suggestions.length} things`, note: 'Look before they are used here' }] : []),
      ]
    : [];

/** What stops an agent working, with the one thing that fixes it. */
function ToFix({ needs }: { needs: ReturnType<typeof useNeedsYou> }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const shared = sharedFixes(state);
  return (
    <div>
      <div className={p('sh')}>
        <b>To Fix</b>
      </div>
      <div className={p('gl')}>
        {needs.blocked.map(({ bot, item }) => (
          <Blocked key={bot.id} bot={bot} item={item} />
        ))}
        {needs.checks.map((n) => (
          <Check key={n.id} note={n} />
        ))}
        {shared.map((x) => (
          <div key={x.id} className={p('gl-r')}>
            <G i="users" s={18} />
            <span className={p('two grow')}>
              <span>{x.title}</span>
              <small className={p('muted')}>{x.note}</small>
            </span>
            <Btn onClick={() => actions.setView({ kind: 'settings', tab: 'sharing' })}>See It</Btn>
          </div>
        ))}
      </div>
    </div>
  );
}
function Blocked({ bot, item }: ReturnType<typeof useNeedsYou>['blocked'][number]): JSX.Element {
  const fix = useReadinessFix(bot.id);
  const actions = useActions();
  return (
    <div className={p('gl-r')}>
      <BotSigil id={bot.id} name={bot.name} size={28} />
      <span className={p('two grow')}>
        <span>{blockedTitle(bot.name, item)}</span>
        <small className={p('muted')}>{item.detail.replace(/\.$/, '')}</small>
      </span>
      <Btn onClick={() => (item.fix && item.fixLabel ? fix(item.fix) : void actions.openBot(bot.id))}>{item.fix && item.fixLabel ? item.fixLabel : 'Open'}</Btn>
    </div>
  );
}
/** A site wants to see a person. Passed once in the agent's own browser, it can read the site after. */
function Check({ note }: { note: ReturnType<typeof useNeedsYou>['checks'][number] }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const name = botById(state, note.botId)?.name ?? 'An agent';
  const drop = (): void => {
    checkNotes.drop(note.id);
    void actions.transport.request('browser.dismissCheckNote', { id: note.id }).catch(() => undefined);
  };
  return (
    <div className={p('gl-r')}>
      <BotSigil id={note.botId} name={name} size={28} />
      <span className={p('two grow')}>
        <span>{note.host} wants to check you’re a person</span>
        <small className={p('muted')}>Do it once in {name}’s browser, and {name} can read the site after</small>
      </span>
      <Btn kind="ghost" onClick={drop}>
        Not Now
      </Btn>
      <Btn
        onClick={() =>
          void actions.transport.request('bot.browserSignIn', { botId: note.botId, url: note.url, humanCheck: true }).then(drop, (e: unknown) => actions.store.toast('error', e instanceof Error ? e.message.replace(/\.$/, '') : 'That didn’t open. Try again'))
        }
      >
        Open It
      </Btn>
    </div>
  );
}

/** Beside it: today's receipts, and this computer. */
function Aside({ overview, brief }: { overview: HomeOverview | null; brief: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const thinks = useThinksWith();
  const today = (overview?.recent ?? []).filter((r) => r.run.endedAt && new Date(r.run.endedAt).toDateString() === new Date().toDateString()).slice(0, 4);
  const models = useModels();
  const plans = (models?.plans ?? []).filter((x) => x.on);
  return (
    <div className={p('h-side')}>
      {brief ? null : (
        <div className={p('panel pad')}>
          <div className={p('sh')}>
            <b>Today’s Receipts</b>
            <Link onClick={() => actions.setView({ kind: 'receipts' })}>All</Link>
          </div>
          {today.length === 0 ? <p className={`${p('muted')} lob-none`}>Each thing an agent does leaves a receipt here</p> : null}
          {today.map((r) => {
            const yes = state.recentDecisions.some((a) => a.runId === r.run.id && a.state === 'granted' && a.decidedBy === 'person');
            return (
              <button key={r.run.id} type="button" className={p('hrc')} onClick={() => actions.setView({ kind: 'receipts' })}>
                <BotSigil id={r.run.botId} name={botById(state, r.run.botId)?.name} size={24} />
                <span className={p('two grow')}>
                  <span className={p('clip')}>{r.threadTitle.trim() || r.run.prompt.trim() || 'A job'}</span>
                  <small style={{ color: yes ? 'var(--goldtext)' : 'var(--t2)' }}>
                    {yes ? 'You approved' : 'Allowed'} · <span className={p('num')}>{clock(r.run.endedAt!)}</span>
                  </small>
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className={p('panel pad')}>
        <div className={p('sh')}>
          <b>{state.inCloud ? 'Cloud Computer' : 'This Computer'}</b>
          <span className={p('muted sm')}>{state.status === 'open' ? 'Always on' : 'Not answering'}</span>
        </div>
        <div className={p('tiles flat')}>
          <div>
            <small>Model</small>
            <b>{thinks()}</b>
          </div>
          <div>
            <small>Cost today</small>
            <b>{overview ? formatCents(overview.spendTodayUsd) : '…'}</b>
          </div>
          <div>
            <small>Agents</small>
            <b>{overview ? `${overview.working.length} working` : '…'}</b>
          </div>
        </div>
        <div className={p('crow')}>
          <AppIcon src="/desktop/lobstack.webp" size={28} radius={7} />
          <span className={p('two grow')}>
            <span>Lobstack</span>
            <small>On this computer</small>
          </span>
          <span className={p('muted sm')}>{state.status === 'open' ? 'Running' : 'Stopped'}</span>
        </div>
        {plans.map((x) => {
          const w = planWords(x.id);
          return (
            <div key={x.id} className={p('crow')}>
              <CompanyLogo id={w.brand} name={w.name} size={28} />
              <span className={p('two grow')}>
                <span>{w.name}</span>
                <small>{x.by === 'key' ? 'Your key' : `Your ${w.name} plan`}</small>
              </span>
              <span className={p('muted sm')}>{x.outUntil ? 'Used up' : 'Logged in'}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A brand-new computer: one agent is enough to begin. */
function FirstAgent(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const thinks = useThinksWith();
  const out = needsSignIn(state.auth);
  return (
    <>
      <div className={p('h-main')}>
        <div>
          <div className={p('h1')}>Start With One Agent</div>
          <p className={`${p('muted')} lob-none`} style={{ marginTop: 6 }}>
            Pick the job you’d most like off your plate. You can add more later
          </p>
        </div>
        <div className={p('gl')}>
          {STARTER_JOBS.slice(0, 4).map((j, i) => (
            <div key={j.id} className={p('gl-r')}>
              <G i={(['mail', 'search', 'receipt', 'people'] as const)[i] ?? 'bolt'} s={18} />
              <span className={p('two grow')}>
                <span>{j.ask}</span>
                <small className={p('muted')}>{j.blurb.replace(/\.$/, '')}</small>
              </span>
              <Btn kind={i === 0 ? 'white' : ''} onClick={() => actions.setView({ kind: 'first_bot', job: j.id })}>
                Add
              </Btn>
            </div>
          ))}
          <div className={p('gl-r')}>
            <G i="plus" s={18} />
            <span className={p('two grow')}>
              <span>Something else</span>
              <small className={p('muted')}>Describe it in your own words</small>
            </span>
            <Btn onClick={() => actions.setView({ kind: 'first_bot' })}>Describe</Btn>
          </div>
        </div>
        <div>
          <div className={p('sh')}>
            <b>Approvals</b>
          </div>
          <p className={`${p('muted')} lob-none`}>Before an agent sends, pays or deletes anything, it asks you here. Nothing is waiting</p>
        </div>
      </div>
      <div className={p('h-side')}>
        <div className={p('panel pad')}>
          <div className={p('sh')}>
            <b>Today’s Receipts</b>
          </div>
          <p className={`${p('muted')} lob-none`}>Each thing an agent does leaves a receipt here</p>
        </div>
        <div className={p('panel pad')}>
          <div className={p('sh')}>
            <b>{state.inCloud ? 'Cloud Computer' : 'This Computer'}</b>
          </div>
          <div className={p('crow')}>
            <span className={p('grow')}>Model</span>
            <span className={p('muted sm')}>{out ? 'Not chosen yet' : thinks()}</span>
          </div>
          <div className={p('crow')}>
            <span className={p('grow')}>Log in to a model plan</span>
            <Link onClick={() => actions.setView({ kind: 'settings', tab: 'runtime' })}>Settings</Link>
          </div>
          <div className={p('crow')}>
            <span className={p('grow')}>Approve from your phone</span>
            <Link onClick={() => actions.setView({ kind: 'settings', tab: 'phone' })}>Add It</Link>
          </div>
        </div>
      </div>
    </>
  );
}
