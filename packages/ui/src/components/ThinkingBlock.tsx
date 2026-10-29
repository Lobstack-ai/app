import { useId, useState } from 'react';
import { EFFORT_LABEL, type Effort, type Step } from '@harness/core';
import { ChevronDown, ChevronRight } from './Icon.js';
import { useSimple } from '../state/app.js';
import './thinking.css';

/**
 * What the bot reasoned before it answered, folded away (E3).
 *
 * Closed by default: the answer is what a person came for, and reasoning is
 * long. "Keep open" makes every one open from then on, on this device -- for
 * the person who always wants to see it.
 */

const KEY = 'harness.reasoning.open';

function readOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

/** The think steps worth showing: the ones that carry reasoning. */
export function reasoningSteps(steps: readonly Step[] | undefined): Step[] {
  return (steps ?? []).filter((s) => s.kind === 'think' && Boolean(s.reasoning?.trim()));
}

export function ThinkingBlock({ steps, effort, live }: { steps: readonly Step[]; effort?: Effort | null; live: boolean }): JSX.Element | null {
  const [always, setAlways] = useState(readOpen);
  const [open, setOpen] = useState(always);
  const id = useId();
  const simple = useSimple();
  // Simple mode shows the reply, not the reasoning behind it (Advanced keeps it).
  if (steps.length === 0 || simple) return null;
  const text = steps.map((s) => s.reasoning!.trim()).join('\n\n');
  const label = live ? 'Thinking…' : 'Thinking';

  return (
    <div className={`think${open ? ' is-open' : ''}`}>
      <button type="button" className="think__toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>{label}</span>
        {effort && effort !== 'deliberate' ? <span className="think__effort">{EFFORT_LABEL[effort]}</span> : null}
      </button>
      <div id={id} className="think__body" hidden={!open} role="region" aria-label="The agent's reasoning">
        <p className="think__text">{text}</p>
        <label className="think__keep">
          <input
            type="checkbox"
            checked={always}
            onChange={(e) => {
              setAlways(e.target.checked);
              try {
                globalThis.localStorage?.setItem(KEY, e.target.checked ? '1' : '0');
              } catch {
                /* private mode: this message only */
              }
            }}
          />
          Keep reasoning open
        </label>
      </div>
    </div>
  );
}
