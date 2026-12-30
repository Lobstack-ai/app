/**
 * Node versions this daemon cannot run on.
 *
 * Node 24.19.0 made `node::ObjectWrap` remove a cleanup hook in its
 * destructor (nodejs/node#63642) without allowing for the destructor running
 * outside any JavaScript context -- which is exactly where a garbage
 * collection started from a timer runs it. better-sqlite3's Database and
 * Statement are ObjectWraps, so the first collection after a database is let
 * go of aborts the whole process:
 *
 *   node::RemoveEnvironmentCleanupHook ... src/api/hooks.cc:142
 *   Assertion failed: (env) != nullptr          (exit 134)
 *
 * Deleting a workspace is the one moment this daemon lets go of a database,
 * so on those versions deleting a workspace killed the daemon a moment later.
 * Node 24.22.0 fixed it (hooks are found through a registry, not the current
 * context). No ordering on our side can avoid it: a closed database still
 * gets collected. The app's own Node is 22 (release.yml), which never had the
 * change; this is for running the daemon on a Node of your own.
 */
export function brokenNodeReason(version: string = process.versions.node): string | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m) return null;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  if (major === 24 && minor >= 19 && minor <= 21) {
    return (
      `Node ${version} stops this app without warning when it closes a database, ` +
      'which deleting a workspace does (a bug in Node 24.19 to 24.21, fixed in 24.22). ' +
      'Use Node 24.22 or later, or Node 22.'
    );
  }
  return null;
}
