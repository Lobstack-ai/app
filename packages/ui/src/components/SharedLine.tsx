import { useEffect, useState } from 'react';
import type { PackItemKind, SharedVersion } from '@harness/core';
import { canEditShared } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { sharedAgo, sharedLine } from '../lib/sharing.js';
import { Clock, Spinner } from './Icon.js';
import { SharedModal } from './SharedModal.js';

/**
 * "Shared · edited by Maaz 2 h ago · History", under an editor's title.
 * Nothing at all for a row that is not shared.
 */
export function SharedLine({ kind, localId, name }: { kind: PackItemKind; localId: string; name: string }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const info = state.sharing.items[`${kind}:${localId}`];
  if (!state.sharing.shared || !info) return null;
  return (
    <p className={`shl${info.waiting ? ' is-waiting' : ''}`}>
      <span>{sharedLine(info)}</span>
      {info.version > 0 ? (
        <>
          <span aria-hidden="true"> · </span>
          <button type="button" className="shl__link" onClick={() => actions.openSharedHistory({ itemId: info.itemId, name })}>
            History
          </button>
        </>
      ) : null}
    </p>
  );
}

export function SharedHistoryHost(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (!state.sharedHistory) return null;
  return (
    <SharedHistoryDialog
      itemId={state.sharedHistory.itemId}
      name={state.sharedHistory.name}
      onClose={() => actions.openSharedHistory(null)}
    />
  );
}

type Load = { step: 'loading' } | { step: 'problem'; message: string } | { step: 'ready'; versions: SharedVersion[] };

/** The last 20 versions of one shared item, newest first, with Restore. */
export function SharedHistoryDialog({ itemId, name, onClose }: { itemId: string; name: string; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [load, setLoad] = useState<Load>({ step: 'loading' });
  const [busy, setBusy] = useState<number | null>(null);
  const role = state.sharing.shared?.role ?? 'viewer';

  useEffect(() => {
    let live = true;
    void actions.sharedHistory(itemId).then((r) => {
      if (live) setLoad(r.ok ? { step: 'ready', versions: r.versions } : { step: 'problem', message: r.message });
    });
    return () => {
      live = false;
    };
  }, [actions, itemId]);

  const restore = async (version: number): Promise<void> => {
    setBusy(version);
    const ok = await actions.restoreShared(itemId, version);
    setBusy(null);
    if (ok) onClose();
  };

  return (
    <SharedModal
      title={`History of ${name}`}
      labelId="history-title"
      lede="The last 20 versions on lobstack.ai. Restoring one makes it the newest version for everyone."
      onClose={onClose}
      width="narrow"
      footer={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      {load.step === 'loading' ? (
        <p className="shd__waiting">
          <Spinner size={14} /> Reading the history…
        </p>
      ) : load.step === 'problem' ? (
        <p className="shd__problem" role="alert">
          {load.message}
        </p>
      ) : (
        <ol className="shh">
          {load.versions.map((v, i) => (
            <li key={v.version} className="shh__row">
              <Clock size={13} />
              <span className="shh__what">
                <span className="shh__name">
                  Version {v.version}
                  {v.deleted ? ' · deleted' : v.name !== name ? ` · “${v.name}”` : ''}
                </span>
                <span className="shh__meta">
                  {v.editedBy ?? 'A teammate'} · {sharedAgo(v.editedAt)}
                </span>
              </span>
              {i === 0 ? (
                <span className="shh__now">Current</span>
              ) : canEditShared(role) && !v.deleted ? (
                <button type="button" className="btn btn--sm" disabled={busy !== null} onClick={() => void restore(v.version)}>
                  {busy === v.version ? <Spinner size={12} /> : null}
                  Restore
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </SharedModal>
  );
}
