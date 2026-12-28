/** Ask About This: draw a box around anything on the screen. Opened by Ctrl Shift A, the menus, and "Something on My Screen". */
export interface AskAboutAsk {
  /** Who it is for: then the picture goes straight to their message box. */
  to?: string;
  give?: (picture: File) => void;
  /** Start with this already picked, like a window. */
  el?: Element;
  /** Start on Recording rather than Picture. */
  record?: boolean;
}
let ask: AskAboutAsk | null = null;
const heard = new Set<() => void>();
const set = (next: AskAboutAsk | null): void => {
  ask = next;
  heard.forEach((h) => h());
};
export const askAbout = {
  open: (a: AskAboutAsk = {}): void => {
    if (!ask) set(a);
  },
  close: (): void => set(null),
  now: (): AskAboutAsk | null => ask,
  hear: (h: () => void): (() => void) => {
    heard.add(h);
    return () => heard.delete(h);
  },
};
