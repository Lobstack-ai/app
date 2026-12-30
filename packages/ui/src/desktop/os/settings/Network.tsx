import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { WifiNetwork } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { changeMachine, openSystemSettings, readMachine, useMachine } from '../../machine.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { useOnline } from '../../shell/Bar.js';
import { errorText, Irow, Muted, Quiet, Scard, Sh3, Shl, Srow, Tog, Trow, useAsk, useDo, useGo } from './rows.js';

/** Network and Internet: Wi-Fi, the cable, VPNs and the firewall. */

const ETHERNET = 'M4 7h16v10H4zM8 17v3M16 17v3M8 11h2M14 11h2';
/** Three bars, as the design draws them. */
function Bars({ of }: { of: number }): JSX.Element {
  const n = Math.max(1, Math.min(3, Math.round((of * 3) / 4)));
  return (
    <span className={p('sig')} role="img" aria-label={`Signal ${n} of 3`}>
      {[7, 10, 13].map((h, i) => (
        <i key={h} className={p(i < n && 'on')} style={{ height: h }} />
      ))}
    </span>
  );
}

export function Network(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const go = useGo();
  const run = useDo();
  const online = useOnline();
  const machine = useMachine();
  const { got: net, put, again } = useAsk('machine.network', {});
  const [nets, setNets] = useState<WifiNetwork[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [joining, setJoining] = useState<{ ssid: string; busy: boolean; wrong: string | null } | null>(null);
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [details, setDetails] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [adding, setAdding] = useState(false);
  const [wait, setWait] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const wifi = machine?.wifi;
  const on = wifi?.on === true;
  const away = machine !== null && (wifi || machine.bluetooth) !== null && !on && machine.bluetooth?.on !== true;

  const look = useCallback(async (): Promise<void> => {
    setLooking(true);
    try {
      setNets((await actions.transport.request('machine.networks', {})).networks);
      setProblem(null);
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setLooking(false);
    }
  }, [actions]);
  useEffect(() => void readMachine(actions), [actions]);
  useEffect(() => {
    if (on) void look();
    else setNets(null);
  }, [on, look]);
  const wrong = joining?.wrong;
  useEffect(() => {
    if (joining && !joining.busy) field.current?.focus();
  }, [joining?.ssid, wrong]);

  const stop = (): void => {
    setJoining(null);
    setPassword('');
    setShow(false);
  };
  const join = async (n: WifiNetwork, pw?: string): Promise<void> => {
    setJoining({ ssid: n.ssid, busy: true, wrong: null });
    try {
      await actions.transport.request('machine.join', { ssid: n.ssid, ...(pw ? { password: pw } : {}) });
      stop();
      actions.store.toast('info', `Connected to ${n.ssid}`);
      await Promise.all([readMachine(actions), look(), again()]);
    } catch (err) {
      setJoining({ ssid: n.ssid, busy: false, wrong: errorText(err) });
      setPassword('');
    }
  };
  const mine = nets?.find((n) => n.joined);
  const others = (nets ?? []).filter((n) => !n.joined);
  const leave = async (what: 'leave' | 'forget'): Promise<void> => {
    if (!mine) return;
    const done = await run('machine.networkDo', { ssid: mine.ssid, what }, 'wifi');
    if (!done) return;
    setDetails(false);
    setForgetting(false);
    actions.store.toast('info', what === 'forget' ? `Forgot ${mine.ssid}. You’re offline until you join a network` : `Disconnected from ${mine.ssid}`);
    await Promise.all([readMachine(actions), look(), again()]);
  };
  const test = async (): Promise<void> => {
    if (!online) return actions.store.toast('warn', 'You’re offline. Join a network first');
    setTesting(true);
    const r = await run('machine.ping', {});
    setTesting(false);
    if (r) actions.store.toast('info', r.ms < 150 ? `Connection is good. Lobstack answers in ${r.ms} ms` : `Connection is slow. Lobstack answers in ${r.ms} ms`);
  };
  const vpn = async (what: 'on' | 'off' | 'add' | 'remove', name: string, server?: string): Promise<boolean> => {
    setWait(name);
    const now = await run('machine.vpn', { what, name, ...(server ? { server } : {}) }, 'vpn');
    setWait(null);
    if (!now) return false;
    put(now);
    actions.store.toast('info', { on: `Connected to ${name}`, off: `${name} is off`, add: `${name} added. Turn it on when you need it`, remove: `${name} removed` }[what], ...(what === 'remove' && server ? [{ label: 'Undo', run: () => void vpn('add', name, server) }] : []));
    return true;
  };
  const system = (page: 'wifi' | 'vpn' | 'firewall') => (): void => void openSystemSettings(actions, page);
  const says = (text: string): void => actions.store.toast('info', text);
  const near = (n: WifiNetwork): JSX.Element => {
    const j = joining?.ssid === n.ssid ? joining : null;
    return (
      <Fragment key={n.ssid}>
        <Irow
          lead={<Bars of={n.bars} />}
          name={n.ssid}
          note={n.secure ? (n.known ? 'Secured · saved' : 'Secured') : 'Open · anyone nearby can see what goes over it'}
          end={
            j ? null : (
              <>
                <span className={n.secure ? p('muted') : undefined} style={n.secure ? undefined : { color: 'var(--amber)' }} aria-hidden="true">
                  <G i={n.secure ? 'lockS' : 'warn'} s={14} />
                </span>
                <Btn
                  kind="subtle"
                  disabled={joining?.busy}
                  onClick={() => {
                    stop();
                    if (n.known) void join(n);
                    else setJoining({ ssid: n.ssid, busy: false, wrong: null });
                  }}
                >
                  Join
                </Btn>
              </>
            )
          }
        />
        {j && j.busy && !password ? (
          <div className={p('sjoin')}>
            <div className={p('row g8')}>
              <span className={p('spin')} />
              <span className={p('sm')}>Joining {n.ssid}…</span>
            </div>
          </div>
        ) : null}
        {j && !n.secure && !j.busy ? (
          <div className={p('sjoin')}>
            <p className={p('sm')} style={{ margin: '0 0 10px' }}>
              {j.wrong ?? `${n.ssid} is open, so anyone nearby can see what goes over it. Agents keep working on it, so join only if you trust it`}
            </p>
            <div className={p('row g8')}>
              <Btn onClick={() => void join(n)}>Join Anyway</Btn>
              <Btn kind="ghost" onClick={stop}>
                Cancel
              </Btn>
            </div>
          </div>
        ) : null}
        {j && n.secure && (!j.busy || password) ? (
          <form
            className={p('sjoin')}
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              if (password.length < 8) setJoining({ ...j, wrong: 'Wi-Fi passwords are at least 8 characters. Check it and try again' });
              else void join(n, password);
            }}
          >
            <label className={p('sm')} htmlFor="sj-pw">
              Password for {n.ssid}
            </label>
            <div className={p('row g8')} style={{ marginTop: 6 }}>
              <span className={p('bar grow')}>
                <input id="sj-pw" ref={field} type={show ? 'text' : 'password'} autoComplete="off" data-secret value={password} disabled={j.busy} aria-describedby="sj-err" onChange={(e) => setPassword(e.target.value)} />
                <button type="button" className={p('link sm')} onClick={() => setShow(!show)}>
                  {show ? 'Hide' : 'Show'}
                </button>
              </span>
              <button className={p('btn')} disabled={j.busy}>
                {j.busy ? <span className={p('spin')} /> : 'Join'}
              </button>
              <Btn kind="ghost" onClick={stop}>
                Cancel
              </Btn>
            </div>
            <small id="sj-err" className={p(j.wrong ? 'errt' : 'muted')} style={{ display: 'block', marginTop: 6 }} role="status">
              {j.wrong ?? 'You type this yourself. Agents never see network passwords'}
            </small>
          </form>
        ) : null}
      </Fragment>
    );
  };
  const phones = state.phone?.phones.length ?? 0;
  return (
    <>
      {machine && (wifi || machine.bluetooth) ? (
        <Scard>
          {wifi ? <Irow i="wifi" name="Wi-Fi" note={!on ? 'Off' : (mine?.ssid ?? wifi.ssid) ? `Connected to ${mine?.ssid ?? wifi.ssid}` : 'Not connected'} end={<Tog on={on} label="Wi-Fi" onChange={(to) => void changeMachine(actions, { wifi: to })} />} /> : null}
          <Irow i="plane" name="Airplane mode" note="Turns off Wi-Fi and Bluetooth" end={<Tog on={away} label="Airplane mode" onChange={(to) => void changeMachine(actions, { ...(wifi ? { wifi: !to } : {}), ...(machine.bluetooth?.canSet ? { bluetooth: !to } : {}) })} />} />
        </Scard>
      ) : null}
      {wifi && !on ? <Muted>Wi-Fi is off. Agents on this computer keep working with local models. Anything that needs the internet waits and picks up by itself.</Muted> : null}
      {on ? (
        <>
          {mine ? (
            <>
              <Sh3>Connected</Sh3>
              <Scard>
                <Irow
                  lead={<Bars of={mine.bars} />}
                  name={mine.ssid}
                  note={`${mine.secure ? 'Secured' : 'Open'} · ${mine.bars > 2 ? 'Strong connection' : 'Good connection'}`}
                  end={
                    <>
                      <Btn kind="ghost" aria-expanded={details} onClick={() => setDetails(!details)}>
                        Details
                      </Btn>
                      <Btn kind="subtle" onClick={() => void leave('leave')}>
                        Disconnect
                      </Btn>
                    </>
                  }
                />
              </Scard>
              {details ? (
                <Scard className={p('sdet')}>
                  <div className={p('row')}>
                    <b className={p('grow')}>{mine.ssid}</b>
                    <Btn kind="ghost icon" aria-label="Close details" onClick={() => setDetails(false)}>
                      <G i="x" s={16} />
                    </Btn>
                  </div>
                  {(
                    [
                      ['IP address', net?.ip],
                      ['Router', net?.router],
                      ['DNS', net?.dns.join(', ')],
                      ['Security', net?.security],
                      ['Band', net?.band],
                    ] as const
                  )
                    .filter(([, v]) => v)
                    .map(([name, v]) => (
                      <Srow key={name} end={<span className={p('muted sm num')}>{v}</span>}>
                        {name}
                      </Srow>
                    ))}
                  <Srow note="A different hardware address on each network" end={<Btn kind="ghost" onClick={system('wifi')}>Open Settings</Btn>}>
                    Private address
                  </Srow>
                  <Srow note="Big downloads wait on one that costs money to use" end={<Btn kind="ghost" onClick={system('wifi')}>Open Settings</Btn>}>
                    Metered connection
                  </Srow>
                  <div className={p('row g8')} style={{ paddingTop: 12 }}>
                    {forgetting ? (
                      <>
                        <span className={p('grow sm')}>Forget {mine.ssid}? You’ll need the password to join again</span>
                        <Btn kind="subtle" onClick={() => setForgetting(false)}>
                          Keep
                        </Btn>
                        <Btn onClick={() => void leave('forget')}>Forget</Btn>
                      </>
                    ) : (
                      <Btn kind="ghost" onClick={() => setForgetting(true)}>
                        Forget This Network
                      </Btn>
                    )}
                  </div>
                </Scard>
              ) : null}
            </>
          ) : null}
          <Sh3
            action={
              <Shl disabled={looking} onClick={() => void look()}>
                {looking ? 'Looking…' : 'Look Again'}
              </Shl>
            }
          >
            Other Networks
          </Sh3>
          <Scard>
            {problem ? (
              <div className={p('crow')}>
                <span className={p('grow')}>{problem}</span>
                <Btn onClick={system('wifi')}>Open Settings</Btn>
              </div>
            ) : others.length > 0 ? (
              others.map(near)
            ) : (
              <Quiet>{nets ? 'No other networks in range' : 'Looking for networks…'}</Quiet>
            )}
          </Scard>
        </>
      ) : null}

      <Sh3>More</Sh3>
      <Scard>
        <Irow d={ETHERNET} name="Ethernet" note={net?.ethernet ? (net.ethernet.on ? `Connected with ${net.ethernet.name}` : 'No cable plugged in') : net ? 'This computer has no socket for a cable' : 'Asking this computer…'} />
        <Irow
          i="globe"
          name="Agents online"
          note={online ? 'Agents use the internet too. One with a model on this computer can also work without it' : 'You’re offline. Agents with a model on this computer keep working'}
          end={
            <Btn kind="ghost" disabled={testing} onClick={() => void test()}>
              {testing ? 'Testing…' : 'Test the Connection'}
            </Btn>
          }
        />
        <Irow
          i="server"
          name="Lobstack"
          note={state.status === 'open' ? 'Running. Your agents work in it' : state.status === 'failed' ? 'It isn’t answering' : 'Reconnecting…'}
          end={state.status === 'open' ? undefined : <Btn onClick={() => actions.transport.retry()}>Try Again</Btn>}
        />
      </Scard>

      <Sh3 action={<Shl onClick={() => (net && !net.canVpn ? system('vpn')() : setAdding(true))}>Add VPN</Shl>}>VPN</Sh3>
      <Scard>
        {net?.vpns.length ? null : <Quiet>{net ? 'No VPN yet. Your company or VPN app gives you the address to add' : 'Asking this computer…'}</Quiet>}
        {net?.vpns.map((v) => (
          <Irow
            key={v.name}
            i="shield"
            name={v.name}
            note={wait === v.name ? 'Connecting' : v.on ? `Connected. Everything goes through ${v.server ?? v.name}` : (v.server ?? 'Not connected')}
            end={
              <>
                <Btn kind="ghost" disabled={wait !== null} onClick={() => void vpn('remove', v.name, v.server ?? undefined)}>
                  Remove
                </Btn>
                <Tog on={v.on} label={v.name} disabled={wait !== null} onChange={(to) => void vpn(to ? 'on' : 'off', v.name)} />
              </>
            }
          />
        ))}
        {adding ? <AddVpn busy={wait !== null} onClose={() => setAdding(false)} onAdd={async (name, server) => (await vpn('add', name, server)) && setAdding(false)} onFile={system('vpn')} /> : null}
        {net?.vpns.length ? (
          <>
            <Srow
              end={
                <Pick
                  label="If the VPN drops"
                  value="go"
                  options={[
                    ['stop', 'Stop the Internet'],
                    ['go', 'Carry On Without It'],
                  ]}
                  onPick={(v) => v === 'stop' && says('Only the VPN’s own app can stop the internet when it drops')}
                />
              }
            >
              If the VPN drops
            </Srow>
            <Trow name="Agents use it too" on onChange={() => says('Everything on this computer goes through the VPN, agents too')} />
          </>
        ) : null}
      </Scard>

      <Sh3>Firewall</Sh3>
      <Scard>
        <Trow
          name="Block connections from outside"
          note={net && net.firewall === null ? 'This computer doesn’t say whether it does. Its own settings do' : 'Nothing on your network or the internet can reach in, except what you allow here'}
          on={net?.firewall === true}
          onChange={() => {
            says('Turning this on or off needs an administrator, so it’s done in the computer’s own settings');
            system('firewall')();
          }}
        />
        {net?.firewall === false ? (
          <div className={p('crow')}>
            <span style={{ color: 'var(--amber)' }}>Off. Anyone on this network can try to reach this computer</span>
          </div>
        ) : null}
        <Trow name="Your phone" note="So you can approve from it. Encrypted, and only phones you paired" on={phones > 0} onChange={() => go('devices')} />
        <Trow name="Shared folders" note="Other computers here can open folders you share" on={(net?.shared ?? 0) > 0} onChange={system('firewall')} />
        <Trow name="Pages Lobstack Code is running" note="Test a website from your phone on this Wi-Fi" on={false} onChange={() => says('Pages Lobstack Code runs open on this computer only, for now')} />
        <Srow
          end={
            <Btn kind="ghost" onClick={() => go('permissions')}>
              What Agents Can Do
            </Btn>
          }
        >
          Which websites agents can reach
        </Srow>
      </Scard>
    </>
  );
}

