import { useState } from 'react';
import { useAppState } from '../state/app.js';
import { BrandTile, hasBrand } from './Brand.js';
import { G, p } from './p.js';
import { Pop } from './parts.js';

/** A stand-in until the design's own picker is merged. Same props. */
export function ModelButton({ value, onPick }: { value: string; onPick: (id: string) => void; ctx?: string }): JSX.Element {
  const { models } = useAppState();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const name = (id: string): string => models.find((m) => m.id === id)?.name ?? id.replace(/^acp:/, '');
  const mark = /claude/i.test(value) ? 'claude' : /gpt|openai|codex/i.test(value) ? 'openai' : /gemini|gemma/i.test(value) ? 'googlegemini' : '';
  return (
    <>
      <button
        type="button"
        className={p('mp-btn')}
        aria-haspopup="listbox"
        aria-label={`Model: ${name(value)}`}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: r.left, y: r.bottom + 6 });
        }}
      >
        {hasBrand(mark) ? <BrandTile k={mark} size={20} /> : <G i="chip" s={16} />}
        <span className={p('clip')}>{name(value)}</span>
        <G i="chevd2" s={12} />
      </button>
      {at ? <Pop at={at} onClose={() => setAt(null)} rows={models.map((m) => ({ label: m.name, on: m.id === value, run: () => onPick(m.id) }))} /> : null}
    </>
  );
}
