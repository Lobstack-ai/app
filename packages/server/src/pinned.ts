import type { RpcDeps } from './rpc.js';

/** What belongs to one workspace. */
const OF_WORKSPACE = ['store', 'bus', 'orchestrator', 'dispatcher', 'connectors', 'repos', 'workspaceDir', 'scheduler', 'jobs', 'taste', 'improvements', 'review', 'autonomy', 'desktop'] as const satisfies ReadonlyArray<keyof RpcDeps>;
const unpinned = new WeakMap<RpcDeps, RpcDeps>();
/**
 * A call stays in the workspace it was made in, however long it takes.
 *
 * The daemon's own getters follow the workspace on screen. A call that waits
 * for a model, and goes on after somebody switched, would read and write the
 * other workspace: its conversations, its apps, its files.
 */
export function pinned(deps: RpcDeps): RpcDeps {
  if (!deps.workspaces) return deps;
  let own: PropertyDescriptorMap;
  try {
    own = Object.fromEntries(OF_WORKSPACE.map((k) => [k, { value: deps[k], enumerable: true }]));
  } catch {
    // The workspace on screen can't be opened. A call that needs it says why, and one that doesn't still works.
    return deps;
  }
  const here = Object.create(deps, own) as RpcDeps;
  unpinned.set(here, deps);
  return here;
}
/** The workspace on screen now, for a call that just switched it, and for news every window should hear. */
export const onScreen = (deps: RpcDeps): RpcDeps => unpinned.get(deps) ?? deps;
