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

import { socketAuth } from '../client/connection.js';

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
 * Does this window look like a shell, whether or not the bridge has arrived?
 *
 * The shell serves the packaged UI from its own origin, and that is true from
 * the first byte of the document -- unlike `__TAURI_INTERNALS__`, which is
 * injected by a separate init script. So this answers "am I in a shell" even in
 * the window between the page parsing and the bridge existing.
 */
function looksLikeShell(): boolean {
  const loc = globalThis.location;
  if (!loc) return false;
  return loc.protocol === 'tauri:' || loc.hostname === 'tauri.localhost';
}

/** How long to wait for the shell's bridge before giving up on it. */
const BRIDGE_TIMEOUT_MS = 3000;
const BRIDGE_POLL_MS = 25;

/**
 * Wait for the shell's bridge, but only if we are plainly inside a shell.
 *
 * `__TAURI_INTERNALS__` is injected by an init script, and the UI is an ES
 * module with a top-level await -- so whether the bridge exists when this
 * module evaluates is a race, not a guarantee. Losing that race used to mean
 * falling through to the browser resolution order and connecting to the
 * window's own origin, which in a shell is not a daemon at all.
 *
 * In a real browser `looksLikeShell()` is false and this returns immediately,
 * so nothing waits for a bridge that is never coming.
 */
export async function waitForBridge(): Promise<TauriInternals | null> {
  if (isDesktopShell()) return internals();
  if (!looksLikeShell()) return null;

  const deadline = Date.now() + BRIDGE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, BRIDGE_POLL_MS));
    if (isDesktopShell()) return internals();
  }
  return null;
}

/**
 * Ask the shell where the daemon is.
 *
 * Returns null in a browser, or when the shell answers with something
 * unusable — the caller then falls back to the ordinary resolution order
 * (query param, build-time env, local default), so a broken or future shell
 * degrades to "assume localhost" rather than to a blank window.
 */
export async function daemonUrlFromShell(): Promise<{ url: string; token: string | null } | null> {
  const info = await shellDaemonInfo();
  return info ? { url: info.url, token: info.token } : null;
}

export interface ShellDaemonInfo {
  url: string;
  /**
   * The socket's token: the one the shell made for the daemon it started
   * this launch, or the stored remote token. Null when it attached to a daemon
   * somebody else started (`pnpm dev`), which runs in development mode.
   */
  token: string | null;
  /** Where the daemon writes its log. Null outside the desktop shell. */
  logDir: string | null;
  /** The tail of what the daemon printed, when it printed anything. */
  lastOutput: string | null;
}

/**
 * What the desktop shell knows about the daemon it started.
 *
 * The log directory matters in exactly the case where nothing else works: the
 * daemon never came up, so there is no socket to ask and no bootstrap to read,
 * and the window would otherwise say "can't reach the daemon" and stop. The
 * shell can still answer, because it computed the path before it tried to
 * spawn anything.
 */
export async function shellDaemonInfo(): Promise<ShellDaemonInfo | null> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    const info = (await invoke('daemon_info')) as
      | { url?: unknown; token?: unknown; log_dir?: unknown; last_output?: unknown }
      | null;
    const url = info && typeof info.url === 'string' ? info.url : null;
    if (!url || !/^wss?:\/\//.test(url)) return null;
    return {
      url,
      token: info && typeof info.token === 'string' && info.token ? info.token : null,
      logDir: info && typeof info.log_dir === 'string' ? info.log_dir : null,
      lastOutput: info && typeof info.last_output === 'string' ? info.last_output : null,
    };
  } catch {
    return null;
  }
}

/* ================================================================ *
 *  Where the daemon runs
 * ================================================================ */

/**
 * Where this app is pointed, as the Settings screen needs it.
 *
 * `url` is null when this machine runs its own daemon, which is the default and
 * is not a problem to be reported. The token is deliberately NOT here: the
 * screen has to say whether one is stored, and has no use for its value.
 */
export interface RemoteDaemon {
  url: string | null;
  hasToken: boolean;
}

export async function shellRemoteDaemon(): Promise<RemoteDaemon | null> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    const info = (await invoke('remote_daemon')) as
      | { url?: unknown; has_token?: unknown }
      | null;
    return {
      url: info && typeof info.url === 'string' ? info.url : null,
      hasToken: Boolean(info && info.has_token),
    };
  } catch {
    return null;
  }
}

