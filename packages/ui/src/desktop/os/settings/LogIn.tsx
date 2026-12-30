import { useEffect } from 'react';
import { useActions, useAppState } from '../../../state/app.js';
import { openUrl } from '../../../lib/openUrl.js';
import { copyText } from '../../../lib/clipboard.js';
import { connectedLine, WELCOME_LINE } from '../../../lib/lobstackSignIn.js';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';

/** Logging in to lobstack.ai: the browser opens, the person checks the code matches, and this computer gets its own key. This window never sees it. */
export function LogIn({ panel = false, again = false }: { /** What it is waiting for, under the button. */ panel?: boolean; /** They have an account: no word about starting one. */ again?: boolean }): JSX.Element | null {
  const actions = useActions();
  const { engineSignIn: phase } = useAppState();
  useEffect(() => {
    if (panel && phase.kind === 'connected') actions.store.toast('info', connectedLine(phase.orgName, phase.credit));
  }, [panel, phase, actions]);
  if (!panel) {
    return (
      <Btn kind="white" disabled={phase.kind === 'starting' || phase.kind === 'waiting'} onClick={() => void actions.engineSignIn()}>
        {phase.kind === 'starting' || phase.kind === 'waiting' ? 'Waiting…' : phase.kind === 'failed' ? 'Try Again' : 'Log In'}
      </Btn>
    );
  }
  if (phase.kind === 'idle' || phase.kind === 'starting') return again ? null : <small className={p('muted')}>{WELCOME_LINE}</small>;
  if (phase.kind === 'failed') {
    return (
      <small className={p('pp-err')} role="alert">
        {phase.message}
      </small>
    );
  }
  if (phase.kind !== 'waiting') return null;
  return (
    <div className={p('pp-box')} role="status">
      <b>Finish in your browser</b>
      <p className={p('muted')}>{phase.openFailed ? 'Your browser didn’t open. Copy the link and open it yourself. ' : 'lobstack.ai is open there. '}Check that it shows this code, then press Connect</p>
      <div className={p('dv-code')}>
        <span className={p('mono')}>{phase.code}</span>
      </div>
      <div className={p('pp-btns')}>
        <Btn kind="ghost" onClick={() => actions.engineSignInCancel()}>
          Cancel
        </Btn>
        <Btn onClick={() => void copyText(phase.url).then((ok) => ok && actions.store.toast('info', 'Link copied'))}>Copy the Link</Btn>
        <Btn kind="white" onClick={() => void openUrl(phase.url).catch(() => undefined)}>
          Open It Again
        </Btn>
      </div>
    </div>
  );
}
