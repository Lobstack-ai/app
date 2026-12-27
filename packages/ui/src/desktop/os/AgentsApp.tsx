import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { doing, jobsNow, useOverview } from '../agentsNow.js';
import { p } from '../p.js';
import { Cap, Nav, Side } from '../parts.js';
import { useAsked } from '../windowAsk.js';
import { AgentPage } from './agents/AgentPage.js';
import { AllAgents, type AgentsView } from './agents/AllAgents.js';
import { AutosPage } from './agents/Autos.js';
import { openNewAgent } from './agents/newAgentAt.js';
import { Teams } from './agents/Teams.js';

export { describeAt } from './agents/AgentPage.js';

const PEOPLE = 'M9 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM3 20a6 6 0 0 1 12 0M16 5.5a3 3 0 0 1 0 5.8M18 14a5.5 5.5 0 0 1 3 6';

/** Agents: who works for you, what each may use, and one page for each. */
export function AgentsApp({ front }: { front: boolean; page: ReactNode }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  useEffect(() => void actions.refreshCatalog(), [actions]);
  const view = state.view;
  const overview = useOverview();
  const [list, setList] = useState<AgentsView>('list');
  useAsked('agents', {
    access: () => {
      actions.setView({ kind: 'agents' });
      setList('access');
    },
  });
  const jobs = useMemo(() => jobsNow(overview?.working ?? []), [overview]);
  const bots = state.bots.filter((b) => !b.archived);
  const open = view.kind === 'agent' ? botById(state, view.botId) : undefined;

  return (
    <>
      <Side label="Agents">
        <Nav d={PEOPLE} on={view.kind === 'agents'} onClick={() => actions.setView({ kind: 'agents' })}>
          All Agents
        </Nav>
        <Nav i="bolt" on={view.kind === 'routines' || view.kind === 'triggers'} onClick={() => actions.setView({ kind: 'routines' })}>
          Automations
        </Nav>
        <Nav i="users" on={view.kind === 'teams'} onClick={() => actions.setView({ kind: 'teams' })}>
          Teams
        </Nav>
        <Cap>Your Agents</Cap>
        {bots.map((b) => (
          <Nav key={b.id} className="agent" on={open?.id === b.id} icon={<BotSigil id={b.id} name={b.name} size={24} state={doing(state, b).dot} />} onClick={() => actions.setView({ kind: 'agent', botId: b.id })}>
            {b.name}
          </Nav>
        ))}
        <Nav i="plus" onClick={() => openNewAgent()}>
          New Agent
        </Nav>
      </Side>
      {open && !open.archived && view.kind === 'agent' ? (
        <AgentPage key={open.id} front={front} bot={open} job={jobs.get(open.id)} focus={view.focus} />
      ) : (
        <div className={p('lobmain agx')} style={{ position: 'relative' }}>
          {view.kind === 'routines' || view.kind === 'triggers' ? <AutosPage front={front} /> : view.kind === 'teams' ? <Teams front={front} /> : <AllAgents front={front} jobs={jobs} view={list} onView={setList} />}
        </div>
      )}
    </>
  );
}
