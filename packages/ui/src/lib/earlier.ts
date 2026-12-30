import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/**
 * Reading further up a long conversation. What you were looking at stays where
 * it is: the older part goes in above it, and the list is moved down by as much.
 *
 * `first` is the oldest message on the page: when it changes, the older part is in.
 */
export function useEarlier(box: RefObject<HTMLElement | null>, first: string | undefined, read: () => Promise<unknown>): { busy: boolean; show: () => void } {
  const [busy, setBusy] = useState(false);
  const below = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && below.current !== null) el.scrollTop = el.scrollHeight - below.current;
    below.current = null;
  }, [box, first]);
  const show = (): void => {
    if (busy) return;
    const el = box.current;
    below.current = el ? el.scrollHeight - el.scrollTop : null;
    setBusy(true);
    void read().finally(() => setBusy(false));
  };
  return { busy, show };
}
