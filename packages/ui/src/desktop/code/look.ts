import { useSyncExternalStore } from 'react';

/** How Lobstack Code looks and is laid out on this computer. */
export interface Look {
  theme: 'lobstack' | 'midnight' | 'paper' | 'contrast';
  fs: number;
  dense: boolean;
  agentPos: 'left' | 'right' | 'hidden';
  sidePos: 'left' | 'right';
  act: 'side' | 'hidden';
  mini: boolean;
  crumbs: boolean;
  tab: 2 | 4;
  mode: 'Agent' | 'Ask' | 'Plan';
  /** Open the Welcome page first. */
  welcome: boolean;
  side: boolean;
  panel: boolean;
  sideW: number;
  chatW: number;
  panelH: number;
}
export const WIDTHS = { sideW: 252, chatW: 360, panelH: 220 } as const;
const FIRST: Look = { theme: 'lobstack', fs: 13, dense: false, agentPos: 'right', sidePos: 'left', act: 'side', mini: true, crumbs: true, tab: 2, mode: 'Agent', welcome: true, side: true, panel: true, ...WIDTHS };
const KEY = 'lobstack.code.look';
const heard = new Set<() => void>();
let look: Look = ((): Look => {
  try {
    return { ...FIRST, ...(JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Partial<Look>) };
  } catch {
    return FIRST;
  }
})();
export function setLook(part: Partial<Look>): void {
  look = { ...look, ...part };
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(look));
  } catch {
    // Kept for as long as the window.
  }
  heard.forEach((h) => h());
}
export const lookNow = (): Look => look;
export const useLook = (): Look =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    lookNow,
    lookNow,
  );
export const lineHeight = (l: Pick<Look, 'fs' | 'dense'>): number => Math.round(l.fs * (l.dense ? 1.45 : 1.6));
