/** The plan sheet: what was asked for, laid out as steps before anything starts. */
let job: string | null = null;
let back: ((words: string) => void) | null = null;
const heard = new Set<() => void>();
const set = (next: string | null): void => {
  job = next;
  heard.forEach((h) => h());
};
export const plan = {
  /** `onClose` gets the words back when it was closed without starting. */
  open: (words: string, onClose?: (words: string) => void): void => {
    back = onClose ?? null;
    set(words);
  },
  close: (started: boolean): void => {
    const words = job;
    const give = back;
    back = null;
    set(null);
    if (!started && words) give?.(words);
  },
  now: (): string | null => job,
  hear: (h: () => void): (() => void) => {
    heard.add(h);
    return () => heard.delete(h);
  },
};
