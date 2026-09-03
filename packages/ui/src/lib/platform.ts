/**
 * The platform seam.
 *
 * This is the only file in the UI that knows a desktop shell might exist, and
 * it deliberately does not import a Tauri package. That keeps two promises the
 * plan makes:
 *
 *  - The UI runs unchanged in a plain browser (`pnpm ui`), which is how it is
 *    developed, tested and screenshotted.
 *  - Swapping Tauri for Electron is a change to this file, not to the app. The
 *    escape hatch in the README is only credible if it stays this small.
 *
 * It also carries the Phase 3 story: when the daemon moves into a container,
 * the shell reports a different URL here and nothing else in the client
 * changes, because the client only ever speaks the protocol.
 */

/** Tauri v2 injects this on the window inside the shell. Absent in a browser. */
interface TauriInternals {
  invoke?: (cmd: string, args?: unknown) => Promise<unknown>;
}

function internals(): TauriInternals | null {
  const w = globalThis as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

export function isDesktopShell(): boolean {
  return typeof internals()?.invoke === 'function';
}

/**
 * Ask the shell where the daemon is.
 *
 * Returns null in a browser, or when the shell answers with something
 * unusable — the caller then falls back to the ordinary resolution order
 * (query param, build-time env, local default), so a broken or future shell
 * degrades to "assume localhost" rather than to a blank window.
 */
export async function daemonUrlFromShell(): Promise<string | null> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    const info = (await invoke('daemon_info')) as { url?: unknown } | null;
    const url = info && typeof info.url === 'string' ? info.url : null;
    return url && /^wss?:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}
