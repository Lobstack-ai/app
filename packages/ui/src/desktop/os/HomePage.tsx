import { useMemo, useState } from 'react';
import type { HomeOverview, RunSummary } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { needsFullCard, toastApproved } from '../../components/ApprovalCard.js';
import { InboxCard } from '../../views/ApprovalInbox.js';
import { formatCents } from '../../lib/format.js';
import { BlockedBot, CheckNoteRow, GettingStarted, readHidden, useNeedsYou, writeHidden } from '../../views/Home.js';
import '../../views/home.css';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { calendarAt, useNext } from '../agenda.js';
import { doing, jobsNow } from '../agentsNow.js';
import { agentFor, handTo } from '../ask.js';
import { G, p } from '../p.js';
import { briefPrefs } from '../prefs.js';
import { Btn, Link, Older } from '../parts.js';

/**
 * Lobstack › Home: what happened, one box to ask in, what needs you, and
 * every agent.
 */

const SEEN = 'harness.home.seen';
const read = (): string => {
  try {
    return globalThis.localStorage?.getItem(SEEN) ?? '';
  } catch {
    return '';
  }
};

/** What each agent finished, newest first, one job each. */
export function finishedBy(recent: readonly RunSummary[], max = 3): Array<{ botId: string; job: string; more: number; threadId: string }> {
  const by = new Map<string, { botId: string; job: string; more: number; threadId: string }>();
  for (const r of recent) {
    if (r.run.status !== 'done') continue;
    const had = by.get(r.run.botId);
    if (had) had.more += 1;
    else by.set(r.run.botId, { botId: r.run.botId, job: r.threadTitle.trim() || r.run.prompt.trim() || 'a job', more: 0, threadId: r.run.threadId });
  }
  return [...by.values()].slice(0, max);
}

/** "Northwind · 6 agents · $0.42 on models today" */
export function homeLine(name: string, agents: number, spent: number | null): string {
  return [name.trim(), agents === 1 ? '1 agent' : `${agents} agents`, spent === null ? '' : `${formatCents(spent)} on models today`].filter(Boolean).join(' · ');
}

const STATE_WORD = { working: 'Working', waiting: 'Needs your approval', stuck: 'Stopped', idle: 'Ready' } as const;
const DOT = { working: 'var(--dot-working)', waiting: 'var(--amber)', stuck: 'var(--amber)', idle: 'var(--dot-idle)' } as const;

