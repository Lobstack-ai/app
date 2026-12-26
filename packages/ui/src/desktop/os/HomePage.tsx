import { useMemo, useState } from 'react';
import { pickByRules, type Bot, type RunSummary } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, dmChannelFor } from '../../state/store.js';
import { ArrowUp, ChevronRight } from '../../components/Icon.js';
import { BotSigil } from '../../components/Sigil.js';
import { needsFullCard, toastApproved } from '../../components/ApprovalCard.js';
import { InboxCard } from '../../views/ApprovalInbox.js';
import { formatRelative } from '../../lib/format.js';
import { BlockedBot, CheckNoteRow, GettingStarted, readHidden, useNeedsYou, writeHidden } from '../../views/Home.js';
import '../../views/home.css';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { useOverview } from '../agentsNow.js';

/**
 * Lobstack › Home: what happened, what needs you, and one box to ask in.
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
export function finishedBy(recent: readonly RunSummary[], max = 3): Array<{ botId: string; job: string; more: number }> {
  const by = new Map<string, { botId: string; job: string; more: number }>();
  for (const r of recent) {
    if (r.run.status !== 'done') continue;
    const had = by.get(r.run.botId);
    if (had) had.more += 1;
    else by.set(r.run.botId, { botId: r.run.botId, job: r.threadTitle.trim() || r.run.prompt.trim() || 'a job', more: 0 });
  }
  return [...by.values()].slice(0, max);
}

/** The agent for a job, by what each says it does; the first one when none stands out. */
export function agentFor(text: string, bots: readonly Bot[]): Bot | undefined {
  const picked = pickByRules(text, bots.map((b) => ({ id: b.id, name: b.name, role: b.role, systemPrompt: b.systemPrompt, apps: [] })));
  return bots.find((b) => b.id === picked?.botId) ?? bots[0];
}

