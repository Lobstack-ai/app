import { useMemo, type ReactNode } from 'react';

import { useActions, useAppState } from '../../state/app.js';
import { activeBotId, botById, channelById, realChannels, totalPending } from '../../state/store.js';
import { displayChannelName } from '../../lib/channel.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { BotSigil } from '../../components/Sigil.js';
import { CanvasHost } from '../../components/Canvas.js';
import { SharedBanner } from '../../components/SharedBanner.js';
import { TopBarSlot } from '../../components/TopBar.js';
import { needsSignIn } from '../../views/NotSignedIn.js';
import { doing, jobsNow, useOverview } from '../agentsNow.js';
import { G, p } from '../p.js';
import { Body, Cap, Grow, Head, Nav, Older, Side } from '../parts.js';
import { HomePage, homeLine } from './HomePage.js';
import { ReceiptsPage } from './ReceiptsPage.js';

const SHIELD = 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z';

/** Lobstack: talk to agents, answer them, and see what they did. */
export function LobstackApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const overview = useOverview();
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const view = state.view;
  const bots = state.bots.filter((b) => !b.archived);
  const teams = realChannels(state);
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const channel = view.kind === 'channel' ? channelById(state, view.channelId) : view.kind === 'thread' ? channelById(state, state.thread?.channelId) : undefined;
  const team = channel?.kind === 'channel' ? channel : undefined;
  const talking = view.kind === 'thread' && !team ? botById(state, activeBotId(state) ?? undefined) : undefined;
  const signIn = needsSignIn(state.auth);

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
      <Cap>Agents</Cap>
      {bots.map((b) => {
        const now = doing(state, b, jobs.get(b.id));
        return (
          <Nav key={b.id} className="agent" on={talking?.id === b.id} title={`${b.name}: ${now.words}`} icon={<BotSigil id={b.id} name={b.name} size={28} state={now.dot} />} onClick={() => void actions.openBot(b.id)}>
            <span className={p('two')}>
              <span className={p('clip')}>{b.name}</span>
              <small>{now.words}</small>
            </span>
          </Nav>
        );
      })}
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

  const now = talking ? doing(state, talking, jobs.get(talking.id)) : null;
  const inside = ((): JSX.Element => {
    if (talking && now) {
      return (
        <>
          <header className={p('mh ch-h')}>
            <BotSigil id={talking.id} name={talking.name} size={30} state={now.dot} />
            <span className={p('two')} style={{ minWidth: 0 }}>
              <b>{talking.name}</b>
              <small className={p('muted clip')}>{now.words}</small>
            </span>
            <Grow />
            <TopBarSlot className="os-slot os-old" />
            <button type="button" className={p('btn ghost sm')} onClick={() => actions.setView({ kind: 'agent', botId: talking.id })}>
              <G d={SHIELD} s={14} />
              <span>Manage</span>
            </button>
          </header>
          <Body front={front} className="scroll">
            <Older className="os-chat centre__view">{page}</Older>
          </Body>
        </>
      );
    }
    if (view.kind === 'receipts') return <ReceiptsPage front={front} />;
    const title =
      view.kind === 'home' ? 'Home' : view.kind === 'approvals' ? 'Approvals' : view.kind === 'run' ? 'Receipt' : view.kind === 'first_bot' ? 'New Agent' : view.kind === 'new_channel' ? 'New Team' : view.kind === 'new_workspace' ? 'Add Another Company' : team ? displayChannelName(team.name) : 'Lobstack';
    return (
      <>
        <Head title={title}>
          {view.kind === 'home' && !signIn ? (
            <span className={p('muted')} style={{ marginLeft: 'auto' }}>
              {homeLine(state.workspace?.name ?? '', bots.length, overview?.spendTodayUsd ?? null)}
            </span>
          ) : (
            <Grow />
          )}
          <TopBarSlot className="os-slot os-old" />
        </Head>
        {view.kind === 'home' && !signIn ? (
          <Body front={front} className="scroll home">
            <SharedBanner />
            <HomePage overview={overview} />
          </Body>
        ) : (
          <Body front={front} className="scroll">
            <SharedBanner />
            <Older className={`centre__view os-${view.kind}`}>{page}</Older>
          </Body>
        )}
      </>
    );
  })();

  return (
    <div className={p('lobin')}>
      {side}
      <div className={p('lobmain')}>{inside}</div>
      <CanvasHost />
    </div>
  );
}

