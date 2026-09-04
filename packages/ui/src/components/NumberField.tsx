import { useEffect, useRef } from 'react';
import { ChevronDown } from './Icon.js';
import './select.css';

/**
 * A number input with steppers we drew.
 *
 * The native spinners are two grey nubs that appear on hover, sit outside the
 * type scale, cannot be styled, and do not exist at all on a touch screen --
 * so on a phone the only way to change the number is the keyboard. These are
 * always there, are the same chevron as everything else, and are big enough to
 * hit with a thumb.
 *
 * Three behaviours the native control gets right and a naive replacement does
 * not, so they are here too:
 *
 *   - Hold to repeat. After 400ms the button starts firing every 60ms, and it
 *     accelerates, because stepping a budget from 0 to 200 in fives should not
 *     be forty clicks.
 *   - Clamping. `min` and `max` bound the steppers *and* what you can type, so
 *     a cap can never be saved negative.
 *   - Empty is a state, not zero. Clearing the box to type a new number must
 *     not snap to `min` under your cursor; the value settles on blur.
 */

interface Props {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  id?: string;
  /** A prefix inside the field: `$`, `%`. Part of the value, not the label. */
  unit?: string;
  ariaLabel?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}

const HOLD_DELAY = 400;
const HOLD_EVERY = 60;

export function NumberField({
  value,
  onChange,
  min,
  max,
  step = 1,
  id,
  unit,
  ariaLabel,
  inputRef,
}: Props): JSX.Element {
  // Not `number`: the workspace pulls in Node's types, where these return a
  // Timeout object rather than an id.
  type Handle = ReturnType<typeof globalThis.setTimeout>;
  const timers = useRef<{ delay?: Handle; repeat?: ReturnType<typeof globalThis.setInterval> }>({});
  // A held stepper fires from inside a timer, which closes over the render it
  // started in. Without this the second tick would add to the value from
  // before the first tick, and the number would step once and then sit still.
  const latest = useRef(value);
  latest.current = value;

  const clamp = (n: number): number => {
    let out = n;
    if (min !== undefined) out = Math.max(min, out);
    if (max !== undefined) out = Math.min(max, out);
    // Floating-point steps (0.5, 0.1) otherwise produce 2.7000000000000006.
    return Math.round(out * 1e6) / 1e6;
  };

  const bump = (delta: number): void => onChange(clamp(value + delta));

  const stopHold = (): void => {
    if (timers.current.delay) globalThis.clearTimeout(timers.current.delay);
    if (timers.current.repeat) globalThis.clearInterval(timers.current.repeat);
    timers.current = {};
  };

  // A held button whose component unmounts would otherwise leave an interval
  // calling onChange on a dead tree.
  useEffect(() => stopHold, []);

  const startHold = (direction: 1 | -1): void => {
    stopHold();
    let multiplier = 1;
    let ticks = 0;
    timers.current.delay = globalThis.setTimeout(() => {
      timers.current.repeat = globalThis.setInterval(() => {
        ticks += 1;
        // Accelerate, gently and with a ceiling: 1x, then 4x after a second,
        // then 10x. Fast enough to cross a range, slow enough to stop on a
        // number you meant.
        if (ticks === 16) multiplier = 4;
        if (ticks === 40) multiplier = 10;
        onChange(clamp(latest.current + direction * step * multiplier));
      }, HOLD_EVERY);
    }, HOLD_DELAY);
  };

  const atMin = min !== undefined && value <= min;
  const atMax = max !== undefined && value >= max;

  return (
    <div className="num-field">
      {unit ? <span className="num-field__unit">{unit}</span> : null}
      <input
        ref={inputRef}
        id={id}
        className="num-field__input"
        type="number"
        inputMode="decimal"
        value={value}
        min={min}
        max={max}
        step={step}
        aria-label={ariaLabel}
        onChange={(e) => {
          const raw = e.target.value;
          // Mid-edit the box can legitimately be empty or "-"; treat that as 0
          // for the model but do not fight the cursor by clamping yet.
          if (raw === '' || raw === '-') {
            onChange(0);
            return;
          }
          const n = Number(raw);
          if (Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => {
          const settled = clamp(Number.isFinite(value) ? value : (min ?? 0));
          if (settled !== value) onChange(settled);
        }}
        onKeyDown={(e) => {
          // The native control steps on arrows; ours must too, and ours also
          // has to respect the clamp the native one ignores.
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            bump(step);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            bump(-step);
          }
        }}
      />
      <span className="num-field__steps">
        <button
          type="button"
          className="num-field__step num-field__step--up"
          tabIndex={-1}
          disabled={atMax}
          aria-hidden="true"
          onClick={() => bump(step)}
          onPointerDown={() => startHold(1)}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
        >
          <ChevronDown size={12} />
        </button>
        <button
          type="button"
          className="num-field__step"
          tabIndex={-1}
          disabled={atMin}
          aria-hidden="true"
          onClick={() => bump(-step)}
          onPointerDown={() => startHold(-1)}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
        >
          <ChevronDown size={12} />
        </button>
      </span>
    </div>
  );
}
