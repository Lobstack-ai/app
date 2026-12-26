import type { Actions } from '../../state/app.js';

/** What the search box starts with. Kept while LobstackOS is open, so it comes back ready to type over. */
let words = '';
let seq = 0;
export const searchWords = (): { words: string; seq: number } => ({ words, seq });
export const keepWords = (w: string): void => {
  words = w;
};
export function openSearch(actions: Actions, q?: string): void {
  if (q !== undefined) {
    words = q;
    seq += 1;
  }
  actions.store.setPalette(true);
}