export async function shellSetRemoteDaemon(url: string, token: string): Promise<void> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') {
    throw new Error('Only the desktop app can connect to another Lobstack server.');
  }
  await invoke('set_remote_daemon', { url, token });
}

export async function shellClearRemoteDaemon(): Promise<void> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') {
    throw new Error('Only the desktop app can connect to another Lobstack server.');
  }
  await invoke('clear_remote_daemon');
}

/**
 * Bring the app's window to the front: un-minimise, show, focus.
 *
 * For the moment a sign-in finishes in the browser. The person is looking at
 * a browser tab that says "you can close this", and the app they came from is
 * behind it -- the one thing left to do is bring it back, so they see it
 * connected rather than having to go and find it. A no-op outside the shell:
 * a browser tab cannot (and should not) pull itself in front of another.
 */
export async function focusMainWindow(): Promise<void> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return;
  await invoke('focus_main_window').catch(() => undefined);
}

/**
 * The number on the dock or taskbar icon (UX 19): how many things wait on you.
 * Zero clears it. Tauri's window API (2.1+): macOS and Linux show the count;
 * Windows has no count badge (it would need an overlay icon) and refuses,
 * which is ignored. A no-op in a browser.
 */
export async function setDockBadge(count: number): Promise<void> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return;
  await invoke('plugin:window|set_badge_count', { label: 'main', value: count > 0 ? count : null }).catch(() => undefined);
}

/** How long to give a daemon to answer before calling it unreachable. */
const PROBE_TIMEOUT_MS = 6000;

/**
 * Prove a daemon is there and will accept this token, BEFORE it is saved.
 *
 * WHY THIS IS HERE AND NOT IN THE SHELL. The shell could open a TCP connection
 * -- `port_is_open` already does -- and that proves something is listening,
 * which is exactly the check that lets a typo'd port be saved and then fail at
 * every launch afterwards. The thing worth proving is "a socket at this address
 * admits this token", and the only honest test of that is opening one. The
 * client can; Rust would need a WebSocket stack to.
 *
 * TWO STEPS, BECAUSE THEY FAIL DIFFERENTLY and a person can only fix what they
 * are told:
 *
 *   1. `GET /healthz` over HTTP. A failure here is the address -- wrong host,
 *      wrong port, nothing running, no route to it. The token is irrelevant and
 *      saying "bad token" would send somebody to check the wrong thing.
 *   2. Open the socket with the token. A failure here, given step one passed,
 *      is the token or the origin: `verifyClient` answers 401 for a missing or
 *      wrong token and 403 for an origin it does not know.
 *
 * A browser WebSocket cannot read the HTTP status of a failed handshake -- it
 * gets an error event and nothing else -- which is the other reason step one
 * exists. Without it, every failure would be one indistinguishable "could not
 * connect".
 */
export async function probeDaemon(
  url: string,
  token: string,
): Promise<{ ok: true; version: string | null } | { ok: false; error: string }> {
  const trimmed = url.trim();
  if (!/^wss?:\/\//.test(trimmed)) {
    return { ok: false, error: 'The address has to start with ws:// or wss://.' };
  }
  if (!token.trim()) {
    return { ok: false, error: 'A Lobstack server on another computer needs its token.' };
  }

  let httpBase: string;
  try {
    const u = new URL(trimmed);
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
    u.search = '';
    httpBase = u.toString().replace(/\/$/, '');
  } catch {
    return { ok: false, error: `"${trimmed}" is not a URL.` };
  }

  /* Step one: is anything there? */
  let version: string | null = null;
  try {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    const res = await fetch(`${httpBase}/healthz`, { signal: controller.signal });
    globalThis.clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, error: `${httpBase} answered ${res.status}, which is not a Lobstack server.` };
    }
    const body = (await res.json()) as { version?: unknown };
    version = typeof body.version === 'string' ? body.version : null;
  } catch {
    return {
      ok: false,
      error: `Nothing answered at ${httpBase}. Check the address, and that Lobstack there was started with --host.`,
    };
  }

  /*
   * Step two: will it let us in? The token goes in the subprotocol header,
   * and a daemon older than that (which reads only `?token=`) gets a second
   * try with it in the URL -- the same fallback `Connection` makes.
   */
  let admitted = await openWith(socketAuth(trimmed, token.trim()));
  if (!admitted) admitted = await openWith(socketAuth(trimmed, token.trim(), true));

  if (!admitted) {
    return {
      ok: false,
      error: `${httpBase} is running, but it refused this token. Check the token it printed on startup.`,
    };
  }
  return { ok: true, version };
}

