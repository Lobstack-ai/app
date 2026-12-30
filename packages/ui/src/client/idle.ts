import { useEffect, useRef } from 'react';

/**
 * A cloud computer costs money while anything is connected to it, and an open
 * tab asks for small things by itself (a widget, the icons), which the front
 * door cannot tell from a person. So the tab decides: when nobody has touched
 * it for a while and no agent is at work, it lets go and shows "Asleep".
 * Found on the first real one, which a forgotten tab kept awake (2026-12-30).
 */
export const IDLE_MS = 5 * 60_000;
const LOOK_MS = 15_000;
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

/** Only a Lobstack Cloud computer: anyone else's server is theirs to keep on. */
export function restsWhenIdle(url: string): boolean {
  return URL.canParse(url) && new URL(url).protocol === 'wss:' && new URL(url).hostname.endsWith('.lobstack.cloud');
}

/** Calls `rest` once nobody has touched the page for `IDLE_MS` and nothing is `busy`. Returns how to stop. */
export function watchIdle(o: { busy: () => boolean; rest: () => void; on?: EventTarget; now?: () => number }): () => void {
  const on = o.on ?? globalThis;
  const now = o.now ?? Date.now;
  let last = now();
  const touched = (): void => void (last = now());
  for (const t of TOUCHES) on.addEventListener(t, touched, { capture: true, passive: true });
  const look = setInterval(() => {
    /* What an agent just finished is there to be read: the time starts when it stops. */
    if (o.busy()) return touched();
    if (now() - last >= IDLE_MS) o.rest();
  }, LOOK_MS);
  return () => {
    clearInterval(look);
    for (const t of TOUCHES) on.removeEventListener(t, touched, { capture: true });
  };
}

export function useIdleRest(transport: { url: string; rest?: () => void }, open: boolean, busy: boolean): void {
  const at = useRef(busy);
  at.current = busy;
  useEffect(() => {
    if (!open || !transport.rest || !restsWhenIdle(transport.url)) return undefined;
    return watchIdle({ busy: () => at.current, rest: () => transport.rest!() });
  }, [transport, open]);
}
