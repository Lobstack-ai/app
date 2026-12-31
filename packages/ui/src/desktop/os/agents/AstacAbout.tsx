import { useEffect, useState } from 'react';
import { DECLINED_DAYS, type AstacAbout, type Bot } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { G, p } from '../../p.js';
import { Pick, Two } from '../../parts.js';
import { modelOf, useModels } from '../../models.js';
import { dayAndTime, Tog } from '../settings/rows.js';

/**
 * What an agent that is a program says about itself on its own page: who is on
 * its team, and, for one that improves the others, what it may read of what
 * the person said no to (server rpcAstacAbout.ts). That is off until they turn
 * it on, and says where the words go before they do.
 */

const first = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A team, a row each. Only the first is talked to. On its page and on the card that installs it. */
export function TeamRows({ team, plain = false }: { team: ReadonlyArray<{ name: string; can: string; asks: string }>; /** Already in a card, so no box of its own. */ plain?: boolean }): JSX.Element {
  return (
    <div className={plain ? 'lob-team' : p('gl')}>
      {team.map((m, i) => (
        <div key={m.name} className={p('gl-r')}>
          <span className={p('two grow')}>
            <span>{i === 0 ? `${m.name}, who you talk to` : m.name}</span>
            {/* Whole, never cut: this is what a yes is a yes to. */}
            <small className="lob-whole">{first([m.can.split('; ').filter(Boolean).join(', '), m.asks ? `asks before it can ${m.asks}` : ''].filter(Boolean).join('. ').replace(/\. a/, '. A'))}</small>
          </span>
          {m.asks ? <small className={p('muted')}>Asks First</small> : null}
        </div>
      ))}
    </div>
  );
}

const DAYS = DECLINED_DAYS.map((d) => [d === null ? 'all' : String(d), d === null ? 'All That’s Kept' : `${d} Days`] as const);
const list = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? 'None yet') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function AboutProgram({ bot }: { bot: Bot }): JSX.Element | null {
  const actions = useActions();
  const models = useModels();
  const [about, setAbout] = useState<AstacAbout | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    let live = true;
    void actions.ask('astac.about', { botId: bot.id }).then((v) => live && setAbout(v ?? null));
    return () => {
      live = false;
    };
  }, [actions, bot.id, bot.updatedAt]);
  if (!about) return null;
  const d = about.declined;
  const set = (what: { on?: boolean; from?: string[]; days?: number | null }): void => void actions.ask('astac.declined', { botId: bot.id, ...what }).then((v) => v && setAbout(v));
  const labels = new Map(d?.agents.map((a) => [a.name, a.label]));
  const label = (n: string): string => labels.get(n) ?? n;
  const model = d ? (models ? modelOf(models, d.model).name : d.model) : '';
  return (
    <>
      {about.members.length > 0 ? (
        <section>
          <h3 className={p('gl-h')}>What Each One Can Do</h3>
          <TeamRows team={about.members.map((m) => ({ name: m.name, can: m.can.join('; '), asks: m.asksFirst.join(', ') }))} />
        </section>
      ) : null}
      {d ? (
        <section>
          <h3 className={p('gl-h')}>What You Said No To</h3>
          <div className={p('gl')}>
            <div className={p('gl-r')}>
              <span className={p('two grow')}>
                <span>Let {bot.name} read what you declined</span>
                <small className="lob-whole">The words of the request, so it can tell why. They go to the model {bot.name} uses, {model}</small>
              </span>
              <Tog on={d.on} label={`Let ${bot.name} read what you declined`} onChange={(on) => (set({ on }), setPicking(on && d.from.length === 0))} />
            </div>
            {d.on ? (
              <>
                <button type="button" className={p('gl-r')} aria-expanded={picking} onClick={() => setPicking(!picking)}>
                  <Two grow note="Only the ones you pick. New agents start as no">
                    Which agents
                  </Two>
                  <small className={p('muted')}>{list(d.from.map(label))}</small>
                  <G i="chev_r" s={14} />
                </button>
                {picking && d.agents.length === 0 ? <div className={p('gl-r muted')}>No other agent here is a program</div> : null}
                {picking
                  ? d.agents.map((a) => (
                      <div key={a.name} className={p('gl-r')}>
                        <span className={p('grow')}>{a.label}</span>
                        <Tog on={d.from.includes(a.name)} label={a.label} onChange={(on) => set({ from: on ? [...d.from, a.name] : d.from.filter((n) => n !== a.name) })} />
                      </div>
                    ))
                  : null}
              </>
            ) : null}
            <div className={p('gl-r')}>
              <Two grow note="No further than your past runs are kept">
                How far back
              </Two>
              <Pick label="How far back" value={d.days === null ? 'all' : String(d.days)} options={DAYS} onPick={(v) => set({ days: v === 'all' ? null : Number(v) })} />
            </div>
          </div>
          <small className={p('muted gl-n')}>
            {d.on ? '' : `Off until you turn it on, and ${bot.name} asks each time. `}It never sees requests you approved. Passwords and card and account numbers are taken out wherever Lobstack can spot them
          </small>
        </section>
      ) : null}
      {d && d.read.length > 0 ? (
        <section>
          <h3 className={p('gl-h')}>What It Has Read</h3>
          <div className={p('gl')}>
            {d.read.map((r, i) => (
              <div key={i} className={p('gl-r')}>
                <Two grow note={`${dayAndTime(r.at)}${r.version ? `. For version ${r.version}, which you installed` : ''}`}>
                  {r.count === 1 ? '1 request' : `${r.count} requests`} from {label(r.who)}
                </Two>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}
