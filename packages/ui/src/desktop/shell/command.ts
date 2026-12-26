import { useEffect, useRef } from 'react';

/** One switch for the desktop's commands (menus.ts): the bar, right-click, Start, the dock and the keys all go through it. */
let runner: ((cmd: string) => void) | null = null;
export const command = (cmd: string): void => runner?.(cmd);
export function useRunner(run: (cmd: string) => void): void {
  const now = useRef(run);
  now.current = run;
  useEffect(() => {
    const mine = (cmd: string): void => now.current(cmd);
    runner = mine;
    return () => {
      if (runner === mine) runner = null;
    };
  }, []);
}
