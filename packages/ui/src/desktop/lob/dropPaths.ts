import { fillComposer } from '../../lib/composerFill.js';

export const askAbout = (files: readonly string[]): string => `Have a look at ${files.length === 1 ? 'this file' : 'these files'}:\n${files.join('\n')}\n`;

/** Files of this computer let go over a conversation: named in its message box, after what is written there. The agent reads them where they are. */
export function dropPaths(over: Element, paths: readonly string[]): void {
  const had = over.querySelector('textarea')?.value.trim();
  fillComposer(`${had ? `${had}\n` : ''}${askAbout(paths)}`);
}
