import { useEffect } from 'react';
import { writePrefs, useNotifyPrefs } from '../lib/notify.js';
import { kept } from './kept.js';
import { tell } from './tell.js';

/** Do Not Disturb for a while. `until` is a time, or 0 for until it is turned off. */
export const quietPrefs = kept('harness.quiet', { until: 0, minutes: 0 });
export const QUIET = [
  [60, '1 Hour'],
  [240, '4 Hours'],
  [0, 'Until I Stop'],
] as const;

export function quietFor(minutes: number, now = Date.now()): void {
  const until = minutes ? now + minutes * 60_000 : 0;
  quietPrefs.set({ until, minutes });
  tell(minutes ? `Quiet until ${new Date(until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}. Approvals still wait in Lobstack` : 'Quiet until you turn it off');
}
/** Ends it on time, also when the time passed while LobstackOS was closed. */
export function useQuietEnds(): void {
  const { on } = useNotifyPrefs();
  const { until } = quietPrefs.use();
  useEffect(() => {
    if (on) {
      if (quietPrefs.get().until) quietPrefs.set({ until: 0, minutes: 0 });
      return undefined;
    }
    if (!until) return undefined;
    const look = (): void => {
      if (Date.now() < until) return;
      writePrefs({ on: true });
      tell('Do not disturb is off again');
    };
    look();
    const t = setInterval(look, 5_000);
    return () => clearInterval(t);
  }, [on, until]);
}