/** Does a socket with these credentials open? Settles once, on the first answer. */
function openWith(auth: { url: string; protocols: string[] }): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let socket: WebSocket;
    try {
      socket = new WebSocket(auth.url, auth.protocols);
    } catch {
      finish(false);
      return;
    }
    const timer = globalThis.setTimeout(() => {
      finish(false);
      socket.close();
    }, PROBE_TIMEOUT_MS);
    socket.onopen = () => {
      globalThis.clearTimeout(timer);
      /*
       * Opened is the whole answer. `finish` BEFORE `close`, deliberately:
       * closing fires `onclose`, which resolves false, and relying on
       * `close()` not dispatching synchronously would make the result depend on
       * event-loop timing. The `settled` latch makes the order decide instead.
       */
      finish(true);
      socket.close();
    };
    socket.onerror = () => {
      globalThis.clearTimeout(timer);
      finish(false);
    };
    socket.onclose = () => {
      globalThis.clearTimeout(timer);
      finish(false);
    };
  });
}

/**
 * What kind of update story does this window have?
 *
 * Three answers, not two, because "no button" and "a button that cannot work"
 * are different situations and only one of them is worth explaining:
 *
 *  - `browser` — a plain tab. There is no app here to replace, so there is
 *    nothing to say and Settings shows nothing.
 *  - `unconfigured` — the desktop shell, built without the release secrets.
 *    The endpoint and the public key are written by
 *    `scripts/configure-updater.mjs` at release time, so this is every local
 *    build and every release cut before those secrets existed. Saying so is
 *    the whole point: an update control that silently does nothing teaches
 *    people to distrust the one that eventually matters.
 *  - `ready` — the shell, with somewhere to ask and a key to verify with.
 */
export type UpdateChannel = 'browser' | 'unconfigured' | 'ready';

/**
 * Was this build code-signed by the operating system's rules?
 *
 * Baked in at build time: `scripts/configure-signing.mjs` writes
 * `VITE_CODE_SIGNED` for the release build to read, because only the build
 * knows whether a certificate was there. Anything else -- a local build, a
 * release cut before the certificates exist -- is `unsigned`, which is true of
 * it. `not-applicable` is Linux, where nothing refuses an unsigned package.
 *
 * The point is that the app can say so itself. Without this, the only signal
 * a person gets is SmartScreen or Gatekeeper, which reads as "this is unsafe"
 * rather than "this has not been through a certificate authority yet".
 */
export type CodeSigning = 'signed' | 'unsigned' | 'not-applicable';

export function codeSigning(flag: unknown = import.meta.env?.VITE_CODE_SIGNED): CodeSigning {
  if (flag === 'true') return 'signed';
  if (flag === 'n/a') return 'not-applicable';
  return 'unsigned';
}

/**
 * Ask the shell which of the three it is.
 *
 * Through `waitForBridge` rather than `internals()` directly: the bridge is
 * injected by a separate init script, so reading it the instant a component
 * mounts is a race. Losing that race used to answer `browser` inside a real
 * shell, which hid the section on exactly the builds it was written for.
 */
export async function updateChannel(): Promise<UpdateChannel> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') return 'browser';
  try {
    return (await invoke('update_channel')) === true ? 'ready' : 'unconfigured';
  } catch {
    // A shell that does not know the command is a shell that cannot have a
    // channel. Report the honest state rather than the flattering one.
    return 'unconfigured';
  }
}

export type UpdateState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'available'; version: string }
  | { kind: 'downloading' }
  | { kind: 'installing' }
  | { kind: 'restart' }
  /** `phase` is what was being attempted, so the copy can say which failed. */
  | { kind: 'failed'; phase: 'checking' | 'downloading' | 'installing'; message: string };

/**
 * Turn whatever the plugin threw into something a person can act on.
 *
 * The updater's errors arrive as plain strings as often as `Error`s, and two of
 * them are routinely mistaken for bugs in the app. Both are translated; the
 * original text is kept, because a message a user cannot paste into an issue is
 * only half a message.
 */
function describeUpdateError(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err)).trim();
  if (raw === '') return 'the updater failed without saying why';
  if (/plugin .*updater.* not found|not allowed|forbidden/i.test(raw)) {
    return `this build has no updater to ask (${raw})`;
  }
  if (/signature|verif/i.test(raw)) {
    return `the download did not match its signature and was refused (${raw})`;
  }
  return raw;
}

