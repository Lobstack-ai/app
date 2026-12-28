import { useState } from 'react';
import type { BluetoothDevice } from '@harness/core';
import { useActions } from '../../../state/app.js';
import type { Glyph } from '../../glyphs.js';
import { changeMachine, openSystemSettings, useMachine } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn } from '../../parts.js';
import { Irow, Muted, Quiet, Scard, Sh3, Shl, Tog, useAsk, useDo } from './rows.js';

/** Bluetooth and Devices › Bluetooth. */

const ICON: Record<BluetoothDevice['kind'], Glyph> = { headphones: 'headphones', keyboard: 'keyboard', mouse: 'mouse', speaker: 'speaker', phone: 'phone2', other: 'bt' };
const KIND: Record<BluetoothDevice['kind'], string> = { headphones: 'Headphones', keyboard: 'Keyboard', mouse: 'Mouse', speaker: 'Speaker', phone: 'Phone', other: 'Device' };

export function Bluetooth(): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  const run = useDo();
  const { got, put } = useAsk('machine.bluetooth', {});
  const about = useAsk('machine.about', {}).got;
  const [found, setFound] = useState<BluetoothDevice[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [forget, setForget] = useState<string | null>(null);
  const radio = machine?.bluetooth;
  const on = radio?.on === true;
  if (machine && !radio) {
    return (
      <Scard>
        <Irow i="bt" name="Bluetooth" note="This computer has none" />
      </Scard>
    );
  }
  const look = async (): Promise<void> => {
    setLooking(true);
    setFound(null);
    const now = await run('machine.bluetooth', { look: true }, 'bluetooth');
    setLooking(false);
    if (now) {
      put(now);
      setFound(now.found);
    }
  };
  const act = async (d: BluetoothDevice, what: 'connect' | 'disconnect' | 'forget' | 'pair'): Promise<void> => {
    /* What only the system may do is done on its own page. */
    if (got && ((what === 'pair' && !got.can.pair) || (what === 'forget' && !got.can.forget) || (what !== 'pair' && what !== 'forget' && !got.can.connect))) {
      actions.store.toast('info', `${what === 'pair' ? 'Pairing' : what === 'forget' ? 'Forgetting a device' : 'Connecting'} is done in the computer’s own settings`);
      return void openSystemSettings(actions, 'bluetooth');
    }
    setBusy(d.id);
    const now = await run('machine.bluetoothDo', { id: d.id, what }, 'bluetooth');
    setBusy(null);
    setForget(null);
    if (!now) return;
    put(now);
    if (what === 'pair') setFound((f) => f?.filter((x) => x.id !== d.id) ?? null);
    actions.store.toast('info', { connect: `${d.name} connected`, disconnect: `${d.name} disconnected`, forget: `Forgot ${d.name}`, pair: `${d.name} paired and connected` }[what]);
  };
  return (
    <>
      <Scard>
        <Irow
          i="bt"
          name="Bluetooth"
          note={on ? `On${about ? ` · this computer shows as ${about.name}` : ''}` : 'Off'}
          end={<Tog on={on} label="Bluetooth" onChange={(to) => (radio?.canSet === false ? void openSystemSettings(actions, 'bluetooth') : void changeMachine(actions, { bluetooth: to }))} />}
        />
      </Scard>
      {on ? (
        <>
          <Sh3>My Devices</Sh3>
          <Scard>
            {got?.mine.length ? null : <Quiet>{got ? 'Nothing paired yet' : 'Looking…'}</Quiet>}
            {got?.mine.map((d) => (
              <Irow
                key={d.id}
                i={ICON[d.kind]}
                name={d.name}
                note={`${d.on ? 'Connected' : 'Not connected'}${d.battery !== null ? ` · battery ${d.battery}%` : ''}`}
                end={
                  forget === d.id ? (
                    <>
                      <span className={p('sm')}>Forget it? You’ll pair it again to use it</span>
                      <Btn kind="subtle" onClick={() => setForget(null)}>
                        Keep
                      </Btn>
                      <Btn disabled={busy === d.id} onClick={() => void act(d, 'forget')}>
                        Forget
                      </Btn>
                    </>
                  ) : (
                    <>
                      {busy === d.id ? (
                        <span className={p('spin')} />
                      ) : (
                        <Btn kind="subtle" onClick={() => void act(d, d.on ? 'disconnect' : 'connect')}>
                          {d.on ? 'Disconnect' : 'Connect'}
                        </Btn>
                      )}
                      <Btn kind="ghost icon" aria-label={`Forget ${d.name}`} title="Forget" onClick={() => setForget(d.id)}>
                        <G i="x" s={16} />
                      </Btn>
                    </>
                  )
                }
              />
            ))}
          </Scard>
          <Sh3
            action={
              <>
                {looking ? <span className={p('spin')} style={{ marginLeft: 8 }} /> : null}
                <Shl disabled={looking} onClick={() => void look()}>
                  {looking ? 'Looking…' : 'Look for Devices'}
                </Shl>
              </>
            }
          >
            Nearby
          </Sh3>
          <Scard>
            {found?.length ? (
              found.map((d) => (
                <Irow
                  key={d.id}
                  i={ICON[d.kind]}
                  name={d.name}
                  note={KIND[d.kind]}
                  end={
                    busy === d.id ? (
                      <span className={p('spin')} />
                    ) : (
                      <Btn kind="subtle" onClick={() => void act(d, 'pair')}>
                        Pair
                      </Btn>
                    )
                  }
                />
              ))
            ) : (
              <Quiet>{looking ? 'Looking for devices in pairing mode…' : found ? 'Nothing new nearby. Put a device in pairing mode, then look again' : 'Put a device in pairing mode, then press Look for Devices'}</Quiet>
            )}
          </Scard>
        </>
      ) : null}
      <Muted>Agents can’t pair devices or use Bluetooth. Only you can.</Muted>
    </>
  );
}