export function HomePage(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const data = useOverview();
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  const waiting = useMemo(() => [...state.pendingApprovals].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [state.pendingApprovals]);
  const finished = finishedBy(data?.recent ?? []);
  const newest = data?.recent[0]?.run.id ?? '';
  const [seen, setSeen] = useState(read);
  const [busy, setBusy] = useState<string | null>(null);
  const first = waiting[0];
  const needs = useNeedsYou();
  const total = waiting.length + useDelegatedWaiting().length;
  const [guideHidden, setGuideHidden] = useState(readHidden);
  /* A card that takes more than a yes or no is answered on its own page. */
  const quick = waiting.filter((a) => !needsFullCard(a)).slice(0, 2);

  const decide = async (id: string, yes: boolean): Promise<void> => {
    const approval = waiting.find((a) => a.id === id);
    if (busy || !approval) return;
    setBusy(id);
    const ok = await actions.decide(id, yes ? 'approve_once' : 'deny');
    setBusy(null);
    if (ok && yes) toastApproved(actions, approval);
  };

  return (
    <div className="os-home">
      {newest && newest !== seen && finished.length > 0 ? (
        <section className="os-away" aria-label="While you were away">
          <h2>While You Were Away</h2>
          <p>
            {finished.map((f) => (
              <span key={f.botId}>
                <b>{botById(state, f.botId)?.name ?? 'An agent'}</b> finished “{f.job}”{f.more > 0 ? ` and ${f.more} more` : ''}.{' '}
              </span>
            ))}
          </p>
          {first ? (
            <p>
              {total === 1 ? 'One thing needs you' : `${total} things need you`}. The newest is from {botById(state, first.botId)?.name ?? 'an agent'}: {first.intention}
            </p>
          ) : null}
          <div className="os-away__acts">
            {first ? (
              <button type="button" className="btn btn--primary btn--sm" onClick={() => actions.setView({ kind: 'approvals', focus: first.id })}>
                Start There
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn--quiet btn--sm"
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
            </button>
          </div>
        </section>
      ) : null}

      <Ask bots={bots} />

      {data && !guideHidden ? (
        <GettingStarted
          first={data.firstRun}
          onHide={() => {
            writeHidden(true);
            setGuideHidden(true);
          }}
        />
      ) : null}

      {needs.blocked.length + needs.checks.length > 0 ? (
        <section className="os-block" aria-label="To fix">
          <header>
            <h2>To Fix</h2>
          </header>
          <ul className="hlist">
            {needs.blocked.map(({ bot, item }) => (
              <BlockedBot key={bot.id} bot={bot} item={item} />
            ))}
            {needs.checks.map((n) => (
              <CheckNoteRow key={n.id} note={n} bot={botById(state, n.botId)} />
            ))}
          </ul>
        </section>
      ) : null}

      {waiting.length > 0 ? (
        <section className="os-block" aria-label="Approvals">
          <header>
            <h2>Approvals</h2>
            <button type="button" className="os-link" onClick={() => actions.setView({ kind: 'approvals' })}>
              See All {total}
              <ChevronRight size={12} />
            </button>
          </header>
          {quick.map((a) => (
            <InboxCard key={a.id} approval={a} selected={false} busy={busy === a.id} onApprove={() => void decide(a.id, true)} onNotNow={() => void decide(a.id, false)} />
          ))}
        </section>
      ) : null}

      {data && data.working.length > 0 ? (
        <section className="os-block" aria-label="Working now">
          <header>
            <h2>Working Now</h2>
            <button type="button" className="os-link" onClick={() => actions.setView({ kind: 'work' })}>
              Open Work
              <ChevronRight size={12} />
            </button>
          </header>
          <ul className="os-list">
            {data.working.slice(0, 5).map((r) => (
              <li key={r.run.id}>
                <button type="button" onClick={() => void actions.openThread(r.run.threadId)}>
                  <BotSigil id={r.run.botId} name={botById(state, r.run.botId)?.name} size={28} />
                  <span className="os-two">
                    <span>{r.threadTitle.trim() || r.run.prompt || 'A conversation'}</span>
                    <small>
                      {botById(state, r.run.botId)?.name ?? 'An agent'} · started {formatRelative(r.run.startedAt)}
                    </small>
                  </span>
                  <ChevronRight size={14} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** One box. The agent whose job it is takes it, and you can hand it to another. */
function Ask({ bots }: { bots: readonly Bot[] }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const words = text.trim();
  const agent = bots.find((b) => b.id === chosen) ?? (words ? agentFor(words, bots) : undefined);

  const send = async (): Promise<void> => {
    if (!agent || !words || sending) return;
    const channel = dmChannelFor(state, agent.id);
    if (!channel) return;
    setSending(true);
    await actions.startThread(channel.id, agent.id);
    // Only into the conversation just made: if it did not open, the words stay in the box.
    if (actions.store.getSnapshot().thread?.botId === agent.id) await actions.send(words);
    setSending(false);
  };

  return (
    <section className="os-ask" aria-label="Ask for something">
      <h1>What Do You Need Done?</h1>
      {bots.length === 0 ? (
        <button type="button" className="btn btn--primary" onClick={() => actions.setView({ kind: 'first_bot' })}>
          Make Your First Agent
        </button>
      ) : (
        <>
          <form
            className="os-ask__box"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input value={text} placeholder="Describe a job. The right agent takes it" aria-label="Describe a job" onChange={(e) => setText(e.target.value)} />
            <button type="submit" aria-label={agent ? `Send to ${agent.name}` : 'Send'} disabled={!words || sending}>
              <ArrowUp size={15} />
            </button>
          </form>
          {agent ? (
            <div className="os-ask__who" role="group" aria-label="Who takes it">
              {bots.slice(0, 8).map((b) => (
                <button key={b.id} type="button" className={b.id === agent.id ? 'is-on' : ''} aria-pressed={b.id === agent.id} onClick={() => setChosen(b.id)}>
                  <BotSigil id={b.id} name={b.name} size={20} />
                  {b.name}
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
