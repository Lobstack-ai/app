import { useEffect, useRef, useState } from 'react';
import { RequestError } from '../../client/transport.js';
import { useActions, useAppState } from '../../state/app.js';
import { useWall } from '../wall.js';
import { Wallpaper } from '../Wall.js';
import { Face } from '../os/settings/me.js';
import { mePrefs, saverPrefs } from '../prefs.js';
import { Ease, whoAsks } from './Ease.js';
import { readLock, setLock, useLock } from '../machine.js';
import { G, p } from '../p.js';
import { useMinute } from './Bar.js';
import { PowerMenu, PowerQuestion } from './Power.js';

/**
 * The lock screen: LobstackOS's own, over its own desktop. The service does
 * the locking (server lock.ts): while it is up, this window is told nothing
 * but what is on it, so what it covers is not just hidden.
 */
export function LockScreen(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const now = useMinute();
  const wall = useWall();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [left, setLeft] = useState(0);
  const [power, setPower] = useState<DOMRect | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const me = mePrefs.use();
  const { hideDetails } = saverPrefs.use();
  const name = me.name || account?.name || account?.email || state.workspace?.name?.trim() || 'This Computer';

  useEffect(() => {
    void readLock(actions);
    /* The keys behind the lock do nothing. Capture, so no other listener hears them first. */
    const mine = (e: KeyboardEvent): void => {
      const here = (e.target as Element | null)?.closest?.('.os-locked');
      const command = e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key);
      if (e.key === 'F11' || (here && !command)) return;
      e.stopImmediatePropagation();
      if (e.key !== 'Tab') e.preventDefault();
      if (!here) box.current?.focus();
    };
    globalThis.addEventListener('keydown', mine, true);
    return () => globalThis.removeEventListener('keydown', mine, true);
  }, [actions]);

  const waitMs = lock?.waitMs ?? 0;
  useEffect(() => {
    if (waitMs <= 0) return setLeft(0);
    const until = Date.now() + waitMs;
    const tick = (): void => {
      const s = Math.ceil((until - Date.now()) / 1000);
      setLeft(Math.max(0, s));
      if (s <= 0) {
        clearInterval(timer);
        setSaid(null);
        void readLock(actions);
      }
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [waitMs, actions]);
  useEffect(() => {
    if (left === 0) box.current?.focus({ preventScroll: true });
  }, [left, busy]);

  const open = async (how: { pin: string } | { device: true }): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setSaid('device' in how ? `Waiting for ${lock?.deviceCheck ?? 'this computer'}…` : null);
    try {
      setLock(await actions.transport.request('lock.unlock', how));
      await actions.boot();
    } catch (err) {
      setPin('');
      setShake((n) => n + 1);
      setSaid(err instanceof Error ? err.message : String(err));
      if (err instanceof RequestError) await readLock(actions);
    } finally {
      setBusy(false);
    }
  };

  const hasPin = lock?.hasPin ?? true;
  const { approvals, working } = lock ?? { approvals: 0, working: 0 };
  const wrong = shake > 0 && said !== null;
  return (
    <div id="lock" role="dialog" aria-modal="true" aria-label="Locked">
      <div className={p('lk-bg')} aria-hidden="true" data-wall={wall}>
        <Wallpaper />
      </div>
      <div className={p('lk-top')}>
        <div className={p('lk-d')}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <div className={p('lk-c num')}>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, '')}</div>
        {approvals > 0 ? (
          <div className={p('lk-n')}>
            <i className={p('pip')} style={{ background: 'var(--amber)' }} />
            <b>{approvals === 1 ? '1 approval' : `${approvals} approvals`}</b>
            <span>{!hideDetails && whoAsks().length > 0 ? `From ${whoAsks().join(' and ')}` : `Unlock to see ${approvals === 1 ? 'it' : 'them'}`}</span>
          </div>
        ) : null}
        {working > 0 ? (
          <div className={p('lk-n dim')}>
            <span>{working === 1 ? '1 agent is working' : `${working} agents are working`}. What needs your yes waits for you</span>
          </div>
        ) : null}
      </div>
      <form
        key={shake}
        className={p('lk-in', wrong && 'shake')}
        id="lk-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!hasPin) void open({ pin: '' });
          else if (pin) void open({ pin });
        }}
      >
        <Face size={88} />
        <b className={p('lk-name')}>{name}</b>
        {hasPin ? (
          <span className={p('lk-f')}>
            <input
              id="lk-in"
              ref={box}
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="PIN"
              aria-label="PIN"
              aria-describedby="lk-said"
              autoComplete="off"
              autoFocus
              value={pin}
              disabled={busy || left > 0}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, '');
                setPin(v);
                if (v.length === 6) void open({ pin: v });
              }}
            />
            <button aria-label="Unlock" disabled={busy || left > 0}>
              <G i="arrow" s={16} w={2} />
            </button>
          </span>
        ) : (
          <button className={p('lk-go')} type="submit" autoFocus disabled={busy}>
            Unlock
          </button>
        )}
        <small id="lk-said" className={p('lk-h', wrong && 'bad')} role="status">
          {left > 0 ? `Too many tries. Wait ${left < 90 ? `${left} seconds` : `${Math.ceil(left / 60)} minutes`}` : (said ?? (hasPin ? 'Six digits' : 'No PIN yet. Make one in Settings › Accounts'))}
        </small>
        {lock?.deviceCheck && hasPin ? (
          <span className={p('lk-alt')}>
            <button type="button" disabled={busy} onClick={() => void open({ device: true })}>
              <G i="face" s={16} />
              Use {lock.deviceCheck}
            </button>
          </span>
        ) : null}
      </form>
      <div className={p('lk-tools')}>
        <button type="button" aria-label="Power" aria-haspopup="menu" title="Power" onClick={(e) => setPower(power ? null : e.currentTarget.getBoundingClientRect())}>
          <G i="power" s={20} />
        </button>
      </div>
      <Ease />
      <PowerQuestion busy={[]} count={working} />
      {power ? <PowerMenu at={power} locked onClose={() => setPower(null)} /> : null}
    </div>
  );
}