/**
 * Check, download, install.
 *
 * The plugin is reached through its JS binding, which only exists inside the
 * shell -- hence the dynamic import and the honest failure outside it. Nothing
 * happens without the user pressing something: an app that installs a new
 * version of itself while somebody is mid-approval is not being helpful.
 *
 * Every exit reports a state. The one thing this must never do is finish
 * quietly, which is what a "Check for updates" button that appears to do
 * nothing actually is.
 */
/**
 * Is there a newer version? Ask, and do nothing else.
 *
 * `runUpdate` is check-download-install in one flow, which is right for a
 * button somebody pressed and wrong for a background poll: a check that
 * downloads 90MB because it happened to run at launch is not a check. This
 * asks and returns.
 *
 * `null` means "nothing newer", and so does every failure. A background poll
 * that cannot reach the internet is the normal state of a laptop on a train,
 * and it is not something to put in front of anybody -- the Settings button is
 * still there, still says what went wrong, and is still the surface for
 * someone who actively wants to know.
 */
export async function checkForUpdate(): Promise<{ version: string; notes?: string } | null> {
  if (!isDesktopShell()) return null;
  try {
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) return null;
    const notes = typeof update.body === 'string' ? update.body.trim() : '';
    return notes ? { version: update.version, notes } : { version: update.version };
  } catch {
    return null;
  }
}

export async function runUpdate(
  onState: (state: UpdateState) => void,
): Promise<void> {
  if (!isDesktopShell()) {
    onState({
      kind: 'failed',
      phase: 'checking',
      message: 'updates are only available in the desktop app',
    });
    return;
  }

  // Carried so a failure can say which part of the job it was doing. The same
  // catch covers all three, and "could not check" on a failed install is a lie.
  let phase: 'checking' | 'downloading' | 'installing' = 'checking';
  try {
    onState({ kind: 'checking' });
    // Imported lazily: the binding only works inside the shell, and a browser
    // tab should not pay for it on load.
    const { check } = await import('@tauri-apps/plugin-updater');
    const update = await check();
    if (!update) {
      onState({ kind: 'current' });
      return;
    }
    onState({ kind: 'available', version: update.version });

    /*
     * Download and install are two calls, not `downloadAndInstall`, because
     * something has to happen in between them.
     *
     * `install()` on Windows hands the NSIS installer to `ShellExecuteW` and
     * then calls `std::process::exit(0)`, which runs no destructor and never
     * reaches the shell's `RunEvent::Exit`. That is the only place the daemon
     * was ever stopped -- so the daemon was still running, with
     * `better_sqlite3.node` mapped into it, when NSIS started overwriting the
     * install directory. The installer stopped on "Error opening file for
     * writing", where Abort loses the update and Ignore installs an app with
     * no SQLite binding. No Windows update had ever succeeded.
     *
     * The gap between these two calls is the one moment where stopping the
     * daemon costs nothing: the update is already on disk, and nothing has
     * exited yet. Before the download it would sit dead for the length of a
     * transfer that might still fail.
     *
     * The window loses its connection to the daemon here and does not get it
     * back -- which is correct, because the next thing that happens is the
     * process exiting. `installing` is already on screen.
     */
    phase = 'downloading';
    onState({ kind: 'downloading' });
    await update.download();

    phase = 'installing';
    onState({ kind: 'installing' });
    await stopDaemonForUpdate();
    await update.install();

    onState({ kind: 'restart' });
  } catch (err) {
    onState({ kind: 'failed', phase, message: describeUpdateError(err) });
  }
}

/**
 * Ask the shell to stop the daemon before the installer runs.
 *
 * Best-effort on purpose. A shell too old to know the command, or one that
 * fails to stop the daemon, must not turn a working update into a failed one:
 * the job object in `tie_to_this_process` still makes the operating system kill
 * the daemon when this process exits, and the installer's own retry is still
 * there. Refusing to install because the tidy path was unavailable would be
 * strictly worse than what this replaced.
 */
async function stopDaemonForUpdate(): Promise<void> {
  try {
    const invoke = (await waitForBridge())?.invoke;
    if (typeof invoke === 'function') await invoke('stop_daemon_for_update');
  } catch {
    // Reported by the installer if it turns out to matter.
  }
}

/**
 * "Restart Lobstack" on the screen a failed start shows: the shell stops the
 * background service it started and starts it again (`restart_daemon` in the
 * shell). `ok`: something is listening now -- the window then reloads, to
 * read the new socket token. Otherwise the shell's own sentence, or one of
 * ours when there is no shell (a browser tab has nothing to restart).
 */
