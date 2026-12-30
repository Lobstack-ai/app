import { useEffect, useRef } from 'react';

/** Closes a panel when the person presses anywhere else. */
export function useAway(onClose: () => void): { current: HTMLDivElement | null } {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest?.('[aria-expanded="true"], #tbmenu, #pin')) close.current();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, []);
  return box;
}
