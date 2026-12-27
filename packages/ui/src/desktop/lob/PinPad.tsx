import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BotSigil } from '../../components/Sigil.js';
import { useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { useLock } from '../machine.js';
import { p } from '../p.js';
import { stage } from '../parts.js';

/** "Approve with PIN": six dots over everything, and the computer's own check beside it. */
export interface PinAsk {
  botId: string | null;
  title: string;
  note?: string;
  /** Null when it went through; else what to say, with the dots empty again. */
  go: (by: { pin?: string; device?: boolean }) => Promise<string | null>;
}
let ask: PinAsk | null = null;
const subs = new Set<() => void>();
const set = (next: PinAsk | null): void => {
  ask = next;
  subs.forEach((f) => f());
};
export const pinPad = { open: (a: PinAsk): void => set(a), close: (): void => set(null) };

export function PinPad(): JSX.Element | null {
  const now = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => ask,
  );
  return now ? <Pad key={now.title} ask={now} /> : null;
}

function Pad({ ask: a }: { ask: PinAsk }): JSX.Element {
  const state = useAppState();
  const lock = useLock();
  const bot = a.botId ? botById(state, a.botId) : undefined;
  const [pin, setPin] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const from = useRef(document.activeElement as HTMLElement | null);
  // A wrong PIN turns the box back on: only then can it take the keyboard again.
  useEffect(() => {
    if (!busy) field.current?.focus();
  }, [busy]);
  useEffect(() => {
    return () => from.current?.focus?.({ preventScroll: true });
  }, []);
  const go = async (by: { pin?: string; device?: boolean }): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setSaid(by.device ? `Looking…` : null);
    const wrong = await a.go(by);
    if (wrong === null) return pinPad.close();
    setBusy(false);
    setSaid(wrong);
    setPin('');
  };
  return createPortal(
    <div
      id="pin"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          field.current?.focus();
        }
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        pinPad.close();
      }}
    >
      <div className={p('pinbox typing-rel typing')} role="dialog" aria-modal="true" aria-label="Approve payment">
        {bot ? <BotSigil id={bot.id} name={bot.name} size={44} /> : null}
        <b className="lob-pin-t">{a.title}</b>
        <div className={p('muted')} style={{ margin: '4px 0 18px', textAlign: 'center' }}>
          {a.note ?? 'Enter your PIN to approve'}
        </div>
        <div className={p('dots')} id="pin-dots">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <i key={i} className={p(i < pin.length && 'on')} />
          ))}
        </div>
        <input
          ref={field}
          id="pin-in"
          type="password"
          inputMode="numeric"
          maxLength={6}
          aria-label="PIN"
          autoComplete="off"
          value={pin}
          disabled={busy}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, '');
            setPin(next);
            if (next.length === 6) void go({ pin: next });
          }}
        />
        <div className={p('row g8')} style={{ marginTop: 18 }}>
          <button type="button" className={p('btn ghost')} onClick={pinPad.close}>
            Cancel
          </button>
          {lock?.deviceCheck ? (
            <button type="button" className={p('btn')} disabled={busy} onClick={() => void go({ device: true })}>
              Use {lock.deviceCheck}
            </button>
          ) : null}
        </div>
        <small style={{ marginTop: 12 }} role={said ? 'alert' : undefined}>
          {said ?? 'The PIN you unlock this computer with'}
        </small>
      </div>
    </div>,
    stage(),
  );
}
