import { useSyncExternalStore } from 'react';

/** What a new agent starts from: words already typed, a written-up job, or one of the first screen's jobs. */
export interface NewAgentFrom {
  desc?: string;
  template?: string;
  job?: string;
}

let now: (NewAgentFrom & { seq: number }) | null = null;
let seq = 0;
const heard = new Set<() => void>();
const tell = (): void => heard.forEach((h) => h());

/** New Agent is one dialog over the desktop, opened from anywhere. */
export function openNewAgent(from: NewAgentFrom = {}): void {
  now = { ...from, seq: ++seq };
  tell();
}
export function closeNewAgent(): void {
  now = null;
  tell();
}
export const useNewAgent = (): (NewAgentFrom & { seq: number }) | null =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => now,
  );
