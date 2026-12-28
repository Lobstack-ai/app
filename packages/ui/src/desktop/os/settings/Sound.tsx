import type { AudioDevice } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { changeMachine, useMachine } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { tellSounds } from '../../prefs.js';
import { playSound } from '../../sounds.js';
import { Muted, Quiet, Scard, Sh3, Sico, Slider, Srow, Trow, useAsk, useDo } from './rows.js';

/** System › Sound. */

const ICON = { speaker: 'speaker', headphones: 'headphones', monitor: 'monitor', mic: 'mic' } as const;

export function Sound(): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  const run = useDo();
  const { got, put } = useAsk('machine.audio', {});
  const says = tellSounds.use();
  const sound = machine?.sound;
  const pick = (d: AudioDevice) => (): void => void (d.on ? undefined : run('machine.setAudio', { id: d.id }, 'sound').then((s) => s && put(s)));
  const row = (d: AudioDevice, input: boolean): JSX.Element => (
    <button key={d.id} type="button" className={p('crow srad')} aria-pressed={d.on} onClick={pick(d)}>
      <span className={p('row g12 grow')}>
        <Sico i={input ? 'mic' : ICON[d.kind]} />
        <span>{d.name}</span>
      </span>
      {d.on ? (
        <span className={p('okc')}>
          <G i="check" s={16} />
        </span>
      ) : null}
    </button>
  );
  return (
    <>
      <Scard>
        {sound ? (
          <Srow
            end={
              <>
                <Slider label="Volume" value={sound.muted ? 0 : sound.level} width={220} onChange={(volume) => void changeMachine(actions, { volume, ...(sound.muted ? { muted: false } : {}) })} />
                <span className={p('num sm muted')} style={{ width: 34, textAlign: 'right' }}>
                  {sound.muted ? 'Muted' : `${sound.level}%`}
                </span>
              </>
            }
          >
            <span className={p('row g8 s-vol')}>
              <Btn kind="ghost icon" aria-label={sound.muted ? 'Unmute' : 'Mute'} title={sound.muted ? 'Unmute' : 'Mute'} onClick={() => void changeMachine(actions, { muted: !sound.muted })}>
                <G i={sound.muted ? 'mute' : 'vol'} s={18} />
              </Btn>
              <span>Volume</span>
            </span>
          </Srow>
        ) : (
          <Quiet>This computer has nothing to play sound on</Quiet>
        )}
      </Scard>
      <Sh3>Output</Sh3>
      <Scard>{got?.out.length ? got.out.map((d) => row(d, false)) : <Quiet>{got ? 'No speakers or headphones found' : 'Looking…'}</Quiet>}</Scard>
      <Sh3>Input</Sh3>
      <Scard>
        {got?.in.length ? got.in.map((d) => row(d, true)) : <Quiet>{got ? 'No microphone found' : 'Looking…'}</Quiet>}
        <Srow end={<span className={p('muted sm')}>Never. It is only for you, while you record a message</span>}>Agents can use the microphone</Srow>
      </Scard>
      <Sh3>Alerts</Sh3>
      <Scard>
        <Trow name="Sound when something waits for you" on={says.wait} onChange={(wait) => tellSounds.set({ wait })} />
        <Trow name="Sound when you approve" on={says.approve} onChange={(approve) => tellSounds.set({ approve })} />
        <Trow name="Sound when an agent finishes" on={says.done} onChange={(done) => tellSounds.set({ done })} />
        <Srow
          end={
            <Btn kind="subtle" onClick={() => playSound('wait')}>
              Play a Sound
            </Btn>
          }
        >
          Try it
        </Srow>
      </Scard>
      <Muted>Do Not Disturb turns all alerts off. Things that wait for you still wait in Lobstack.</Muted>
    </>
  );
}