export function HomePage({ overview }: { overview: HomeOverview | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const waiting = useMemo(() => [...state.pendingApprovals].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [state.pendingApprovals]);
  const recent = overview?.recent ?? [];
  const finished = finishedBy(recent);
  const newest = recent[0]?.run.id ?? '';
  const [seen, setSeen] = useState(read);
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [guideHidden, setGuideHidden] = useState(readHidden);
  const needs = useNeedsYou();
  const brief = briefPrefs.use();
  const first = waiting[0];
  const total = waiting.length + useDelegatedWaiting().length;
  const [soon] = useNext(1);
  const next = soon ? (
    <p className={p('muted')}>
      Next for you:{' '}
      <button type="button" className={p('bf-a')} onClick={() => calendarAt.open(soon.event)}>
        {soon.event.title || 'No title'}
      </button>
      . {soon.words}
    </p>
  ) : null;
  const words = text.trim();
  const agent = words ? agentFor(words, bots) : undefined;
  /* A card that takes more than a yes or no is answered on its own page. */
  const quick = waiting.filter((a) => !needsFullCard(a)).slice(0, 5);
  const nameOf = (id: string): string => botById(state, id)?.name ?? 'An agent';
  const since = recent.at(-1)?.run.endedAt ?? null;
  /* Three things you have asked for before: one press puts the words in the box. */
  const again = useMemo(() => [...new Set(recent.map((r) => r.run.prompt.trim()).filter((t) => t.length > 8 && t.length < 72))].slice(0, 3), [recent]);

  const decide = async (id: string, yes: boolean): Promise<void> => {
    const approval = waiting.find((a) => a.id === id);
    if (busy || !approval) return;
    setBusy(id);
    const ok = await actions.decide(id, yes ? 'approve_once' : 'deny');
    setBusy(null);
    if (ok && yes) toastApproved(actions, approval);
  };
  const send = async (): Promise<void> => {
    if (!agent || !words || sending) return;
    setSending(true);
    if (await handTo(actions, agent.id, words)) setText('');
    setSending(false);
  };

  return (
    <div className={p('h-main')}>
      <div className={p('bf-top')}>
        {brief.on && newest && newest !== seen && finished.length > 0 ? (
          <section className={p('bf')}>
            <div className={p('bf-h')}>
              <b>While You Were Away</b>
              {since ? <small className={p('muted')}>Since {new Date(since).toLocaleString(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' })}</small> : null}
            </div>
            <p>
              {finished.map((f) => (
                <span key={f.botId}>
                  <b>{nameOf(f.botId)}</b> finished{' '}
                  <button type="button" className={p('bf-a')} onClick={() => void actions.openThread(f.threadId)}>
                    {f.job}
                  </button>
                  {f.more > 0 ? ` and ${f.more} more` : ''}.{' '}
                </span>
              ))}
            </p>
            {first ? (
              <p>
                {total === 1 ? 'One thing needs you' : `${total} things need you`}. Start with{' '}
                <button type="button" className={p('bf-a')} onClick={() => actions.setView({ kind: 'approvals', focus: first.id })}>
                  {nameOf(first.botId)}: {first.intention}
                </button>
              </p>
            ) : (
              <p>Nothing needs you</p>
            )}
            {next}
            <div className={p('bf-f')}>
              {first ? (
                <Btn kind="white" onClick={() => actions.setView({ kind: 'approvals', focus: first.id })}>
                  Start There
                </Btn>
              ) : null}
              <span className={p('grow')} />
              <Btn
                kind="ghost"
                onClick={() => {
                  setSeen(newest);
                  try {
                    globalThis.localStorage?.setItem(SEEN, newest);
                  } catch {
                    // It comes back next time, which is fine.
                  }
                }}
              >
                Got It
              </Btn>
            </div>
          </section>
        ) : null}
        {newest && newest !== seen && finished.length > 0 ? null : next}
        <div className={p('h1')}>What Do You Need Done?</div>
        {bots.length === 0 ? (
          <Btn kind="white" style={{ margin: '14px 0 22px' }} onClick={() => actions.setView({ kind: 'first_bot' })}>
            Make Your First Agent
          </Btn>
        ) : (
          <>
            <form
              className={p('ask big')}
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <input id="job" value={text} placeholder="Describe a job. The right agent takes it" aria-label="Describe a job" autoComplete="off" onChange={(e) => setText(e.target.value)} />
              {agent ? <small className={p('muted')}>{agent.name} takes it</small> : null}
              <button type="submit" className={p('send')} aria-label={agent ? `Send to ${agent.name}` : 'Send'} disabled={!words || sending}>
                <G d="M12 18V6M7 11l5-5 5 5" s={16} w={2} />
              </button>
            </form>
            {again.length > 0 ? (
              <div className={p('row g8 wrap')} style={{ marginTop: 10 }}>
                {again.map((t) => (
                  <button key={t} type="button" className={p('pill sug')} onClick={() => setText(t)}>
                    {t}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>

      {overview && !guideHidden ? (
        <Older>
          <GettingStarted
            first={overview.firstRun}
            onHide={() => {
              writeHidden(true);
              setGuideHidden(true);
            }}
          />
        </Older>
      ) : null}

      {needs.blocked.length + needs.checks.length > 0 ? (
        <div>
          <div className={p('sh')}>
            <b>To Fix</b>
          </div>
          <Older>
            <ul className="hlist">
              {needs.blocked.map(({ bot, item }) => (
                <BlockedBot key={bot.id} bot={bot} item={item} />
              ))}
              {needs.checks.map((n) => (
                <CheckNoteRow key={n.id} note={n} bot={botById(state, n.botId)} />
              ))}
            </ul>
          </Older>
        </div>
      ) : null}

      {total > 0 ? (
        <div>
          <div className={p('sh')}>
            <b>Approvals</b>
            <span className={p('num')} style={{ color: 'var(--amber)' }}>
              {total}
            </span>
          </div>
          <Older className="os-aprs">
            {quick.map((a) => (
              <InboxCard key={a.id} approval={a} selected={false} busy={busy === a.id} onApprove={() => void decide(a.id, true)} onNotNow={() => void decide(a.id, false)} />
            ))}
          </Older>
          {total > quick.length ? (
            <Btn style={{ marginTop: 12 }} onClick={() => actions.setView({ kind: 'approvals' })}>
              See All {total}
            </Btn>
          ) : null}
        </div>
      ) : null}

      {bots.length > 0 ? (
        <div className={p('panel')}>
          <div className={p('sh pad')}>
            <b>Agents</b>
            <Link onClick={() => actions.setView({ kind: 'agents' })}>See All</Link>
          </div>
          {bots.slice(0, 6).map((b) => {
            const now = doing(state, b, jobs.get(b.id));
            return (
              <button key={b.id} type="button" className={p('arow')} onClick={() => void actions.openBot(b.id)}>
                <BotSigil id={b.id} name={b.name} size={32} />
                <span className={p('two grow')}>
                  <b>{b.name}</b>
                  <span className={p('muted clip')}>{now.dot === 'working' ? now.words : b.role.trim() || now.words}</span>
                </span>
                <span className={p('state')} style={{ color: now.dot === 'waiting' || now.dot === 'stuck' ? 'var(--amber)' : 'var(--t3)' }}>
                  <i style={{ background: DOT[now.dot] }} />
                  {STATE_WORD[now.dot]}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
