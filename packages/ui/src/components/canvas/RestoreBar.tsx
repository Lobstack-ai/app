import { Restore, Spinner } from '../Icon.js';

/**
 * An older version is in front (C2). A quiet line under the tab's bar says
 * which, by whom and when, with the two ways out: make it the newest again
 * (nothing is lost; it becomes the next version), or go back to the newest.
 */
export function RestoreBar({
  version,
  of,
  by,
  when,
  busy,
  onRestore,
  onLatest,
}: {
  version: number;
  of: number;
  by: string;
  when: string;
  busy: boolean;
  onRestore: () => void;
  onLatest: () => void;
}): JSX.Element {
  return (
    <div className="restorebar" role="status" aria-label="An earlier version">
      <span className="restorebar__glyph" aria-hidden="true">
        <Restore size={13} />
      </span>
      <span className="restorebar__what">
        <span className="restorebar__version">
          Version {version} of {of}
        </span>
        <span className="restorebar__meta">
          {' · '}by {by} · {when}
        </span>
      </span>
      <span className="restorebar__actions">
        <button type="button" className="btn btn--sm btn--quiet restorebar__latest" onClick={onLatest}>
          Go to Latest
        </button>
        <button type="button" className="btn btn--sm" onClick={onRestore} disabled={busy}>
          {busy ? <Spinner /> : <Restore size={13} />}
          Restore this version
        </button>
      </span>
    </div>
  );
}
