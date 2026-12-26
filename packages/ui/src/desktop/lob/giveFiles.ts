import { queueComposerFill } from '../../lib/composerFill.js';

/** Files for the message box of the conversation that is opening, or open: a picture of the screen, a spreadsheet. */
let waiting: File[] = [];
const heard = new Set<() => void>();
export function giveFiles(files: readonly File[], words?: string): void {
  waiting = [...waiting, ...files];
  if (words !== undefined) queueComposerFill(words);
  heard.forEach((h) => h());
}
export function takeGiven(): File[] {
  const files = waiting;
  waiting = [];
  return files;
}
export const hearGiven = (h: () => void): (() => void) => {
  heard.add(h);
  return () => heard.delete(h);
};
