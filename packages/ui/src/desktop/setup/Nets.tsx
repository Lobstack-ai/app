import { useCallback, useEffect, useState } from 'react';
import type { WifiNetwork } from '@harness/core';
import { useActions } from '../../state/app.js';
import { openSystemSettings, readMachine, useMachine } from '../machine.js';
import { errorText } from '../os/settings/rows.js';
import { G, p } from '../p.js';
import { Btn } from '../parts.js';
import { Opt } from './bits.js';

/** Setup's Wi-Fi: the networks this computer hears, and joining one. */

export interface Nets {
  list: WifiNetwork[] | null;
  problem: string | null;
  /** Picked and not joined yet. */
  joining: string | null;
  asking: boolean;
  busy: boolean;
  said: string | null;
  look: () => void;
  pick: (n: WifiNetwork) => void;
  join: (password: string) => void;
  forget: () => void;
}
export function useNets(): Nets {
  const actions = useActions();
  const [list, setList] = useState<WifiNetwork[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<WifiNetwork | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const look = useCallback(() => {
    setProblem(null);
    void actions.transport.request('machine.networks', {}).then((r) => setList(r.networks), (err: unknown) => setProblem(errorText(err)));
  }, [actions]);
  const join = async (n: WifiNetwork, password?: string): Promise<void> => {
    setBusy(true);
    setSaid(null);
    try {
      await actions.transport.request('machine.join', { ssid: n.ssid, ...(password ? { password } : {}) });
      setPicked(null);
      await readMachine(actions);
      look();
    } catch (err) {
      setSaid(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return {
    list,
    problem,
    joining: picked?.ssid ?? null,
    asking: picked !== null && picked.secure && (!picked.known || said !== null),
    busy,
    said,
    look,
    pick: (n) => {
      setSaid(null);
      if (n.joined) return setPicked(null);
      setPicked(n);
      if (!n.secure || n.known) void join(n);
    },
    join: (password) => void (picked && join(picked, password)),
    forget: () => {
      setPicked(null);
      setSaid(null);
    },
  };
}

export function Joining({ nets, offline, setOffline }: { nets: Nets; offline: boolean; setOffline: (v: boolean) => void }): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  const [password, setPassword] = useState('');
  useEffect(() => nets.look(), []);
  useEffect(() => setPassword(''), [nets.joining]);
  const wired = machine !== null && machine.wifi === null;
  const rows = [...(nets.list ?? [])].sort((a, b) => Number(b.joined) - Number(a.joined) || b.bars - a.bars).slice(0, 8);
  const joined = !offline && nets.joining === null;
  return (
    <>
      <div className={p('ob-list')}>
        {rows.map((n) => (
          <Opt
            key={n.ssid}
            on={nets.joining === n.ssid || (joined && n.joined)}
            onClick={() => {
              setOffline(false);
              nets.pick(n);
            }}
          >
            <span className={p('ob-wf', `b${Math.max(1, Math.min(3, n.bars))}`)}>
              <G i="wifi" s={18} />
            </span>
            <span className={p('grow')}>{n.ssid}</span>
            <small>{n.joined && joined ? 'Connected' : nets.joining === n.ssid && nets.busy ? 'Connecting…' : n.known ? 'Used before' : n.secure ? 'Needs a password' : 'Open'}</small>
          </Opt>
        ))}
        {wired ? (
          <Opt
            on={joined}
            onClick={() => {
              setOffline(false);
              nets.forget();
            }}
          >
            <span className={p('ob-wf')}>
              <G i="globe" s={18} />
            </span>
            <span className={p('grow')}>This computer’s own connection</span>
            <small>{globalThis.navigator?.onLine === false ? 'Not connected' : 'Connected'}</small>
          </Opt>
        ) : null}
        <Opt
          on={offline}
          onClick={() => {
            nets.forget();
            setOffline(true);
          }}
        >
          <span className={p('ob-wf')}>
            <G i="chip" s={18} />
          </span>
          <span className={p('grow')}>No internet for now</span>
          <small>Connect later</small>
        </Opt>
      </div>
      {nets.list === null && !wired ? (
        <p className={p('ob-exp')} role={nets.problem ? 'alert' : 'status'}>
          {nets.problem ?? 'Looking for networks…'}{' '}
          {nets.problem ? (
            <button type="button" className={p('link')} onClick={() => void openSystemSettings(actions, 'wifi')}>
              Open This Computer’s Wi-Fi
            </button>
          ) : null}
        </p>
      ) : null}
      {nets.asking ? (
        <form
          className={p('ob-form')}
          onSubmit={(e) => {
            e.preventDefault();
            if (password) nets.join(password);
          }}
        >
          <label className={p('ob-fld')}>
            <span>Password for {nets.joining}</span>
            <input type="password" placeholder="Wi-Fi password" autoComplete="off" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            {nets.said ? (
              <small className={p('ob-warn')} role="alert">
                {nets.said}
              </small>
            ) : null}
          </label>
          <Btn type="submit" disabled={nets.busy || password.length < 1}>
            {nets.busy ? 'Connecting…' : 'Connect'}
          </Btn>
        </form>
      ) : nets.said ? (
        <small className={p('ob-warn')} role="alert">
          {nets.said}
        </small>
      ) : null}
    </>
  );
}
