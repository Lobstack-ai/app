import { Fragment, useCallback, useEffect, useState } from 'react';
import { PIN_RE, weakPin, type WifiNetwork } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { LOCK_AFTER, setLockAfter, useLockAfter } from '../../idle.js';
import { changeMachine, lockNow, openSystemSettings, readMachine, setLock, useLock, useMachine } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Toggle, Two } from '../../parts.js';
import { useOnline } from '../../shell/Bar.js';
import { Slide } from '../../shell/Panels.js';

/** Settings for the computer itself: its networks, sound, screen and lock. */

/** How strong, as the design draws it: bars that fill. */
const Bars = ({ n }: { n: number }): JSX.Element => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-label={['No signal', 'Weak', 'Fair', 'Good', 'Strong'][n]} role="img">
    {[0, 1, 2, 3].map((i) => (
      <rect key={i} x={2 + i * 4.4} y={13 - i * 3.4} width="2.8" height={4 + i * 3.4} rx="1" fill="currentColor" opacity={i < n ? 1 : 0.22} />
    ))}
  </svg>
);

export function Network(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const online = useOnline();
  const machine = useMachine();
  const [nets, setNets] = useState<WifiNetwork[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const on = machine?.wifi?.on === true;

  const look = useCallback(async (): Promise<void> => {
    setLooking(true);
    try {
      setNets((await actions.transport.request('machine.networks', {})).networks);
      setProblem(null);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      setLooking(false);
    }
  }, [actions]);
  useEffect(() => void readMachine(actions), [actions]);
  useEffect(() => {
    if (on) void look();
    else setNets(null);
  }, [on, look]);

  const stop = (): void => {
    setJoining(null);
    setPassword('');
    setWrong(null);
    setShow(false);
  };
  const join = async (n: WifiNetwork, pw?: string): Promise<void> => {
    setJoining(n.ssid);
    setBusy(true);
    setWrong(null);
    try {
      await actions.transport.request('machine.join', { ssid: n.ssid, ...(pw ? { password: pw } : {}) });
      stop();
      actions.store.toast('info', `Connected to ${n.ssid}`);
      await Promise.all([readMachine(actions), look()]);
    } catch (err) {
      setWrong(err instanceof Error ? err.message : String(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  const mine = nets?.find((n) => n.joined);
  const others = (nets ?? []).filter((n) => !n.joined);
  return (
    <>
      <div className={p('scard')}>
        {machine?.wifi ? (
          <div className={p('crow')}>
            <G i={on ? 'wifi' : 'wifioff'} s={20} />
            <Two grow note={!on ? 'Off' : (mine?.ssid ?? machine.wifi.ssid) ? `Connected to ${mine?.ssid ?? machine.wifi.ssid}` : 'Not connected'}>
              Wi-Fi
            </Two>
            <Toggle label="Wi-Fi" on={on} onChange={(to) => void changeMachine(actions, { wifi: to })} />
          </div>
        ) : null}
        <div className={p('crow')}>
          <G i="globe" s={20} />
          <Two grow note={online ? 'Agents can reach it too' : 'Agents that use a model on this computer can still work'}>
            {online ? 'Connected to the internet' : 'Not connected to the internet'}
          </Two>
        </div>
        <div className={p('crow')}>
          <G i="desk" s={20} />
          <Two grow note="The part of LobstackOS your agents run in">
            {state.status === 'open' ? 'Lobstack is running' : state.status === 'failed' ? 'Lobstack isn’t answering' : 'Reconnecting…'}
          </Two>
          {state.status === 'open' ? null : <Btn onClick={() => actions.transport.retry()}>Try Again</Btn>}
        </div>
      </div>

      {on ? (
        <>
          <div className={p('sh3 row')}>
            Networks
            <button type="button" className={p('link sm')} style={{ marginLeft: 'auto' }} disabled={looking} onClick={() => void look()}>
              {looking ? 'Looking…' : 'Look Again'}
            </button>
          </div>
          <div className={p('scard')}>
            {problem ? (
              <div className={p('crow')}>
                <G i="warn" s={18} />
                <span className={p('grow')}>{problem}</span>
                <Btn onClick={() => void openSystemSettings(actions, 'wifi')}>Open System Settings</Btn>
              </div>
            ) : null}
            {!problem && nets === null ? <div className={p('crow muted')}>Looking for networks…</div> : null}
            {!problem && nets?.length === 0 ? <div className={p('crow muted')}>No networks in range</div> : null}
            {mine ? (
              <div className={p('crow')}>
                <Bars n={mine.bars} />
                <Two grow note={`Connected${mine.secure ? ' · secured' : ' · open, so anyone nearby can see what goes over it'}`}>
                  {mine.ssid}
                </Two>
                <G i="check" s={16} />
              </div>
            ) : null}
            {others.map((n) => {
              const open = joining === n.ssid;
              return (
                <Fragment key={n.ssid}>
                  <div className={p('crow')}>
                    <Bars n={n.bars} />
                    <Two grow note={n.secure ? (n.known ? 'Secured · saved' : 'Secured') : 'Open'}>
                      {n.ssid}
                    </Two>
                    {open ? (busy ? <span className={p('muted sm')}>Joining…</span> : null) : (
                      <>
                        {n.secure ? <G i="lockS" s={14} /> : null}
                        <Btn
                          kind="subtle"
                          disabled={busy}
                          onClick={() => {
                            stop();
                            if (n.known) void join(n);
                            else setJoining(n.ssid);
                          }}
                        >
                          Join
                        </Btn>
                      </>
                    )}
                  </div>
                  {open && !n.secure && !busy ? (
                    <div className={p('sjoin')}>
                      <p className={p('sm')} style={{ margin: '0 0 10px' }}>
                        {wrong ?? `${n.ssid} is open, so anyone nearby can see what goes over it`}
                      </p>
                      <div className={p('row g8')}>
                        <Btn onClick={() => void join(n)}>Join Anyway</Btn>
                        <Btn kind="ghost" onClick={stop}>
                          Cancel
                        </Btn>
                      </div>
                    </div>
                  ) : null}
                  {open && n.secure && (!busy || password) ? (
                    <form
                      className={p('sjoin')}
                      autoComplete="off"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (password) void join(n, password);
                      }}
                    >
                      <label className={p('sm')} htmlFor="sj-pw">
                        Password for {n.ssid}
                      </label>
                      <div className={p('row g8')} style={{ marginTop: 6 }}>
                        <span className={p('bar grow')}>
                          <input id="sj-pw" autoFocus type={show ? 'text' : 'password'} autoComplete="off" value={password} disabled={busy} aria-describedby="sj-err" onChange={(e) => setPassword(e.target.value)} />
                          <button type="button" className={p('link sm')} onClick={() => setShow(!show)}>
                            {show ? 'Hide' : 'Show'}
                          </button>
                        </span>
                        <button className={p('btn')} disabled={busy || !password}>
                          Join
                        </button>
                        <Btn kind="ghost" onClick={stop}>
                          Cancel
                        </Btn>
                      </div>
                      <small id="sj-err" className={p(wrong ? 'errt' : 'muted')} style={{ display: 'block', marginTop: 6 }} role="status">
                        {wrong ?? 'You type this yourself. Agents never see it, and LobstackOS doesn’t keep it'}
                      </small>
                    </form>
                  ) : null}
                </Fragment>
              );
            })}
          </div>
        </>
      ) : null}

      {machine?.bluetooth ? (
        <>
          <div className={p('sh3')}>Bluetooth</div>
          <div className={p('scard')}>
            <div className={p('crow')}>
              <G i="bt" s={20} />
              <Two grow note={!machine.bluetooth.on ? 'Off' : machine.bluetooth.connected.length > 0 ? machine.bluetooth.connected.join(', ') : 'On. Nothing connected'}>
                Bluetooth
              </Two>
              {machine.bluetooth.canSet ? <Toggle label="Bluetooth" on={machine.bluetooth.on} onChange={(to) => void changeMachine(actions, { bluetooth: to })} /> : null}
            </div>
            <div className={p('crow')}>
              <Two grow note="Pairing is done by the computer itself">
                Add or remove a device
              </Two>
              <Btn onClick={() => void openSystemSettings(actions, 'bluetooth')}>Open System Settings</Btn>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}

export function SoundAndDisplay(): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  useEffect(() => void readMachine(actions), [actions]);
  const sound = machine?.sound;
  const bright = machine?.brightness;
  return (
    <div className={p('scard')}>
      {sound ? (
        <div className={p('crow')}>
          <Two grow note={sound.muted ? 'Muted' : `${sound.level}%`}>
            Volume
          </Two>
          <span className="os-slide">
            <Slide i={sound.muted ? 'mute' : 'vol'} label="Volume" value={sound.muted ? 0 : sound.level} press={sound.muted ? 'Turn sound on' : 'Mute'} onPress={() => void changeMachine(actions, { muted: !sound.muted })} onChange={(volume) => void changeMachine(actions, { volume, ...(sound.muted ? { muted: false } : {}) })} />
          </span>
        </div>
      ) : null}
      {bright ? (
        <div className={p('crow')}>
          <Two grow note={`${bright.level}%`}>
            Brightness
          </Two>
          <span className="os-slide">
            <Slide i="sun" label="Brightness" min={5} value={bright.level} onChange={(brightness) => void changeMachine(actions, { brightness })} />
          </span>
        </div>
      ) : (
        <div className={p('crow')}>
          <Two grow note="This screen’s brightness is set on the screen itself, or in the computer’s own settings">
            Brightness
          </Two>
          <Btn onClick={() => void openSystemSettings(actions, 'display')}>Open System Settings</Btn>
        </div>
      )}
    </div>
  );
}

/** What is wrong with a new PIN, before it is sent. */
export function pinProblem(a: string, b: string): string | null {
  if (!PIN_RE.test(a)) return 'A PIN is six digits';
  if (weakPin(a)) return 'That one is easy to guess. Pick another';
  return a === b ? null : 'Those two don’t match';
}

/** Settings › Accounts: the PIN, and when the screen locks. */
export function Locking(): JSX.Element | null {
  const actions = useActions();
  const lock = useLock();
  const wait = useLockAfter();
  const [doing, setDoing] = useState<'set' | 'remove' | null>(null);
  const [now, setNow] = useState('');
  const [one, setOne] = useState('');
  const [two, setTwo] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!lock) return null;

  const stop = (): void => {
    setDoing(null);
    setNow('');
    setOne('');
    setTwo('');
    setSaid(null);
  };
  const save = async (): Promise<void> => {
    const problem = doing === 'set' ? pinProblem(one, two) : null;
    if (problem) return setSaid(problem);
    setBusy(true);
    try {
      setLock(await actions.transport.request('lock.setPin', { pin: doing === 'set' ? one : null, ...(lock.hasPin ? { current: now } : {}) }));
      actions.store.toast('info', doing === 'remove' ? 'Your PIN is gone. The lock screen opens with a press' : lock.hasPin ? 'Your PIN is changed' : 'Your PIN is set');
      stop();
    } catch (err) {
      setSaid(err instanceof Error ? err.message : String(err));
      setNow('');
    } finally {
      setBusy(false);
    }
  };
  const field = (label: string, value: string, change: (v: string) => void, focus = false): JSX.Element => (
    <label className={p('pp-f')}>
      <span>{label}</span>
      <input type="password" inputMode="numeric" maxLength={6} autoComplete="off" autoFocus={focus} value={value} onChange={(e) => change(e.target.value.replace(/\D/g, ''))} />
    </label>
  );
  return (
    <>
      <div className={p('sh3')}>Lock Screen</div>
      <div className={p('scard')}>
        <div className={p('crow')}>
          <Two grow note={lock.hasPin ? 'Set. Also asked for when you send money to someone' : 'Not set. Anyone at this computer can open LobstackOS'}>
            PIN
          </Two>
          {lock.hasPin && !doing ? (
            <Btn kind="ghost" onClick={() => setDoing('remove')}>
              Remove
            </Btn>
          ) : null}
          {doing ? null : <Btn onClick={() => setDoing('set')}>{lock.hasPin ? 'Change' : 'Set a PIN'}</Btn>}
        </div>
        {lock.deviceCheck && lock.hasPin ? (
          <div className={p('crow')}>
            <Two grow note="Your face, finger or the computer’s own PIN opens the lock screen too, when it is set up">
              {lock.deviceCheck}
            </Two>
          </div>
        ) : null}
        <div className={p('crow')}>
          <Two grow note="When nobody has touched LobstackOS for a while">
            Lock after
          </Two>
          <Pick label="Lock after" value={wait} options={LOCK_AFTER} onPick={setLockAfter} />
        </div>
        <div className={p('crow')}>
          <Two grow note="Ctrl L">
            Lock now
          </Two>
          <Btn onClick={() => void lockNow(actions)}>Lock</Btn>
        </div>
      </div>
      {doing ? (
        <form
          className={p('pp-box')}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <b>{doing === 'remove' ? 'Remove Your PIN?' : lock.hasPin ? 'Change Your PIN' : 'Set a PIN'}</b>
          {doing === 'remove' ? <p className={p('muted')}>Anyone at this computer could open LobstackOS, and send money from your wallet without being asked for it</p> : null}
          {lock.hasPin ? field('PIN you use now', now, setNow, true) : null}
          {doing === 'set' ? field('New 6-digit PIN', one, setOne, !lock.hasPin) : null}
          {doing === 'set' ? field('Type it again', two, setTwo) : null}
          {said ? <small className={p('pp-err')} role="alert">{said}</small> : null}
          {doing === 'set' && !lock.hasPin ? <small className={p('muted')}>If you forget it, this computer’s own account can clear it. Lobstack can’t</small> : null}
          <div className={p('pp-btns')}>
            <Btn kind="ghost" onClick={stop}>
              Cancel
            </Btn>
            <button className={p('btn white')} disabled={busy}>
              {doing === 'remove' ? 'Remove' : 'Save'}
            </button>
          </div>
        </form>
      ) : null}
      <p className={p('muted s-lead')} style={{ marginTop: 10 }}>
        This locks LobstackOS, not the whole computer. Agents keep working, and anything that needs your yes waits
      </p>
    </>
  );
}