export async function restartDaemon(): Promise<{ ok: true } | { ok: false; message: string }> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') return { ok: false, message: 'Only the desktop app can restart Lobstack. Start it again from where you started it.' };
  try {
    const up = (await invoke('restart_daemon')) === true;
    return up ? { ok: true } : { ok: false, message: 'Lobstack still didn’t start. Copy details and send a report, and we will look.' };
  } catch (err) {
    const said = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
    return { ok: false, message: said || 'Lobstack couldn’t restart. Copy details and send a report, and we will look.' };
  }
}

/**
 * Ask the shell for a native "choose a folder" dialog.
 *
 * Returns null both when the person cancels and when there is no shell to ask
 * — the caller in `Repos.tsx` only ever offers the button that leads here once
 * `isDesktopShell()` is true, so the second case is defensive rather than a
 * path anyone should hit.
 *
 * Imported lazily for the same reason `runUpdate` imports the updater lazily:
 * the binding only works inside the shell, and a plain browser tab (which is
 * how this package is developed and tested) should not pay to load it.
 */
export async function pickFolder(): Promise<string | null> {
  if (!isDesktopShell()) return null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({ directory: true, multiple: false });
    return typeof picked === 'string' ? picked : null;
  } catch {
    return null;
  }
}

/** The system's own "choose files" dialog: full paths, or null when it was closed or there is no shell to ask. */
export async function pickFiles(many: boolean): Promise<string[] | null> {
  if (!isDesktopShell()) return null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const picked = await open({ multiple: many });
    return picked === null ? null : Array.isArray(picked) ? picked : [picked];
  } catch {
    return null;
  }
}

/* ================================================================ *
 * Window chrome (2026-10-01): the menu bar and the window buttons.  *
 * ================================================================ */

/**
 * Which window furniture this shell has.
 *
 *  - `custom`: Windows. The window is frameless and the app draws the title
 *    bar: menus, a drag region, and minimise / maximise / close.
 *  - `framed`: Linux. The system frame stays (undecorated GTK windows lose
 *    their resize edges on several window managers); the menus sit under it.
 *  - `native`: macOS. The real menu bar at the top of the screen, built by the
 *    shell from the same model; nothing is drawn in the window.
 *  - `browser`: a dev tab. The menus are drawn so they can be seen and tested,
 *    with no window buttons.
 */
export type ChromeKind = 'custom' | 'framed' | 'native' | 'browser';

export async function chromeKind(): Promise<ChromeKind> {
  const invoke = (await waitForBridge())?.invoke;
  if (typeof invoke !== 'function') return 'browser';
  try {
    const kind = await invoke('chrome_kind');
    return kind === 'custom' || kind === 'framed' || kind === 'native' ? kind : 'framed';
  } catch {
    // An older shell without the command still has its system frame.
    return 'framed';
  }
}

export type WindowAction = 'minimize' | 'toggle_maximize' | 'toggle_fullscreen' | 'close';

export async function windowAction(action: WindowAction): Promise<void> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return;
  await invoke('window_action', { action }).catch(() => undefined);
}

export async function windowIsMaximized(): Promise<boolean> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return false;
  try {
    return (await invoke('window_is_maximized')) === true;
  } catch {
    return false;
  }
}

/** Null: this shell is older than full screen, or there is none. */
export async function windowIsFullScreen(): Promise<boolean | null> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return null;
  try {
    return (await invoke('window_is_fullscreen')) === true;
  } catch {
    return null;
  }
}

/** Quit for real: stop the bots and leave the tray. Closing only hides. */
export async function quitApp(): Promise<void> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return;
  await invoke('quit_app').catch(() => undefined);
}

/** Page zoom, 0.5–2. The shell scales the whole webview, as a browser does. */
export async function setShellZoom(scale: number): Promise<boolean> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return false;
  try {
    await invoke('set_zoom', { scale });
    return true;
  } catch {
    return false;
  }
}

/** Hand the Mac shell the menu model to build the system menu bar from. */
export async function setNativeMenu(menus: unknown): Promise<void> {
  const invoke = internals()?.invoke;
  if (typeof invoke !== 'function') return;
  await invoke('set_native_menu', { menus }).catch((err: unknown) => {
    console.warn('[menu] the shell could not build the menu bar', err);
  });
}
