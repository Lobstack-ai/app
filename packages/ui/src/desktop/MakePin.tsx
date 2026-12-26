import { useEffect, useRef, useState } from 'react';
import { weakPin } from '@harness/core';
import { useActions } from '../state/app.js';
import { setLock, useLock } from './machine.js';
import { p } from './p.js';

/** Setup's "Lock it to you": a six-digit PIN, typed twice, on the design's own pad. */
export function MakePin({ onMade }: { onMade: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const [first, setFirst] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const made = lock?.hasPin === true;

  const full = async (six: string): Promise<void> => {
    if (first === null) {
      setPin('');
      if (weakPin(six)) return setSaid('That one is easy to guess. Pick another');
      setSaid(null);
      return setFirst(six);
    }
    if (first !== six) {
      setFirst(null);
      setPin('');
      return setSaid('Those two didn’t match. Start again');
    }
    setBusy(true);
    try {
      setLock(await actions.transport.request('lock.setPin', { pin: six }));
      onMade();
    } catch (err) {
      setSaid(err instanceof Error ? err.message : String(err));
      setFirst(null);
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  const press = (key: string): void => {
    if (busy || made) return;
    if (key === '⌫') return setPin((v) => v.slice(0, -1));
    const next = (pin + key).slice(0, 6);
    setPin(next);
    if (next.length === 6) void full(next);
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) latest.current(e.key);
      else if (e.key === 'Backspace') latest.current('⌫');
      else return;
      e.preventDefault();
    };
    globalThis.addEventListener('keydown', onKey);
    return () => globalThis.removeEventListener('keydown', onKey);
  }, []);

  if (made) return <p className={p('ob-note')}>Your PIN is set. You can change it in Settings › Accounts</p>;
  return (
    <div className={p('ob-pin')}>
      <div className={p('ob-lbl')}>{first === null ? 'Make a 6-digit PIN' : 'Type it again'}</div>
      <div className={p('ob-dots')} role="status" aria-label={`${pin.length} of 6 digits`}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <i key={i} className={p(i < pin.length && 'f')} />
        ))}
      </div>
      <div className={p('ob-pad')}>
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((n, i) =>
          n ? (
            <button key={i} type="button" aria-label={n === '⌫' ? 'Delete' : n} disabled={busy} onClick={() => press(n)}>
              {n}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
      <small className={p(said ? 'ob-warn' : 'ob-note')} role={said ? 'alert' : undefined}>
        {said ?? 'Use the number keys too. The PIN works only on this computer'}
      </small>
    </div>
  );
}
