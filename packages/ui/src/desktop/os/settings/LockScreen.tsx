import { useActions } from '../../../state/app.js';
import { lockNow } from '../../machine.js';
import { p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { saverPrefs, type SaverId } from '../../prefs.js';
import { previewSaver, SaverView } from '../../shell/Saver.js';
import { Scard, Sh3, Srow, Trow } from './rows.js';

/** Personalization › Lock Screen and Screen Saver. */

const SAVERS: ReadonlyArray<readonly [SaverId, string, string]> = [
  ['work', 'Agents at Work', 'Each agent is a ribbon of light. No client names or amounts'],
  ['drift', 'Drift', 'Your wallpaper, moving slowly'],
  ['clock', 'Clock', 'Large and dim, for a dark room'],
];
const AFTER = [1, 5, 10, 30, 0].map((m) => [String(m), m === 0 ? 'Never' : m === 1 ? '1 Minute' : `${m} Minutes`] as const);

export function LockScreen(): JSX.Element {
  const actions = useActions();
  const saver = saverPrefs.use();
  return (
    <>
      <Sh3>Screen Saver</Sh3>
      <div className={p('sv-pick')}>
        {SAVERS.map(([id, name, note]) => (
          <button key={id} type="button" className={p(saver.style === id && 'on')} aria-pressed={saver.style === id} onClick={() => saverPrefs.set({ style: id })}>
            <span className={p('sv-th')} data-k={id}>
              <span>
                <SaverView id={id} w={1440} h={900} />
              </span>
            </span>
            <b>{name}</b>
            <small className={p('muted')}>{note}</small>
          </button>
        ))}
      </div>
      <Scard>
        <Srow end={<Pick label="Start the screen saver after" value={String(saver.after)} options={AFTER} onPick={(v) => saverPrefs.set({ after: Number(v) })} />}>Start after</Srow>
        <Trow name="Ask for your PIN afterwards" note="Turn this off only at home" on={saver.pin} onChange={(pin) => saverPrefs.set({ pin })} />
        <Srow end={<Btn onClick={previewSaver}>Preview</Btn>}>Try it</Srow>
      </Scard>
      <Sh3>Lock Screen</Sh3>
      <Scard>
        <Trow name="Hide details" note="Shows how many approvals wait, but not from which agents" on={saver.hideDetails} onChange={(hideDetails) => saverPrefs.set({ hideDetails })} />
        <Srow note="Ctrl L" end={<Btn onClick={() => void lockNow(actions)}>Lock</Btn>}>
          Lock now
        </Srow>
      </Scard>
    </>
  );
}
