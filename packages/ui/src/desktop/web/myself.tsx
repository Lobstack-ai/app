import { useCallback, useState } from 'react';
import { useActions } from '../../state/app.js';
import { G, p } from '../p.js';
import { PinAsk, type PinQuestion } from '../PinAsk.js';

export const FACE = 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M9 10v1M15 10v1M9 15c1.8 1.4 4.2 1.4 6 0';

/**
 * Something only the person may do: look at a password, or have one typed.
 * The service says when it wants the PIN. It asks once a minute at most, and
 * not at all on a computer whose lock screen has none.
 */
export function useMyself(): { prove: (title: string, sub: string, run: (pin: string | undefined) => Promise<void>) => void; sheet: JSX.Element | null } {
  const actions = useActions();
  const [ask, setAsk] = useState<PinQuestion | null>(null);
  const prove = useCallback(
    (title: string, sub: string, run: (pin: string | undefined) => Promise<void>): void => {
      void run(undefined).catch((err: unknown) => {
        const said = err instanceof Error ? err.message : String(err);
        if (!/your PIN first/.test(said)) return actions.store.toast('warn', said);
        setAsk({ icon: <span className={p('pw-ic')}><G i="key" s={16} /></span>, title, sub, run: (pin) => run(pin).then(() => actions.store.toast('info', 'Confirmed with your PIN')) });
      });
    },
    [actions],
  );
  return { prove, sheet: ask ? <PinAsk ask={ask} onClose={() => setAsk(null)} /> : null };
}

/** Copied, and gone from the clipboard in half a minute unless something else was copied since. */
export async function copySecret(text: string, copy: (t: string) => Promise<boolean>): Promise<boolean> {
  if (!(await copy(text))) return false;
  setTimeout(() => {
    const read = navigator.clipboard?.readText?.() ?? Promise.reject(new Error('none'));
    void read.then((now) => now === text, () => true).then((still) => (still ? navigator.clipboard?.writeText?.('') : undefined)).catch(() => undefined);
  }, 30_000);
  return true;
}
