import { useActions, useAppState } from '../../state/app.js';
import { AppTile } from '../AppTile.js';
import { Dialog } from '../dialog.js';
import { p } from '../p.js';
import { Btn } from '../parts.js';

/** Asked before an app from the Store goes: who uses it, and that it can't act for them any more. */
export function UninstallAsk({ connectorId, onClose }: { connectorId: string; onClose: () => void }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const app = state.connectors.find((c) => c.id === connectorId);
  if (!app) return null;
  const name = state.catalog.find((e) => e.kind === app.kind)?.label ?? app.label;
  const users = state.bots.filter((b) => !b.archived && b.connectorIds.includes(app.id)).map((b) => b.name);
  return (
    <Dialog
      title={`Uninstall ${name}?`}
      sub={users.length > 0 ? `${users.join(', ')} can’t use it any more` : 'No agent uses it'}
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn
            kind="white"
            onClick={() => {
              onClose();
              void actions.removeConnector(app.id).then((ok) => ok && actions.store.toast('info', `${name} is uninstalled`));
            }}
          >
            Uninstall
          </Btn>
        </>
      }
    >
      <div className={p('row g12')}>
        <AppTile kind={app.kind} size={44} />
        <span className={p('muted')}>LobstackOS forgets its login here. What it holds, on its own site, stays as it is</span>
      </div>
    </Dialog>
  );
}
