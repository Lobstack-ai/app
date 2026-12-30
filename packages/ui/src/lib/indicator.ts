import { useEffect, useLayoutEffect, useState } from 'react';

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * A sliding indicator for a row (or column) of choices.
 *
 * The pattern is microkit's sliding tabs (MIT,
 * https://microkit.co/components/sliding-content-tabs), re-done without its
 * animation library: one pseudo-element on the container, placed under the
 * `.is-on` child by four custom properties this hook measures. The CSS does the
 * moving, so it follows `--dur`/`--ease` and stops under reduced motion like
 * everything else.
 *
 * Until it has measured -- on the server, in a test, before the first layout --
 * the container has no `data-ind`, and the active child paints its own
 * background exactly as it always did. The first placement is made without a
 * transition (`data-ind="still"`) so the pill does not fly in from the corner.
 *
 * Pass what decides the active child (the current value), and put the returned
 * callback on the container as its `ref`.
 */
export function useSlidingIndicator<T extends HTMLElement>(active: unknown): (el: T | null) => void {
  const [el, setEl] = useState<T | null>(null);

  useIsoLayoutEffect(() => {
    if (!el) return undefined;
    let frame = 0;
    const measure = (): void => {
      const on = el.querySelector<HTMLElement>(':scope > .is-on');
      if (!on) {
        el.removeAttribute('data-ind');
        return;
      }
      el.style.setProperty('--ind-x', `${on.offsetLeft}px`);
      el.style.setProperty('--ind-y', `${on.offsetTop}px`);
      el.style.setProperty('--ind-w', `${on.offsetWidth}px`);
      el.style.setProperty('--ind-h', `${on.offsetHeight}px`);
      if (!el.hasAttribute('data-ind')) {
        el.setAttribute('data-ind', 'still');
        frame = globalThis.requestAnimationFrame(() => el.setAttribute('data-ind', 'ready'));
      }
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    for (const child of el.children) ro?.observe(child);
    return () => {
      globalThis.cancelAnimationFrame(frame);
      ro?.disconnect();
    };
  }, [el, active]);

  return setEl;
}
