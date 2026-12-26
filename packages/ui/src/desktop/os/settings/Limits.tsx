import { COMPANY_LABEL, companyOf, effectiveConstraints, isAllowed, MODEL_COMPANIES, type ModelCompany, type ModelDescriptor, type RoutingConstraints } from '@harness/core';
import { cleanConstraints } from '../../../components/RoutingControls.js';
import { prettyModelName } from '../../../lib/modelNames.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Quiet, Scard, Srow, Trow } from './rows.js';

/** Which companies and models may be used, and what to try when one fails. An agent's own can only narrow the company's. */
export function Limits({ value, inherited = null, who, engine, models, onChange }: { value: RoutingConstraints | null; inherited?: RoutingConstraints | null; /** For one agent: its name. */ who?: string; engine: string; models: readonly ModelDescriptor[]; onChange: (next: RoutingConstraints | null) => void }): JSX.Element {
  const c = value ?? {};
  const set = (patch: Partial<RoutingConstraints>): void => onChange(cleanConstraints({ ...c, ...patch }));
  const real = models.filter((m) => !m.router && companyOf(m.id) !== null);
  const nameOf = (id: string): string => models.find((m) => m.id === id)?.name ?? prettyModelName(id);
  const above = inherited?.companies?.length ? inherited.companies : null;
  const mine = c.companies?.length ? c.companies : null;
  const on = (co: ModelCompany): boolean => (!above || above.includes(co)) && (!mine || mine.includes(co));
  const flip = (co: ModelCompany, to: boolean): void => {
    const base = (mine ?? above ?? MODEL_COMPANIES).filter((x) => x !== co);
    const next = to ? [...base, co] : base;
    const every = MODEL_COMPANIES.filter((x) => !above || above.includes(x));
    set({ companies: every.every((x) => next.includes(x)) ? null : MODEL_COMPANIES.filter((x) => next.includes(x)) });
  };
  const pool = real.filter((m) => on(companyOf(m.id)!) && (!inherited?.models?.length || inherited.models.includes(m.id)));
  const only = c.models?.length ? c.models : null;
  const back = c.fallback ?? [];
  const more = real.filter((m) => isAllowed(m.id, effectiveConstraints(inherited, value)) && !back.includes(m.id));
  return (
    <Scard>
      {MODEL_COMPANIES.map((co) => (
        <Trow key={co} name={COMPANY_LABEL[co]} {...(above && !above.includes(co) ? { note: 'Off for the whole company' } : {})} on={on(co)} disabled={above !== null && !above.includes(co)} onChange={(to) => flip(co, to)} />
      ))}
      <Trow name="Only the models I pick" note={only ? `${only.length} picked` : 'Off: any model from the ones above'} on={only !== null} onChange={(to) => set({ models: to ? pool.map((m) => m.id) : null })} />
      {only ? pool.map((m) => <Trow key={m.id} name={m.name} on={only.includes(m.id)} onChange={(to) => set({ models: to ? [...only, m.id] : only.filter((x) => x !== m.id) })} />) : null}
      {engine === 'copilot' ? (
        <Quiet>Copilot keeps one model for a whole conversation, so there is nothing to switch to when it fails</Quiet>
      ) : (
        <>
          <Srow
            note={back.length > 0 ? 'Tried in this order when one is down or busy, before it starts to answer' : inherited?.fallback?.length ? `The company’s order: ${inherited.fallback.map(nameOf).join(', then ')}` : 'Nothing. The job stops, and says why'}
            end={more.length > 0 ? <Pick label="Add a model to try" value="" options={[['', back.length > 0 ? 'Then Try…' : 'Try Another…'], ...more.map((m) => [m.id, m.name] as const)]} onPick={(id) => id && set({ fallback: [...back, id] })} /> : null}
          >
            If a model fails{who ? ` for ${who}` : ''}
          </Srow>
          {back.map((id, i) => (
            <Srow
              key={id}
              end={
                <>
                  {i > 0 ? (
                    <Btn
                      kind="ghost"
                      onClick={() => {
                        const next = [...back];
                        [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                        set({ fallback: next });
                      }}
                    >
                      Move Up
                    </Btn>
                  ) : null}
                  <Btn kind="ghost icon" aria-label={`Remove ${nameOf(id)}`} title="Remove" onClick={() => set({ fallback: back.filter((x) => x !== id) })}>
                    <G i="x" s={14} />
                  </Btn>
                </>
              }
            >
              <span className={p('num')}>
                {i + 1}. {nameOf(id)}
              </span>
            </Srow>
          ))}
        </>
      )}
      {engine !== 'lobstack' && engine !== 'mock' ? null : <div className={p('crow muted sm')}>Lobstack may answer a simple message with another company’s model. The app checks each reply and says so under it</div>}
    </Scard>
  );
}
