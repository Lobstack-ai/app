/**
 * What the desktop's workspaces do to work (core space.ts): which one a
 * conversation belongs to, and what it holds an agent to. Only ever stricter
 * than the agent's own settings.
 */
import { homeSpaceOf, MAIN_SPACE, type Id, type Space, type SpacesState, type SpaceView } from '@harness/core';
import type { Store } from '@harness/store';

export const viewOf = (store: Store, space: Space): SpaceView => ({ ...space, spentUsd: store.spaces.spentUsd(space.id) });

export function spacesState(store: Store): SpacesState {
  const all = store.spaces.list().map((s) => viewOf(store, s));
  return {
    spaces: all.filter((s) => !s.closedAt),
    closed: all.filter((s) => s.closedAt).sort((a, b) => b.closedAt!.localeCompare(a.closedAt!)),
    threads: store.spaces.threads(),
  };
}

/** The workspace this conversation's work counts in: the one it was started in, open or closed, else its agent's. */
export function spaceFor(store: Store, threadId: Id, botId: Id): SpaceView {
  const id = store.spaces.of(threadId) ?? homeSpaceOf(botId, store.spaces.list().filter((s) => !s.closedAt));
  return viewOf(store, store.spaces.get(id) ?? store.spaces.get(MAIN_SPACE)!);
}
