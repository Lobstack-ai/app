import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { checkForUpdate, runUpdate, type UpdateState } from '../lib/platform.js';
import { Cross, Spinner } from './Icon.js';
import { UpdateReportLink } from './ReportDialog.js';
import './updatebanner.css';

/*
 * "There is a newer version."
 *
 * Every part of updating was already built -- the plugin, the signing, the
 * release-time config injection, the manifest endpoint, the whole
 * check/download/install flow with eight named states, and a button in
 * Settings. What did not exist was anyone ever being TOLD. `runUpdate` had
 * exactly one caller in the codebase: an onClick. So a person on 0.2.0 stayed
 * on 0.2.0 until it occurred to them to go and look, and the honest reading of
 * that is that the update mechanism did not work, however well each piece of
 * it did.
 *
 * WHY A BANNER AND NOT A TOAST. `Toast` is `{ id, level, message }` and
 * nothing else -- no title, no action, no link. An update notice whose whole
 * point is a button cannot be one without widening the toast type for a single
 * caller, and toasts auto-dismiss, which is wrong for something you want
 * waiting when the person comes back to their desk.
 *
 * WHAT IT MUST NOT DO. Nag. A notice you have declined is a notice that has
 * been answered, so "Later" is remembered against that exact version and the
 * banner stays gone until a newer one exists. It also never downloads on its
 * own: `checkForUpdate` asks and returns, and the 90MB only moves once
 * somebody presses the button.
 */

/* Six hours. Long enough to be invisible on a machine left running for days,
   short enough that a release cut this morning is offered this afternoon. */
const EVERY_MS = 6 * 60 * 60 * 1000;

/*
 * Launch checks wait for the app to be usable first. An update notice racing
 * the first paint is a notice that lands before the thing it is interrupting.
 */
const AT_LAUNCH_MS = 8000;

const DISMISS_KEY = 'lobbot.update.dismissed';

/**
 * Which version the person last said "Later" to.
 *
 * localStorage, wrapped, because this is a convenience rather than state: a
 * private window, cleared site data or a locked-down profile all make it throw
 * or come back empty, and the correct behaviour then is simply to offer the
 * update again. Never let a storage failure take the banner down with it.
 */
export function dismissedVersion(): string | null {
  try {
    return globalThis.localStorage?.getItem(DISMISS_KEY) ?? null;
  } catch {
    return null;
  }
}

export function rememberDismissal(version: string): void {
  try {
    globalThis.localStorage?.setItem(DISMISS_KEY, version);
  } catch {
    /* Then it asks again next launch, which is the tolerable failure. */
  }
}

/*
 * The version waiting, for the rail's Updates item (docs/design/dual-side-nav.md):
 * set while this banner has one to offer, cleared when it is answered.
 */
let waiting: string | null = null;
const waitingSubs = new Set<() => void>();
export const updateNotice = {
  get: (): string | null => waiting,
  set(version: string | null): void {
    if (version === waiting) return;
    waiting = version;
    for (const fn of waitingSubs) fn();
  },
  subscribe(fn: () => void): () => void {
    waitingSubs.add(fn);
    return () => waitingSubs.delete(fn);
  },
};

export function useUpdateNotice(): string | null {
  return useSyncExternalStore(updateNotice.subscribe, updateNotice.get, updateNotice.get);
}

export function UpdateBanner(): JSX.Element | null {
  const [found, setFound] = useState<{ version: string; notes?: string } | null>(null);
  const [state, setState] = useState<UpdateState>({ kind: 'idle' });

  useEffect(() => {
    let live = true;
    const look = async (): Promise<void> => {
      const update = await checkForUpdate();
      if (!live || !update) return;
      updateNotice.set(update.version);
      /* Answered already, for this exact version. */
      if (dismissedVersion() === update.version) return;
      setFound(update);
    };
    const first = globalThis.setTimeout(() => void look(), AT_LAUNCH_MS);
    const repeat = globalThis.setInterval(() => void look(), EVERY_MS);
    return () => {
      live = false;
      globalThis.clearTimeout(first);
      globalThis.clearInterval(repeat);
    };
  }, []);

  const later = useCallback(() => {
    if (found) rememberDismissal(found.version);
    // The banner goes; the rail's quiet Updates dot stays until it is installed.
    setFound(null);
  }, [found]);

  const install = useCallback(() => {
    void runUpdate(setState);
  }, []);

  if (!found) return null;

  const busy =
    state.kind === 'checking' || state.kind === 'downloading' || state.kind === 'installing';

  return (
    <div className="upd" role="status">
      <div className="upd__body">
        <span className="upd__title">Version {found.version} is available</span>
        {/*
          * The release notes, when the manifest carries them. Clamped to two
          * lines: a banner is not a changelog, and a bot mid-run is still the
          * thing on screen that matters.
          */}
        {found.notes ? <span className="upd__notes">{found.notes}</span> : null}
        {state.kind === 'failed' ? (
          <span className="upd__failed">
            Could not {state.phase === 'checking' ? 'check' : state.phase}: {state.message}{' '}
            <UpdateReportLink state={state} />
          </span>
        ) : null}
        {state.kind === 'restart' ? (
          <span className="upd__notes">Installed. It will be there next time you open the app.</span>
        ) : null}
      </div>

      <div className="upd__actions">
        {state.kind === 'restart' ? null : (
          <button type="button" className="btn btn--primary" onClick={install} disabled={busy}>
            {busy ? <Spinner /> : null}
            {state.kind === 'downloading'
              ? 'Downloading…'
              : state.kind === 'installing'
                ? 'Installing…'
                : 'Install now'}
          </button>
        )}
        {/*
          * Dismiss stays available while a download runs. Someone who changed
          * their mind halfway through 90MB should not have to wait for it to
          * finish to get their screen back -- the install continues, the
          * banner does not have to.
          */}
        <button type="button" className="upd__dismiss" onClick={later} title="Later">
          <Cross />
        </button>
      </div>
    </div>
  );
}
