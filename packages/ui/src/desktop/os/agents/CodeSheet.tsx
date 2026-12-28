import { useEffect, useState } from 'react';
import type { MethodResults } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { copyText } from '../../../lib/clipboard.js';
import { Dialog } from '../../dialog.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';

/** What Astac's own checker says about a program, or why it can't say. */
export function useChecked(program: string | null): MethodResults['astac.check'] | null {
  const actions = useActions();
  const [said, setSaid] = useState<MethodResults['astac.check'] | null>(null);
  useEffect(() => {
    setSaid(null);
    if (program === null) return undefined;
    let live = true;
    actions.transport.request('astac.check', { program }).then(
      (r) => live && setSaid(r),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [actions, program]);
  return said;
}
export function Checked({ said }: { said: MethodResults['astac.check'] | null }): JSX.Element | null {
  if (!said) return null;
  return said.ok ? (
    <div className={p('na-ok')}>
      <G i="check" s={14} />
      Astac checked it: nothing permanent can happen without your yes
    </div>
  ) : (
    <div className={p('errt sm')}>{said.problem}</div>
  );
}

export function CodeSheet({ name, program, onClose }: { name: string; program: string; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const said = useChecked(program);
  return (
    <Dialog
      title={`${name}, in Astac`}
      sub="The language agents are written in. This is what its page says, line by line"
      onClose={onClose}
      foot={
        <>
          <Btn kind="ghost" onClick={() => void copyText(program).then((ok) => actions.store.toast(ok ? 'info' : 'warn', ok ? 'Copied' : 'Couldn’t copy it. Select it and copy'))}>
            <G i="copy" s={14} />
            <span>Copy</span>
          </Btn>
          <span className={p('grow')} />
          <Btn kind="white" onClick={onClose}>
            Done
          </Btn>
        </>
      }
    >
      <pre className={p('na-code')}>{program}</pre>
      <Checked said={said} />
    </Dialog>
  );
}
