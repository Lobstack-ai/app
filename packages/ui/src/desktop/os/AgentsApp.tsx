import { useMemo, type ReactNode } from 'react';
import type { Bot } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById, presenceFor, waitingCount } from '../../state/store.js';
import { Bolt, ChevronRight, People, Plus, Speech } from '../../components/Icon.js';
import { BotSigil } from '../../components/Sigil.js';
import { ConnectorTile } from '../../components/ConnectorIcon.js';
import { WorkChip } from '../../components/WhoDoesTheWork.js';
import { BotEditor } from '../../components/Drawer.js';
import { TopBarSlot } from '../../components/TopBar.js';
import { lobForPresence } from '../../lib/liveRuns.js';
import { formatCents, roleLine } from '../../lib/format.js';
import { agentCardLine } from '../../views/Agents.js';
import { jobsNow, useOverview } from '../agentsNow.js';
import { Nothing, Pane, Side, SideGroup, SideRow } from '../frame.js';

/** Agents: who works for you, what each may use, and one page for each. */
export function AgentsApp({ front, page }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const view = state.view;
  const overview = useOverview();
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const bots = state.bots.filter((b) => !b.archived);
  const open = view.kind === 'agent' ? botById(state, view.botId) : undefined;

  const side = (
    <Side label="Agents">
      <SideRow icon={<People size={15} />} label="All Agents" on={view.kind === 'agents'} onClick={() => actions.setView({ kind: 'agents' })} />
      <SideRow icon={<Speech size={15} />} label="Teams" on={view.kind === 'teams'} onClick={() => actions.setView({ kind: 'teams' })} />
      <SideRow icon={<Bolt size={15} />} label="Automations" on={view.kind === 'routines'} onClick={() => actions.setView({ kind: 'routines' })} />
      <SideGroup title="Your Agents">
        {bots.map((b) => (
          <SideRow key={b.id} icon={<BotSigil id={b.id} name={b.name} size={20} />} label={b.name} on={open?.id === b.id} onClick={() => actions.setView({ kind: 'agent', botId: b.id })} />
        ))}
        <SideRow icon={<Plus size={14} />} label="New Agent" onClick={() => actions.setView({ kind: 'first_bot' })} />
      </SideGroup>
    </Side>
  );

  if (open && view.kind === 'agent') {
    const line = agentCardLine(state, open, jobs.get(open.id));
    return (
      <>
        {side}
        <Pane
          front={front}
          lead={<BotSigil id={open.id} name={open.name} size={24} />}
          title={open.name}
          sub={line.text}
          actions={
            <button type="button" className="btn btn--primary btn--sm" onClick={() => void actions.openBot(open.id)}>
              Talk to {open.name}
            </button>
          }
        >
          <div className="os-agent drawer__body">
            {open.role.trim() ? <p className="os-agent__role">{roleLine(open.role)}</p> : null}
            <BotEditor key={open.id} bot={open} {...(view.focus ? { focus: view.focus } : {})} />
          </div>
        </Pane>
      </>
    );
  }

  if (view.kind !== 'agents' && view.kind !== 'agent') {
    return (
      <>
        {side}
        <Pane front={front} title={view.kind === 'teams' ? 'Teams' : 'Automations'} actions={<TopBarSlot className="win__slot" />}>
          {page}
        </Pane>
      </>
    );
  }

  return (
    <>
      {side}
      <Pane
        front={front}
        title="All Agents"
        sub={bots.length === 0 ? undefined : `${bots.length} on this computer`}
        actions={
          <>
            <button type="button" className="btn btn--sm" onClick={() => actions.setView({ kind: 'apps' })}>
              Get Apps in the Store
            </button>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => actions.setView({ kind: 'first_bot' })}>
              New Agent
            </button>
          </>
        }
      >
        {bots.length === 0 ? (
          <Nothing
            title="No Agents Yet"
            action={
              <button type="button" className="btn btn--primary" onClick={() => actions.setView({ kind: 'first_bot' })}>
                Make Your First Agent
              </button>
            }
          >
            An agent does one job for you, and asks before it changes anything.
          </Nothing>
        ) : (
          <div className="os-table-wrap">
            <table className="os-table">
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col">Thinks With</th>
                  <th scope="col">Can Use</th>
                  <th scope="col" className="os-wide">Automations</th>
                  <th scope="col" className="os-num">
                    This Month
                  </th>
                  <th scope="col">
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {bots.map((b) => (
                  <AgentRow key={b.id} bot={b} job={jobs.get(b.id)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Pane>
    </>
  );
}

function AgentRow({ bot, job }: { bot: Bot; job: string | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const p = presenceFor(state, bot.id);
  const live = lobForPresence(p.budgetPaused ? { ...p, pendingApprovals: Math.max(p.pendingApprovals, waitingCount(state, bot.id)) } : p);
  const line = agentCardLine(state, bot, job);
  const apps = bot.connectorIds.map((id) => state.connectors.find((c) => c.id === id)).filter((c) => c !== undefined);
  const autos = state.routines.filter((r) => r.botId === bot.id && r.enabled).length;
  const open = (): void => actions.setView({ kind: 'agent', botId: bot.id });
  return (
    <tr>
      <td>
        <button type="button" className="os-who" onClick={open}>
          <BotSigil id={bot.id} name={bot.name} size={32} state={live} />
          <span className="os-two">
            <span>{bot.name}</span>
            <small className={`is-${line.tone}`}>{line.text}</small>
          </span>
        </button>
      </td>
      <td>
        <WorkChip bot={bot} />
      </td>
      <td>
        {apps.length === 0 ? (
          <span className="os-faint">No apps yet</span>
        ) : (
          <span className="os-apps" title={apps.map((c) => c.label).join(', ')}>
            {apps.slice(0, 4).map((c) => (
              <ConnectorTile key={c.id} kind={c.kind} size={22} />
            ))}
            {apps.length > 4 ? <small>+{apps.length - 4}</small> : null}
          </span>
        )}
      </td>
      <td className="os-wide">{autos === 0 ? <span className="os-faint">None</span> : `${autos} on`}</td>
      <td className="os-num">
        {formatCents(p.spendMtdUsd)}
        {bot.budgetUsd > 0 ? <small> of {formatCents(bot.budgetUsd)}</small> : null}
      </td>
      <td>
        <button type="button" className="os-go" aria-label={`Open ${bot.name}`} onClick={open}>
          <ChevronRight size={14} />
        </button>
      </td>
    </tr>
  );
}

