import { useEffect, useRef, useState } from 'react';
import { G, p } from '../p.js';
import { newPin, pinFull, pinType, type PinState } from './plan.js';

const RIBBON = 'M4 71C5 45 20 25 72 5C68 22 52 31 32 43C18 51 9 59 4 71Z';
const BACK = 'M9 6h11v12H9l-5-6zM12 10l4 4M16 10l-4 4';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'] as const;

/** Six digits, drawn with the logo's ribbons. */
export function Ribbons({ n, shake = false, ok = false }: { n: number; shake?: boolean; ok?: boolean }): JSX.Element {
  return (
    <svg className={p('ob-rib', shake && 'shake', ok && 'ok')} viewBox="0 0 306 74" role="img" aria-label={`${n} of 6 digits`}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <path key={i} className={p(i < n && 'f', i === n - 1 && 'nw')} transform={`translate(${i * 46} 0)`} d={RIBBON} />
      ))}
    </svg>
  );
}

/**
 * The pad: a new PIN typed twice, or the one in use first. `onPin` answers
 * with what is wrong, or null when it is kept. Works from the number keys too.
 */
export function PinPad({ from, set, onPin, onNow, onRedo, nowSays = 'Type the PIN you use now' }: { from: 'now' | 'first'; set: boolean; onPin: (pin: string) => Promise<string | null>; onNow?: (pin: string) => Promise<string | null>; onRedo: () => void; nowSays?: string }): JSX.Element {
  const [s, setS] = useState<PinState>(() => newPin(set ? 'set' : from));
  const [hit, setHit] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hold = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => setS(newPin(set ? 'set' : from)), [set, from]);

  /* The sixth ribbon is seen before the next thing happens. */
  useEffect(() => {
    if (s.digits.length < 6 || s.at === 'set' || hold.current) return undefined;
    hold.current = true;
    const t = setTimeout(() => {
      hold.current = false;
      const { next, save, check } = pinFull(s);
      if (save === undefined && check === undefined) return setS(next);
      setBusy(true);
      void (save !== undefined ? onPin(save) : (onNow?.(check!) ?? Promise.resolve(null))).then((bad) => {
        if (!alive.current) return;
        setBusy(false);
        if (bad) setS({ ...newPin(save !== undefined ? 'first' : 'now'), bad });
        else setS(newPin(save !== undefined ? 'set' : 'first'));
      });
      return undefined;
    }, 220);
    return () => {
      clearTimeout(t);
      hold.current = false;
    };
  }, [s]);

  const press = (key: string): void => {
    if (busy || hold.current) return;
    setHit(key);
    setTimeout(() => alive.current && setHit(null), 160);
    setS((was) => pinType(was, key));
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as Element | null)?.matches?.('input, textarea')) return;
      const key = e.key === 'Backspace' ? '⌫' : /^\d$/.test(e.key) ? e.key : null;
      if (!key) return;
      e.preventDefault();
      latest.current(key);
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, []);

  const ok = s.at === 'set';
  return (
    <div className={p('ob-pinw', ok && 'set')}>
      <div className={p('ob-lbl2')} role="status">
        {s.bad ? <span className={p('bad')}>{s.bad}</span> : { now: nowSays, first: 'Type 6 digits', again: 'Type it once more', set: 'That’s your PIN' }[s.at]}
      </div>
      <Ribbons key={s.bad ?? s.at} n={ok ? 6 : s.digits.length} shake={s.bad !== null} ok={ok} />
      {ok ? (
        <button type="button" className={p('ob-link')} onClick={onRedo}>
          Pick a Different One
        </button>
      ) : (
        <div className={p('ob-pad')} role="group" aria-label="Number pad">
          {KEYS.map((d, i) =>
            d ? (
              <button key={i} type="button" className={p(hit === d && 'hit')} aria-label={d === '⌫' ? 'Delete' : d} onClick={() => press(d)}>
                {d === '⌫' ? <G d={BACK} s={22} w={1.5} /> : d}
              </button>
            ) : (
              <span key={i} />
            ),
          )}
        </div>
      )}
    </div>
  );
}
