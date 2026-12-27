import { useMemo } from 'react';
import type { Bot } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { activeBotId, botById, channelById, realChannels, totalPending } from '../../state/store.js';
import { displayChannelName } from '../../lib/channel.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { BotSigil } from '../../components/Sigil.js';
import { doing, jobsNow, useOverview } from '../agentsNow.js';
import { CONTENT_ID } from '../../lib/keyboardNav.js';
import { p } from '../p.js';
import { Body, Cap, Head, Nav, Side } from '../parts.js';
import { Approvals } from '../lob/Approvals.js';
import { Chat } from '../lob/Chat.js';
import { PlanSheet } from '../lob/Plan.js';
import { NewCompany, NewTeam, TeamPage } from '../lob/Team.js';
import { VoiceView } from '../lob/Voice.js';
import { useHere, worksHere } from '../spaces.js';
import { HomePage, homeLine } from './HomePage.js';
import { ReceiptsPage } from './ReceiptsPage.js';

/** Lobstack: talk to agents, answer them, and see what they did. */
export function LobstackApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const overview = useOverview();
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const view = state.view;
  const bots = state.bots.filter((b) => !b.archived);
  const space = useHere();
  const mine = bots.filter((b) => worksHere(space, b.id));
  const others = bots.filter((b) => !worksHere(space, b.id));
  const few = space.botIds !== null && mine.length > 0;
  const teams = realChannels(state);
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const channel = view.kind === 'channel' ? channelById(state, view.channelId) : view.kind === 'thread' ? channelById(state, state.thread?.channelId) : undefined;
  const team = channel?.kind === 'channel' ? channel : undefined;
  const talking = view.kind === 'thread' && !team ? botById(state, activeBotId(state) ?? undefined) : undefined;

  const row = (b: Bot): JSX.Element => {
    const now = doing(state, b, jobs.get(b.id));
    return (
      <Nav key={b.id} className="agent" on={talking?.id === b.id} title={`${b.name}: ${now.words}`} icon={<BotSigil id={b.id} name={b.name} size={28} state={now.dot} />} onClick={() => void actions.openBot(b.id)}>
        <span className={p('two')}>
          <span className={p('clip')}>{b.name}</span>
          <small>{now.words}</small>
        </span>
      </Nav>
    );
  };
  const side = (
    <Side label="Lobstack">
      <Nav i="home" on={view.kind === 'home'} onClick={() => actions.setView({ kind: 'home' })}>
        Home
      </Nav>
      <Nav
        i="check"
        on={view.kind === 'approvals'}
        end={
          pending > 0 ? (
            <b className={p('num')} style={{ color: 'var(--amber)', marginLeft: 'auto' }}>
              {pending}
            </b>
          ) : null
        }
        onClick={() => actions.setView({ kind: 'approvals' })}
      >
        Approvals
      </Nav>
      <Nav i="receipt" on={view.kind === 'receipts' || view.kind === 'run'} onClick={() => actions.setView({ kind: 'receipts' })}>
        Receipts
      </Nav>
      {/* A workspace that picked its agents shows them first, under its own name. */}
      <Cap>{few ? <span className={p('clip')}>{space.name}</span> : 'Agents'}</Cap>
      {(few ? mine : bots).map(row)}
      {few && others.length > 0 ? (
        <>
          <Cap>Other Agents</Cap>
          {others.map(row)}
        </>
      ) : null}
      <Nav i="plus" on={view.kind === 'first_bot'} onClick={() => actions.setView({ kind: 'first_bot' })}>
        New Agent
      </Nav>
      {teams.length > 0 ? (
        <>
          <Cap>Teams</Cap>
          {teams.map((c) => (
            <Nav key={c.id} i="users" on={team?.id === c.id} onClick={() => actions.openChannelHome(c.id)}>
              {displayChannelName(c.name)}
            </Nav>
          ))}
        </>
      ) : null}
    </Side>
  );

  const inside = ((): JSX.Element => {
    if (view.kind === 'thread') return <Chat job={talking ? jobs.get(talking.id) : undefined} {...(team ? { onManageTeam: () => actions.openChannelHome(team.id) } : {})} />;
    if (view.kind === 'receipts' || view.kind === 'run') return <ReceiptsPage front={front} {...(view.kind === 'run' ? { runId: view.runId } : view.botId ? { botId: view.botId } : {})} />;
    if (view.kind === 'approvals') return <Approvals front={front} focus={view.focus} />;
    if (view.kind === 'channel' && team) return <TeamPage key={team.id} channel={team} front={front} />;
    if (view.kind === 'new_channel') return <NewTeam front={front} />;
    if (view.kind === 'new_workspace') return <NewCompany front={front} />;
    return (
      <>
        <Head title="Home">
          <span className={p('muted')} style={{ marginLeft: 'auto' }}>
            {homeLine(state.workspace?.name ?? '', bots.length, overview?.spendTodayUsd ?? null)}
          </span>
        </Head>
        <Body front={front} className="scroll home">
          <HomePage overview={overview} />
        </Body>
      </>
    );
  })();

  return (
    <div className={p('lobin')}>
      {/* First, so the page's own margins, which every sibling after the side gets, are not put on it. */}
      <VoiceView />
      {side}
      <div className={p('lobmain')} {...(front && view.kind === 'thread' ? { id: CONTENT_ID, tabIndex: -1 } : {})}>
        {inside}
      </div>
      <PlanSheet onHome={() => actions.setView({ kind: 'home' })} />
    </div>
  );
}

