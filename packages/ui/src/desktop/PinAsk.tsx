import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useActions } from '../state/app.js';
import { readLock, useLock } from './machine.js';
import { p } from './p.js';
import { Btn, stage } from './parts.js';

/** Something that needs the person themself. Without a PIN it is one plain question. */
export interface PinQuestion {
  icon: ReactNode;
  title: string;
  sub: string;
  /** The button, when there is no PIN to type. */
  yes?: string;
  /** Throws, in words, when it didn't work: a wrong PIN stays here to try again. */
  run: (pin: string | undefined) => Promise<void>;
}

export function PinAsk({ ask, onClose }: { ask: PinQuestion; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const pinned = lock?.hasPin === true;
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!lock) void readLock(actions);
  }, [actions, lock]);
  // A wrong PIN turns the box back on: only then can it take the keyboard again.
  useEffect(() => {
    if (!busy) input.current?.focus();
  }, [pinned, busy]);
  const go = async (typed?: string): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await ask.run(typed);
      onClose();
    } catch (err) {
      setPin('');
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return createPortal(
    <div
      id="pin"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={p('pinbox')} role="dialog" aria-modal="true" aria-label={ask.title}>
        {ask.icon}
        <b style={{ fontSize: 15, marginTop: 12 }}>{ask.title}</b>
        <div className={p('muted')} style={{ margin: '4px 0 18px', maxWidth: 280, textAlign: 'center' }}>
          {ask.sub}
        </div>
        {pinned ? (
          <>
            <div className={p('dots')} id="pin-dots" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <i key={i} className={p(i < pin.length && 'on')} />
              ))}
            </div>
            <input
              ref={input}
              id="pin-in"
              type="password"
              inputMode="numeric"
              maxLength={6}
              aria-label="PIN"
              autoComplete="off"
              disabled={busy}
              value={pin}
              onChange={(e) => {
                const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                setPin(next);
                if (next.length === 6) void go(next);
              }}
            />
          </>
        ) : null}
        <div className={p('row g8')} style={{ marginTop: 18 }}>
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          {pinned ? null : (
            <Btn autoFocus disabled={busy} onClick={() => void go()}>
              {ask.yes ?? 'Yes'}
            </Btn>
          )}
        </div>
        {problem ? (
          <small className={p('errt')} style={{ marginTop: 12 }} role="alert">
            {problem}
          </small>
        ) : null}
      </div>
    </div>,
    stage(),
  );
}
