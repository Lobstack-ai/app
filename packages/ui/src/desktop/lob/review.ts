/** The Review window: which conversation's changes it shows. */
let threadId: string | null = null;
const heard = new Set<() => void>();
const set = (id: string | null): void => {
  threadId = id;
  heard.forEach((h) => h());
};
export const review = {
  open: (id: string): void => set(id),
  close: (): void => set(null),
  now: (): string | null => threadId,
  hear: (h: () => void): (() => void) => {
    heard.add(h);
    return () => heard.delete(h);
  },
};
