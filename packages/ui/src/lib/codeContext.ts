import type { AppState } from '../state/store.js';
import { canvasState } from './canvasState.js';

/*
 * Which repository's code "the code" means from where the person is.
 *
 * In a conversation, the repository its bot works in, with that
 * conversation's branch; anywhere else, nothing -- and the Canvas button
 * opens the canvas on its empty tab instead, which offers every repository.
 */

export function codeContext(state: Pick<AppState, 'view' | 'thread' | 'bots' | 'repos'>): { repoId: string; threadId: string | null } | null {
  // Optional all the way down: the menu's command runner is handed a store
  // snapshot that may predate the bootstrap.
  const thread = state.view?.kind === 'thread' ? state.thread : null;
  if (!thread) return null;
  const bot = state.bots?.find((b) => b.id === thread.botId);
  const repo = bot?.repoId ? state.repos?.find((r) => r.id === bot.repoId) : undefined;
  return repo ? { repoId: repo.id, threadId: thread.id } : null;
}

/** The code of the conversation on screen, in the canvas. False when there is none. */
export function openCodeHere(state: Pick<AppState, 'view' | 'thread' | 'bots' | 'repos'>): boolean {
  const here = codeContext(state);
  if (!here) return false;
  canvasState.openCode(here.repoId, { threadId: here.threadId });
  return true;
}

/**
 * The Canvas button, its shortcut and View › Canvas: away when it is
 * showing, back when it was put away, and when there is nothing in it, the
 * code of this conversation's repository or the empty tab.
 */
export function toggleCanvas(state: Pick<AppState, 'view' | 'thread' | 'bots' | 'repos'>): void {
  canvasState.toggle(() => {
    if (!openCodeHere(state)) canvasState.openBlank();
  });
}
