import { astacProgram, botRuntime, type Bot, type PresenceState } from '@harness/core';
import { useEffect, useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor, waitingCount, type AppState } from '../state/store.js';
import { BotSigil } from '../components/Sigil.js';
import { lobForPresence } from '../lib/liveRuns.js';
import { Plus } from '../components/Icon.js';
import { EmptyState } from '../components/EmptyState.js';
import { TopBarActions } from '../components/TopBar.js';
import './rooms.css';

/**
 * Agents: the rail's Agents opens this page (it used to open only the side
 * panel, and the main area stayed on whatever was there before). A card per
 * agent, as on the phone: its Lob face in its live state, its name, its job,
 * and the one thing worth knowing now -- waiting on you, working on what, or
 * ready. A press opens its conversation; Details opens its profile.
 */

const WORD: Record<PresenceState, string> = {
  needs_you: 'Waiting on you',
  working: 'Working',
  stuck: 'Can’t work',
  idle: 'Ready',
};

/** What each working agent is on, by its newest live conversation's title. */
function useWorkingOn(): Map<string, string> {
  const actions = useActions();
  const state = useAppState();
  const [on, setOn] = useState<Map<string, string>>(new Map());
  const working = Object.values(state.presence).filter((p) => p.state === 'working').length;
  useEffect(() => {
    let live = true;
    void actions.homeOverview().then((d) => {
      if (!live || !d) return;
      const next = new Map<string, string>();
      for (const r of d.working) if (!next.has(r.run.botId) && r.threadTitle.trim()) next.set(r.run.botId, r.threadTitle.trim());
      setOn(next);
    });
    return () => {
      live = false;
    };
  }, [actions, working, state.activeWorkspaceId]);
  return on;
}

/** The line under an agent's name: the most useful thing true about it right now. Exported for its test. */
export function agentCardLine(state: AppState, bot: Bot, workingOn?: string): { text: string; tone: PresenceState } {
  const p = presenceFor(state, bot.id);
  const waiting = waitingCount(state, bot.id);
  if (p.budgetPaused) return { text: 'Paused · over its budget', tone: 'needs_you' };
  if (p.pendingApprovals > 0)
    return { text: p.pendingApprovals === 1 ? 'Waiting on you · 1 decision' : `Waiting on you · ${p.pendingApprovals} decisions`, tone: 'needs_you' };
  if (waiting > 0 || p.state === 'needs_you') return { text: WORD.needs_you, tone: 'needs_you' };
  if (p.state === 'working') return { text: workingOn ? `Working on ${workingOn}` : WORD.working, tone: 'working' };
  if (p.state === 'stuck') return { text: WORD.stuck, tone: 'stuck' };
  return { text: WORD.idle, tone: 'idle' };
}

export function AgentsPage(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const workingOn = useWorkingOn();
  const live = state.bots.filter((b) => !b.archived);
  const ours = live.filter((b) => !botRuntime(b) || astacProgram(botRuntime(b)));
  const outside = live.filter((b) => botRuntime(b) && !astacProgram(botRuntime(b)));

  const card = (bot: Bot): JSX.Element => {
    const p = presenceFor(state, bot.id);
    const lob = lobForPresence(p.budgetPaused ? { ...p, pendingApprovals: Math.max(p.pendingApprovals, waitingCount(state, bot.id)) } : p);
    const line = agentCardLine(state, bot, workingOn.get(bot.id));
    return (
      <li key={bot.id} className="crew-card">
        <button type="button" className="crew-card__open" onClick={() => void actions.openBot(bot.id)}>
          <BotSigil id={bot.id} name={bot.name} size={56} state={lob} />
          <span className="crew-card__name">{bot.name}</span>
          {bot.role.trim() ? <span className="crew-card__job">{bot.role}</span> : null}
          <span className={`crew-card__state is-${line.tone}`}>{line.text}</span>
        </button>
        <button
          type="button"
          className="crew-card__more btn btn--quiet btn--sm"
          onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id })}
          aria-label={`${bot.name}: details`}
        >
          Details
        </button>
      </li>
    );
  };

  return (
    <div className="page">
      {live.length > 0 ? (
        <TopBarActions>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => actions.setView({ kind: 'first_bot' })}>
            <Plus />
            New Agent
          </button>
        </TopBarActions>
      ) : null}
      <header className="page__head">
        <h1 className="page__title">Agents</h1>
        <p className="page__sub">Who works for you, and what each one is doing now.</p>
      </header>
      <div className="page__body">
        {live.length === 0 ? (
          <EmptyState
            lob="default"
            title="No agents yet."
            note="An agent does one job for you, and asks before it changes anything."
            action={
              <button type="button" className="btn btn--primary" onClick={() => actions.setView({ kind: 'first_bot' })}>
                Make your first agent
              </button>
            }
          />
        ) : (
          <>
            <ul className="crew-grid" aria-label="Your agents">
              {ours.map(card)}
            </ul>
            {outside.length > 0 ? (
              <section className="crew-more" aria-labelledby="agents-outside">
                <h2 className="crew-more__title" id="agents-outside">
                  On other runtimes, with your own accounts
                </h2>
                <ul className="crew-grid">{outside.map(card)}</ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
