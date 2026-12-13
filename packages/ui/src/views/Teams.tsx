import { useActions, useAppState } from '../state/app.js';
import { botById, realChannels } from '../state/store.js';
import { displayChannelName } from '../lib/channel.js';
import { crewNow } from '../lib/crew.js';
import { CrewMark } from '../components/CrewMark.js';
import { EmptyState } from '../components/EmptyState.js';
import { TopBarActions } from '../components/TopBar.js';
import { Plus } from '../components/Icon.js';
import './rooms.css';

/**
 * Teams: the rail's Teams opens this page. One card per team: its crew of
 * Lob faces, its name and what it is for, and who on it is working or
 * waiting on you. A press opens the team's own page.
 */
export function TeamsPage(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const teams = realChannels(state);
  const start = (): void => actions.setView({ kind: 'new_channel' });
  return (
    <div className="page">
      {teams.length > 0 ? (
        <TopBarActions>
          <button type="button" className="btn btn--sm btn--primary" onClick={start}>
            <Plus />
            Start a team
          </button>
        </TopBarActions>
      ) : null}
      <header className="page__head">
        <h1 className="page__title">Teams</h1>
        <p className="page__sub">Agents that work together. Give a team a job and the right one takes it.</p>
      </header>
      <div className="page__body">
        {teams.length === 0 ? (
          <EmptyState
            lob="default"
            title="No teams yet."
            note="A team is a few agents with one purpose, sharing notes. Start one from a ready-made crew, or pick the agents yourself."
            action={
              <button type="button" className="btn btn--primary" onClick={start}>
                Start a team
              </button>
            }
          />
        ) : (
          <ul className="team-grid" aria-label="Your teams">
            {teams.map((team) => {
              const now = crewNow(state, team);
              const lead = team.leadBotId ? botById(state, team.leadBotId) : now.members[0];
              return (
                <li key={team.id}>
                  <button type="button" className="team-card" onClick={() => actions.openChannelHome(team.id)}>
                    <CrewMark members={now.members} size={32} />
                    <span className="team-card__name">{displayChannelName(team.name)}</span>
                    {team.purpose.trim() ? <span className="team-card__purpose">{team.purpose}</span> : null}
                    <span className={`team-card__now${now.waiting.length > 0 ? ' is-waiting' : now.working.length > 0 ? ' is-working' : ''}`}>
                      {now.line}
                    </span>
                    <span className="team-card__meta">
                      {now.members.length === 1 ? '1 agent' : `${now.members.length} agents`}
                      {lead ? ` · led by ${lead.name}` : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
