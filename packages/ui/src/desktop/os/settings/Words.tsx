import { useState } from 'react';
import { useActions } from '../../../state/app.js';
import { useLock } from '../../machine.js';
import { p } from '../../p.js';
import { Btn } from '../../parts.js';
import { errorText, Field } from './rows.js';

/** The recovery words, after the PIN. They open every backup, on any computer. */
export function Words({ onClose }: { onClose: () => void }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const [pin, setPin] = useState('');
  const [words, setWords] = useState<string[] | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const show = async (): Promise<void> => {
    setBusy(true);
    try {
      setWords((await actions.transport.request('backup.words', lock?.hasPin ? { pin } : {})).words);
      setSaid(null);
    } catch (err) {
      setSaid(errorText(err));
      setPin('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className={p('pp-box')}
      onSubmit={(e) => {
        e.preventDefault();
        void show();
      }}
    >
      {words ? (
        <>
          <b>Your recovery words</b>
          <p className={p('muted')}>Write them down, in this order, and keep them away from this computer. Anyone who has them can open your backups. Lobstack can’t show them to you if you lose them</p>
          <ol className="os-words" data-secret>
            {words.map((w, i) => (
              <li key={i}>
                <small className={p('muted num')}>{i + 1}</small>
                {w}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          <b>Show your recovery words?</b>
          <p className={p('muted')}>Make sure nobody else can see your screen</p>
          {lock?.hasPin ? <Field label="Your PIN" type="password" inputMode="numeric" maxLength={6} autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /> : null}
          {said ? (
            <small className={p('pp-err')} role="alert">
              {said}
            </small>
          ) : null}
        </>
      )}
      <div className={p('pp-btns')}>
        <Btn kind="ghost" onClick={onClose}>
          {words ? 'Done' : 'Cancel'}
        </Btn>
        {words ? null : (
          <button className={p('btn white')} disabled={busy || (lock?.hasPin === true && pin.length < 6)}>
            Show
          </button>
        )}
      </div>
    </form>
  );
}
