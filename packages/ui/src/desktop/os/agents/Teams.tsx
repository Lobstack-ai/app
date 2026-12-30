import { useActions, useAppState } from '../../../state/app.js';
import { botById, realChannels } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { crewNow } from '../../../lib/crew.js';
import { displayChannelName } from '../../../lib/channel.js';
import { Leftovers } from './DeleteAsk.js';
import { G, p } from '../../p.js';
import { Body, Btn, Head } from '../../parts.js';

/** Teams: agents that work together, one row for each. */
export function Teams({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const teams = realChannels(state);
  const make = (): void => actions.setView({ kind: 'new_channel' });
  return (
    <>
      <Head title="Teams" sub={teams.length > 0 ? 'Give a team a job and the right agent takes it' : undefined}>
        <span style={{ marginLeft: 'auto' }} className={p('row g8')}>
          {teams.length > 0 ? (
            <Btn kind="white" onClick={make}>
              New Team
            </Btn>
          ) : null}
        </span>
      </Head>
      {teams.length === 0 ? (
        <Body front={front} className="sx-pg">
          <div className={p('sx-in')}>
            <h2>No teams yet</h2>
            <p>A team is a few agents with one purpose, sharing notes. Give it a job, and the right one takes it.</p>
            <div className={p('gl')}>
              <div className={p('gl-r')}>
                <G i="users" s={18} />
                <span className={p('two grow')}>
                  <span>Make a team</span>
                  <small className={p('muted')}>From a ready-made crew, or pick the agents yourself</small>
                </span>
                <Btn onClick={make}>Start</Btn>
              </div>
            </div>
            <Leftovers of="teams" />
          </div>
        </Body>
      ) : (
        <Body front={front} className="scroll ag-pg">
          <div className={p('ag-in')}>
            <div className={p('gl')}>
              {teams.map((t) => {
                const now = crewNow(state, t);
                const lead = t.leadBotId ? botById(state, t.leadBotId) : now.members[0];
                return (
                  <button key={t.id} type="button" className={p('gl-r')} onClick={() => actions.openChannelHome(t.id)}>
                    <span className={p('ap-ls')}>
                      {now.members.slice(0, 4).map((m) => (
                        <BotSigil key={m.id} id={m.id} name={m.name} size={28} />
                      ))}
                    </span>
                    <span className={p('two grow')}>
                      <span>{displayChannelName(t.name)}</span>
                      <small className={p('muted clip')}>{t.purpose.trim() || `${now.members.length === 1 ? '1 agent' : `${now.members.length} agents`}${lead ? `, led by ${lead.name}` : ''}`}</small>
                    </span>
                    <small className={p(now.waiting.length > 0 ? 'amb' : 'muted')}>{now.line}</small>
                    <G i="chev_r" s={14} />
                  </button>
                );
              })}
            </div>
            <Leftovers of="teams" />
          </div>
        </Body>
      )}
    </>
  );
}
