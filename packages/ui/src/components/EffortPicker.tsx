import { useEffect, useRef, useState } from 'react';
import { DEFAULT_EFFORT, EFFORT_LABEL, EFFORTS, effortCostHint, modelForEffort, type Bot, type Effort, type ModelDescriptor } from '@harness/core';
import { Check, ChevronDown } from './Icon.js';
import './effort.css';

/**
 * The thinking dial, beside the composer's hint (E3, effort.ts in core).
 *
 * Quiet: one word and a caret, because Deliberate is right most of the time and
 * a control that shouts gets fiddled with. The menu says what each setting
 * does in a person's words, which model it lands on, and what it costs against
 * the default when the catalogue knows.
 */

const WHAT: Record<Effort, string> = {
  quick: 'Fast and cheap, for lookups and one-liners',
  deliberate: 'The usual: this agent’s main model',
  deep: 'Slower and dearer; more reasoning where the engine allows',
};

/** Whether the dial means anything on this engine. Copilot picks its own model. */
export function engineHasEffort(engine: string | undefined): boolean {
  return Boolean(engine) && engine !== 'copilot';
}

export function EffortPicker({
  bot,
  models,
  value,
  onChange,
  prefix,
}: {
  bot: Bot;
  models: readonly ModelDescriptor[];
  value: Effort;
  onChange: (e: Effort) => void;
  /** Said before the setting, so the chip says what it is: "Thinking: Deliberate". */
  prefix?: string;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  return (
    <div className="effort" ref={box}>
      <button
        type="button"
        className={`effort__btn${value !== DEFAULT_EFFORT ? ' is-set' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="How hard the agent thinks about this message"
        onClick={() => setOpen((v) => !v)}
      >
        {prefix ? `${prefix} ${EFFORT_LABEL[value]}` : EFFORT_LABEL[value]}
        <ChevronDown size={12} />
      </button>
      {open ? (
        <ul className="effort__menu" role="menu" aria-label="Thinking">
          {EFFORTS.map((e) => {
            const hint = effortCostHint(bot.modelPolicy, e, models);
            return (
              <li key={e}>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={e === value}
                  className="effort__item"
                  onClick={() => {
                    onChange(e);
                    setOpen(false);
                  }}
                  onKeyDown={(k) => {
                    if (k.key === 'Escape') setOpen(false);
                  }}
                >
                  <span className="effort__check">{e === value ? <Check size={12} /> : null}</span>
                  <span className="effort__body">
                    <span className="effort__name">{EFFORT_LABEL[e]}</span>
                    <span className="effort__what">{WHAT[e]}</span>
                    <span className="effort__model">
                      {modelForEffort(bot.modelPolicy, e)}
                      {hint ? ` · ${hint}` : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