function AddVpn({ busy, onAdd, onClose, onFile }: { busy: boolean; onAdd: (name: string, server: string) => Promise<unknown>; onClose: () => void; onFile: () => void }): JSX.Element {
  const [name, setName] = useState('');
  const [server, setServer] = useState('');
  const where = useRef<HTMLInputElement>(null);
  return (
    <form
      className={p('sjoin')}
      id="vpn-add"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        if (!server.trim()) where.current?.focus();
        else void onAdd(name.trim() || server.trim(), server.trim());
      }}
    >
      <div className={p('bs-f')}>
        <label className={p('fld')}>
          <span>Name</span>
          <input value={name} placeholder="Work" autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <label className={p('fld')}>
          <span>Server</span>
          <input ref={where} value={server} placeholder="vpn.example.com" onChange={(e) => setServer(e.target.value)} />
        </label>
      </div>
      <div className={p('row g8')}>
        <Btn onClick={onFile}>Use a File Instead</Btn>
        <span className={p('grow')} />
        <Btn kind="ghost" onClick={onClose}>
          Cancel
        </Btn>
        <button className={p('btn white')} disabled={busy}>
          Add
        </button>
      </div>
      <small className={p('muted')} style={{ display: 'block', marginTop: 8 }}>
        It asks for your key the first time you connect. You type that yourself, and agents never see it
      </small>
    </form>
  );
}
