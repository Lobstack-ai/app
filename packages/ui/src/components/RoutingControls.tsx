import { useId } from 'react';
import {
  COMPANY_LABEL,
  MODEL_COMPANIES,
  PRESET_LABEL,
  ROUTING_PRESETS,
  cleanConstraints,
  companyOf,
  effectiveConstraints,
  isAllowed,
  prettyModelName,
  topModel,
  type ModelCompany,
  type ModelDescriptor,
  type PresetSupport,
  type RoutingConstraints,
  type RoutingPreset,
} from '@harness/core';
import { NumberField } from './NumberField.js';
import { Select } from './Select.js';
import './routing.css';

/**
 * How an agent picks its model, in three plain choices instead of
 * primary / light / heavy (modelRouting.ts). A choice this engine cannot
 * honour is shown, switched off, with the reason under it: hiding it would
 * leave a person wondering where it went, and leaving it on would be a lie.
 */
export function PresetPicker({
  value,
  support,
  models,
  limits,
  chosen,
  onPick,
}: {
  value: RoutingPreset;
  support: Record<RoutingPreset, PresetSupport>;
  /** The engine's catalogue. */
  models: readonly ModelDescriptor[];
  /** The limits the agent runs under, so "Best" names the best it may use. */
  limits: RoutingConstraints | null;
  /** The agent's Main model, for "A specific model". */
  chosen: string;
  onPick: (preset: RoutingPreset, model?: string) => void;
}): JSX.Element {
  const name = useId();
  const top = topModel(models, limits);
  /* Models only: another agent program is a runtime, picked above (agentRuntime.ts), never here. */
  const real = models.filter((m) => !m.router && !m.outsideAgent);
  const options = real.map((m) => ({
    value: m.id,
    label: m.name,
    note: `${m.tier === 'light' ? 'fast' : m.tier === 'heavy' ? 'top tier' : 'mid tier'} · $${m.inputUsdPerMTok.toFixed(2)} per M in`,
  }));
  const blurb = (p: RoutingPreset): string => {
    const s = support[p];
    if (!s.ok) return s.why ?? '';
    if (p === 'cheapest') return s.note ?? '';
    if (p === 'best') return [top ? `${top.name}, the best model ${limits ? 'this agent may use' : 'on offer'}.` : '', s.note ?? ''].filter(Boolean).join(' ');
    return 'Always this model, whatever the message.';
  };
  return (
    <div className="routing">
      <div className="radios" role="radiogroup" aria-label="How this agent picks its model">
        {ROUTING_PRESETS.map((p) => {
          const ok = support[p].ok;
          return (
            <label key={p} className={`radio${value === p ? ' is-on' : ''}${ok ? '' : ' is-off'}`}>
              <input
                type="radio"
                name={name}
                checked={value === p}
                disabled={!ok}
                onChange={() => onPick(p)}
              />
              <span className="radio__main">
                <span className="radio__label">{PRESET_LABEL[p]}</span>
                <span className="radio__blurb">{blurb(p)}</span>
              </span>
            </label>
          );
        })}
      </div>
      {value === 'specific' && support.specific.ok ? (
        <label className="stack routing__pick">
          <span className="label">Model</span>
          <Select<string>
            value={chosen}
            onChange={(m) => onPick('specific', m)}
            options={options.some((o) => o.value === chosen) ? options : [{ value: chosen, label: chosen, note: 'not on the allowed list' }, ...options]}
            ariaLabel="The model this agent always uses"
          />
        </label>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

/**
 * The words for a set of limits, for a summary line: "Anthropic, OpenAI ·
 * 3 models · falls back to 2 · up to $0.10 a call". Null for no limits.
 */
/** Dollars the way the field shows them: $0.25, and $0.005 below a cent. */
const usd = (n: number): string => (n < 0.01 ? `$${n.toFixed(3)}` : `$${n.toFixed(2)}`);

export function describeLimits(c: RoutingConstraints | null | undefined, nameOf: (id: string) => string = (id) => id): string | null {
  if (!c) return null;
  const parts: string[] = [];
  if (c.companies) parts.push(c.companies.length ? c.companies.map((x) => COMPANY_LABEL[x]).join(', ') : 'no companies');
  if (c.models) parts.push(c.models.length === 1 ? nameOf(c.models[0]!) : `${c.models.length} models`);
  if (c.fallback?.length) parts.push(`falls back to ${c.fallback.map(nameOf).join(', then ')}`);
  if (c.maxCallUsd) parts.push(`up to ${usd(c.maxCallUsd)} a call${c.overLimit === 'refuse' ? ', or not sent' : ''}`);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * Which models an agent or the workspace may use, what to try when one fails,
 * and the most a call may cost (modelRouting.ts). Shared by the agent's
 * settings and Settings › AI Engine. For an agent, `inherited` is the
 * workspace's: what it does not allow is shown switched off, because an
 * agent can narrow the workspace's limits and never widen them.
 *
 * Every control says whether the engine enforces it or the app does, because
 * the Gateway takes none of these today: on it the price limit and the
 * fallback order are the app's doing, and the allowed list can only be
 * checked after a call. Copilot keeps one model per conversation and bills a
 * subscription, so the two that need a model per call are switched off there.
 */
export function RoutingLimits({
  value,
  onChange,
  inherited = null,
  engine,
  models,
  scope,
}: {
  value: RoutingConstraints | null;
  onChange: (next: RoutingConstraints | null) => void;
  inherited?: RoutingConstraints | null;
  engine: string;
  models: readonly ModelDescriptor[];
  scope: 'agent' | 'workspace';
}): JSX.Element {
  const c = value ?? {};
  const set = (patch: Partial<RoutingConstraints>): void => onChange(cleanConstraints({ ...c, ...patch }));
  const real = models.filter((m) => !m.router && companyOf(m.id) !== null);
  const nameOf = (id: string): string => models.find((m) => m.id === id)?.name ?? prettyModelName(id);
  const parentCompanies = inherited?.companies?.length ? inherited.companies : null;
  const parentModels = inherited?.models?.length ? inherited.models : null;
  const companies = c.companies?.length ? c.companies : null;
  const companyOn = (co: ModelCompany): boolean =>
    (!parentCompanies || parentCompanies.includes(co)) && (!companies || companies.includes(co));
  const toggleCompany = (co: ModelCompany, on: boolean): void => {
    const base = (companies ?? parentCompanies ?? MODEL_COMPANIES).filter((x) => x !== co);
    const next = on ? [...base, co] : base;
    const everything = MODEL_COMPANIES.filter((x) => !parentCompanies || parentCompanies.includes(x));
    set({ companies: everything.every((x) => next.includes(x)) ? null : MODEL_COMPANIES.filter((x) => next.includes(x)) });
  };
  const inCompanies = real.filter((m) => companyOn(companyOf(m.id)!) && (!parentModels || parentModels.includes(m.id)));
  const pinned = c.models?.length ? c.models : null;
  const limits = effectiveConstraints(inherited, value);
  const fallbackPool = real.filter((m) => isAllowed(m.id, limits) && !(c.fallback ?? []).includes(m.id));
  const exactEngine = engine !== 'lobstack' && engine !== 'mock';
  const copilot = engine === 'copilot';
  const fallback = c.fallback ?? [];
  const move = (i: number, by: number): void => {
    const next = [...fallback];
    const [x] = next.splice(i, 1);
    next.splice(i + by, 0, x!);
    set({ fallback: next });
  };
  const id = useId();
  const parentSummary = scope === 'agent' ? describeLimits(inherited, nameOf) : null;

  return (
    <div className="limits">
      {scope === 'agent' ? (
        <p className="hint">
          {parentSummary
            ? `The workspace allows: ${parentSummary}. This agent can narrow that, never widen it.`
            : 'The workspace sets no limits. Anything set here applies to this agent only.'}
        </p>
      ) : null}

      <fieldset className="limits__group">
        <legend className="label">Model companies</legend>
        <div className="limits__companies">
          {MODEL_COMPANIES.map((co) => {
            const blocked = !!parentCompanies && !parentCompanies.includes(co);
            return (
              <label key={co} className={`check${blocked ? ' is-off' : ''}`}>
                <input
                  type="checkbox"
                  checked={companyOn(co)}
                  disabled={blocked}
                  onChange={(e) => toggleCompany(co, e.target.checked)}
                />
                <span className="check__label">{COMPANY_LABEL[co]}</span>
              </label>
            );
          })}
        </div>
        <p className="hint">
          US model companies only.{' '}
          {exactEngine
            ? 'Checked before each call: a model from a company that is off is never asked.'
            : 'The Gateway can’t be told this yet and may answer a simple message with another company’s model. The app checks each reply and says so under it.'}
        </p>
      </fieldset>

      <fieldset className="limits__group">
        <legend className="label">Models</legend>
        <label className="check check--wide">
          <input
            type="checkbox"
            checked={!!pinned}
            onChange={(e) => set({ models: e.target.checked ? inCompanies.map((m) => m.id) : null })}
          />
          <span className="check__label">Only these models</span>
        </label>
        {pinned ? (
          <div className="limits__models" role="group" aria-label="Allowed models">
            {inCompanies.map((m) => (
              <label key={m.id} className="check">
                <input
                  type="checkbox"
                  checked={pinned.includes(m.id)}
                  onChange={(e) =>
                    set({ models: e.target.checked ? [...pinned, m.id] : pinned.filter((x) => x !== m.id) })
                  }
                />
                <span className="check__label">{m.name}</span>
                <span className="limits__price">${m.inputUsdPerMTok.toFixed(2)} / ${m.outputUsdPerMTok.toFixed(2)}</span>
              </label>
            ))}
          </div>
        ) : (
          <p className="hint">Any model from the companies above.</p>
        )}
      </fieldset>

      <fieldset className="limits__group" disabled={copilot}>
        <legend className="label">If a model fails</legend>
        {copilot ? (
          <p className="hint">Copilot keeps one model for the whole conversation, so there is nothing to switch to.</p>
        ) : (
          <>
            {fallback.length ? (
              <ol className="limits__order">
                {fallback.map((m, i) => (
                  <li key={m} className="limits__step">
                    <span className="limits__n">{i + 1}</span>
                    <span className="limits__name">{nameOf(m)}</span>
                    <button type="button" className="btn btn--sm btn--quiet" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${nameOf(m)} up`}>
                      Up
                    </button>
                    <button type="button" className="btn btn--sm btn--quiet" onClick={() => set({ fallback: fallback.filter((x) => x !== m) })} aria-label={`Remove ${nameOf(m)}`}>
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
            {fallbackPool.length ? (
              <Select<string>
                value=""
                placeholder={fallback.length ? 'Then try…' : 'Try another model…'}
                onChange={(m) => m && set({ fallback: [...fallback, m] })}
                options={fallbackPool.map((m) => ({ value: m.id, label: m.name }))}
                ariaLabel="Add a model to try when one fails"
              />
            ) : null}
            <p className="hint">
              {fallback.length
                ? 'Tried in this order when a model is down, busy or unknown before it starts to answer. Never for a sign-in or billing problem, which another model cannot fix.'
                : inherited?.fallback?.length
                  ? `Uses the workspace’s order: ${inherited.fallback.map(nameOf).join(', then ')}. Add a model here to give this agent its own.`
                  : 'None: a model that fails ends the run with the reason.'}
            </p>
          </>
        )}
      </fieldset>

      <fieldset className="limits__group" disabled={copilot}>
        <legend className="label">Most one call may cost</legend>
        {copilot ? (
          <p className="hint">Copilot is a subscription with no price per call, so there is nothing to limit here.</p>
        ) : (
          <>
            <div className="limits__usd">
            <NumberField
              value={c.maxCallUsd ?? 0}
              min={0}
              max={100}
              step={0.01}
              unit="$"
              ariaLabel="The most one model call may cost, in US dollars"
              onChange={(usd) => set({ maxCallUsd: usd > 0 ? usd : null })}
            />
            </div>
            {inherited?.maxCallUsd ? (
              <p className="hint">The workspace allows up to {usd(inherited.maxCallUsd)} a call; the lower of the two applies.</p>
            ) : null}
            {c.maxCallUsd ? (
              <div className="radios limits__over" role="radiogroup" aria-label="Over the limit">
                {(
                  [
                    ['downgrade', 'Use a cheaper model that fits', 'The reply is shortened to fit first; if it still would not, a cheaper allowed model answers.'],
                    ['refuse', 'Don’t send it', 'The run stops and says what the call would have cost.'],
                  ] as const
                ).map(([v, label, blurb]) => (
                  <label key={v} className={`radio${(c.overLimit ?? 'downgrade') === v ? ' is-on' : ''}`}>
                    <input type="radio" name={`${id}-over`} checked={(c.overLimit ?? 'downgrade') === v} onChange={() => set({ overLimit: v })} />
                    <span className="radio__main">
                      <span className="radio__label">{label}</span>
                      <span className="radio__blurb">{blurb}</span>
                    </span>
                  </label>
                ))}
              </div>
            ) : null}
            <p className="hint">
              {c.maxCallUsd
                ? `Worked out before each call from ${engine === 'lobstack' ? 'the Gateway’s' : 'the'} published prices: what is being sent, plus the longest reply allowed.${engine === 'lobstack' ? ' The Gateway can’t be told a limit yet, so the app enforces it.' : ''}`
                : inherited?.maxCallUsd
                  ? '0 keeps the workspace’s limit.'
                  : '0 is no limit.'}
            </p>
          </>
        )}
      </fieldset>
    </div>
  );
}
