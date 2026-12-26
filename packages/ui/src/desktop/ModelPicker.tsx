import { useMemo, useState } from 'react';
import { useAppState } from '../state/app.js';
import { RuntimeMark } from '../components/RuntimeList.js';
import { useOwnRuntime } from '../components/WhoDoesTheWork.js';
import { workChoices, workMark, workName } from '../lib/runtimes.js';
import { G, p } from './p.js';
import { Pop } from './parts.js';

/** Stands in until the design's own picker is merged. Same props. */
export function ModelButton({ value, onPick }: { value: string; onPick: (id: string) => void; ctx?: string }): JSX.Element {
  const state = useAppState();
  const own = useOwnRuntime();
  const choices = useMemo(() => workChoices(state.models, own, value || null), [state.models, own, value]);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = workName(value || null, state.models, own);
  return (
    <>
      <button
        type="button"
        className={p('mp-btn sm')}
        aria-haspopup="listbox"
        aria-expanded={at !== null}
        aria-label={`Model: ${name}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: r.left, y: r.top - 6 });
        }}
      >
        <RuntimeMark mark={workMark(value || null, state.models, own)} size={20} />
        <span className={p('clip')}>{name}</span>
        <G i="chevd2" s={12} />
      </button>
      {at ? <Pop at={at} onClose={() => setAt(null)} rows={choices.map((c) => ({ label: c.name, on: (c.runtime ?? '') === value, note: c.needsSetup ? 'Set up' : undefined, run: () => onPick(c.runtime ?? '') }))} /> : null}
    </>
  );
}
