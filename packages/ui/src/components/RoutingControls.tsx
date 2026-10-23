import { useId } from 'react';
import {
  PRESET_LABEL,
  ROUTING_PRESETS,
  topModel,
  type ModelDescriptor,
  type PresetSupport,
  type RoutingConstraints,
  type RoutingPreset,
} from '@harness/core';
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
  const real = models.filter((m) => !m.router);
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
