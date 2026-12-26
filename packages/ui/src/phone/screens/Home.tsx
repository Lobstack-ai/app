import { useState } from 'react';
import { paymentOnCard, type Approval, type DevicesList, type HomeOverview } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { AgentOnRuntime } from '../../components/WhoDoesTheWork.js';
import { monthSoFar } from '../../components/SpendLimit.js';
import { LobstackMark } from '../../components/LobstackMark.js';
import { ChevronDown } from '../../components/Icon.js';
import { groupWorking, homeHeadline } from '../../lib/homeNumbers.js';
import { useCantWork, useDevices, useOverview } from '../hooks.js';
import { Group, Row, SectionHeading } from '../parts.js';
import { href, type Route } from '../router.js';
import { asksTo, isPayment, limitWords, paymentFacts, shortAgo, syncLine, waitingOrder } from '../words.js';

/** How many cards Needs you shows before "See all". */
export const NEEDS_SHOWN = 3;
/** How many tasks Working now shows. */
export const WORKING_SHOWN = 6;

export function HomeScreen(): JSX.Element {
  const data = useOverview();
  const devices = useDevices();
  const cantWork = useCantWork();
  return <HomeView data={data} devices={devices} cantWork={cantWork} />;
}

/**
 * Home: does anything need me, and what is running. The same questions, in
 * the same order, as the desktop's Home -- and the same numbers, from the
 * same `homeHeadline`, so the phone and the computer never disagree.
 */
export function HomeView({ data, devices, cantWork }: { data: HomeOverview | null; devices: DevicesList | null; cantWork: number }): JSX.Element {
  const state = useAppState();
  const waiting = waitingOrder(state.pendingApprovals);
  const shown = waiting.slice(0, NEEDS_SHOWN);
  const sync = syncLine(state.status === 'open', devices?.devices ?? []);
  const headline = homeHeadline({
    runs: data?.working.map((w) => w.run) ?? [],
    waiting: waiting.length,
    cantWork,
    spendTodayUsd: data?.spendTodayUsd ?? null,
  });
  const working = data ? groupWorking(data.working, WORKING_SHOWN) : null;

  return (
    <>
      <header className="ph-home__top">
        <WorkspacePicker />
        <a className="ph-sync" href={href({ name: 'devices' })}>
          <span className={`ph-dot${sync.on ? ' is-on' : ''}`} aria-hidden="true" />
          {sync.text}
        </a>
      </header>

      <section className="ph-home__hero">
        <LobstackMark size={64} className="ph-home__mark" />
        <div className="ph-home__hello">
          <h1 className="ph-home__name">{state.workspace?.name ?? 'Home'}</h1>
          <p className="ph-home__headline">{data ? headline : 'Loading…'}</p>
        </div>
      </section>

      <section className="ph-stack" aria-labelledby="needs-you">
        <SectionHeading count={waiting.length}>
          <span id="needs-you">Needs you</span>
        </SectionHeading>
        {waiting.length === 0 ? (
          <p className="ph-empty">Nothing is waiting on you.</p>
        ) : (
          <>
            {shown.map((a) => (
              <NeedsCard key={a.id} approval={a} />
            ))}
            {waiting.length > shown.length ? (
              <a className="ph-more" href={href({ name: 'approvals' })}>
                See all {waiting.length} waiting
              </a>
            ) : null}
          </>
        )}
      </section>

      <section className="ph-stack" aria-labelledby="working-now">
        <h2 className="ph-section ph-section--quiet" id="working-now">
          Working now
        </h2>
        {!working ? (
          <p className="ph-empty">Loading…</p>
        ) : working.total === 0 ? (
          <p className="ph-empty">No agent is working right now.</p>
        ) : (
          <Group label="Working now">
            {working.groups.map((g) => {
              const bot = botById(state, g.botId);
              const first = g.runs[0]!;
              const more = g.total - 1;
              return (
                <Row
                  key={g.botId}
                  lead={<BotSigil id={g.botId} name={bot?.name} size={36} state="working" />}
                  title={bot?.name ?? 'An agent'}
                  sub={more > 0 ? `${first.threadTitle} · and ${more} more` : first.threadTitle}
                  trail={shortAgo(first.run.startedAt)}
                  to={{ name: 'thread', id: first.run.threadId }}
                />
              );
            })}
          </Group>
        )}
      </section>
    </>
  );
}

/** One thing waiting on you. A payment opens its own screen; anything else opens the conversation it is part of. */
function NeedsCard({ approval }: { approval: Approval }): JSX.Element {
  const state = useAppState();
  const bot = botById(state, approval.botId);
  const money = paymentFacts(approval);
  const pays = paymentOnCard(approval);
  const limit = bot && pays ? limitWords(bot.name, bot.budgetUsd, monthSoFar(state, bot.id), pays.amountUsd) : null;
  const to: Route = isPayment(approval) ? { name: 'approval', id: approval.id } : { name: 'thread', id: approval.threadId };
  return (
    <a className="ph-card ph-card--link ph-needs" href={href(to)}>
      <span className="ph-needs__who">
        <AgentOnRuntime bot={bot} botId={approval.botId} size={32} />
        <span className="ph-needs__name">{bot?.name ?? 'An agent'}</span>
        <span className="ph-needs__ask">
          {asksTo(approval)} · {shortAgo(approval.createdAt)}
        </span>
      </span>
      <span className="ph-needs__what">{approval.intention}</span>
      {money ? (
        money.pageDiffers ? (
          <span className="ph-warn-line">Money always asks · the page shows {money.pageDiffers}</span>
        ) : (
          <span className="ph-quiet-line">{['Money always asks', limit].filter(Boolean).join(' · ')}</span>
        )
      ) : (
        <span className="btn ph-needs__review">Review</span>
      )}
    </a>
  );
}

/** The workspace's name, which opens the list of the account's workspaces. */
function WorkspacePicker(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [open, setOpen] = useState(false);
  return (
    <div className="ph-ws">
      <button type="button" className="ph-ws__btn" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)}>
        {state.workspace?.name ?? 'Workspace'}
        <ChevronDown size={14} />
      </button>
      {open ? (
        <ul className="ph-ws__menu" aria-label="Workspaces">
          {state.workspaces.map((w) => (
            <li key={w.id}>
              <button
                type="button"
                className="ph-ws__item"
                aria-current={w.id === state.activeWorkspaceId ? 'true' : undefined}
                onClick={() => {
                  setOpen(false);
                  void actions.switchWorkspace(w.id);
                }}
              >
                {w.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
