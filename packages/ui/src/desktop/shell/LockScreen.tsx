import { useEffect, useRef, useState } from 'react';
import type { PersonHere } from '@harness/core';
import { RequestError } from '../../client/transport.js';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { doing } from '../agentsNow.js';
import { openSystemSettings, readLock, setLock, useLock, useMachine } from '../machine.js';
import { Face, useMe } from '../os/settings/me.js';
import { G, p } from '../p.js';
import { saverPrefs } from '../prefs.js';
import { Setup } from '../setup/Setup.js';
import { Letters } from '../setup/Scene.js';
import { useWall } from '../wall.js';
import { Wallpaper } from '../Wall.js';
import { useMinute } from './Bar.js';
import { quickEase } from './Ease.js';
import { PowerMenu, PowerQuestion } from './Power.js';
import '../setup.css';

/**
 * The lock screen: LobstackOS's own, over its own desktop. The service does
 * the locking (server lock.ts): while it is up, this window is told nothing
 * but what is on it, so what it covers is not just hidden.
 */
export function LockScreen(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const machine = useMachine();
  const now = useMinute();
  const wall = useWall();
  const me = useMe();
  const { hideDetails } = saverPrefs.use();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [looking, setLooking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const [wrongs, setWrongs] = useState(0);
  const [left, setLeft] = useState(0);
  const [power, setPower] = useState<DOMRect | null>(null);
  const [others, setOthers] = useState<PersonHere[]>([]);
  /** Somebody else on this computer, who logs in to it with their own password. */
  const [who, setWho] = useState<PersonHere | null>(null);
  const [forgot, setForgot] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void readLock(actions);
    void actions.transport.request('machine.people', {}).then((r) => setOthers(r.people), () => undefined);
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
    if (left === 0 && !forgot) box.current?.focus({ preventScroll: true });
  }, [left, busy, who, forgot]);

  const open = async (how: { pin: string } | { device: true }): Promise<void> => {
    if (busy) return;
    const device = 'device' in how;
    setBusy(true);
    setLooking(device);
    setSaid(null);
    try {
      const next = await actions.transport.request('lock.unlock', how);
      setLeaving(true);
      await Promise.all([actions.boot(), new Promise((r) => setTimeout(r, 240))]);
      setLock(next);
    } catch (err) {
      setLeaving(false);
      setPin('');
      setShake((n) => n + 1);
      if (!device) setWrongs((n) => n + 1);
      setSaid(err instanceof Error ? err.message : String(err));
      if (err instanceof RequestError) await readLock(actions);
    } finally {
      setBusy(false);
      setLooking(false);
    }
  };
  const toThem = async (): Promise<void> => {
    try {
      await actions.transport.request('machine.switchPerson', {});
      setWho(null);
    } catch (err) {
      setSaid(err instanceof Error ? err.message : String(err));
    }
  };
  const pickMe = (): void => {
    setWho(null);
    setSaid(null);
  };

  const hasPin = lock?.hasPin ?? true;
  const { approvals, working } = lock ?? { approvals: 0, working: 0 };
  const wrong = shake > 0 && said !== null;
  const asking = [...new Set(state.pendingApprovals.map((a) => botById(state, a.botId)?.name).filter(Boolean))];
  const busyBots = state.bots.filter((b) => !b.archived && doing(state, b).dot === 'working').slice(0, 3);
  const first = (n: string): string => n.split(/\s+/)[0]!;
  const hint = who
    ? (said ?? `${first(who.name)} logs in to this computer with their own password`)
    : left > 0
      ? `Too many tries. Wait ${left < 90 ? `${left} seconds` : `${Math.ceil(left / 60)} minutes`}, or use your recovery words`
      : looking
        ? 'Looking for you…'
        : (said ?? (hasPin ? 'Use the PIN you made in setup' : 'No PIN yet. Make one in Settings › Accounts'));
  if (forgot) {
    return (
      <Setup
        mode="forgot"
        onQuit={() => setForgot(false)}
        onDone={() => setForgot(false)}
        onOpen={(six) => {
          setForgot(false);
          setWrongs(0);
          void open({ pin: six });
        }}
      />
    );
  }
  return (
    <div id="lock" className={p(leaving && 'out')} role="dialog" aria-modal="true" aria-label="Locked">
      <div className={p('lk-bg')} aria-hidden="true" data-wall={wall}>
        <Wallpaper />
      </div>
      <div className={p('lk-top')}>
        <div className={p('lk-d')}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</div>
        <div className={p('lk-c num')}>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, '')}</div>
        {approvals > 0 && !who ? (
          <div className={p('lk-n')}>
            <i className={p('pip')} style={{ background: 'var(--amber)' }} />
            <b>{approvals === 1 ? '1 approval' : `${approvals} approvals`}</b>
            <span>{hideDetails || asking.length === 0 ? `Log in to see ${approvals === 1 ? 'it' : 'them'}` : `From ${asking.join(' and ')}`}</span>
          </div>
        ) : null}
        {working > 0 ? (
          <div className={p('lk-n dim')}>
            {busyBots.length ? (
              <span className={p('lk-avs')}>
                {busyBots.map((b) => (
                  <BotSigil key={b.id} id={b.id} name={b.name} avatar={b.avatar} size={18} />
                ))}
              </span>
            ) : null}
            <span>{working === 1 ? '1 agent is working' : `${working} agents are working`}. Nothing gets sent without you</span>
          </div>
        ) : null}
      </div>
      <form
        key={shake}
        className={p('lk-in', wrong && !who && 'shake', looking && 'scan')}
        id="lk-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (who) void toThem();
          else if (!hasPin) void open({ pin: '' });
          else if (pin) void open({ pin });
        }}
      >
        {who ? <Letters name={who.name} color={1 + others.indexOf(who)} size={88} /> : <Face size={88} />}
        <b className={p('lk-name')}>{who?.name ?? me.name}</b>
        {who || !hasPin ? (
          <button className={p('lk-go')} type="submit" autoFocus disabled={busy}>
            Log In
          </button>
        ) : (
          <span className={p('lk-f')}>
            <input
              id="lk-in"
              ref={box}
              type="password"
              inputMode="numeric"
              maxLength={6}
              placeholder="PIN"
              aria-label={`PIN for ${me.name}`}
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
            <button aria-label="Log in" disabled={busy || left > 0}>
              <G i="arrow" s={16} w={2} />
            </button>
          </span>
        )}
        <small id="lk-said" className={p('lk-h', ((wrong && !looking) || left > 0) && 'bad')} role="status">
          {hint}
        </small>
        <span className={p('lk-alt')}>
          {lock?.deviceCheck && hasPin && !who ? (
            <button type="button" disabled={busy} onClick={() => void open({ device: true })}>
              <G i="face" s={16} />
              Use {lock.deviceCheck}
            </button>
          ) : null}
          {(wrongs >= 3 || left > 0) && hasPin && !who ? (
            <button type="button" onClick={() => setForgot(true)}>
              Forgot Your PIN?
            </button>
          ) : null}
        </span>
      </form>
      <div className={p('lk-people')} role="group" aria-label="People on this computer">
        <button type="button" className={p(!who && 'on')} aria-pressed={!who} onClick={pickMe}>
          <Face size={32} />
          <span className={p('two')}>
            <b>{me.name}</b>
            <small>Logged in</small>
          </span>
        </button>
        {others.slice(0, 6).map((x, i) => (
          <button
            key={x.name}
            type="button"
            className={p(who === x && 'on')}
            aria-pressed={who === x}
            onClick={() => {
              setSaid(null);
              setWho(x);
            }}
          >
            <Letters name={x.name} color={i + 1} size={32} />
            <span className={p('two')}>
              <b>{x.name}</b>
              <small>{x.admin ? 'Admin' : 'Standard'}</small>
            </span>
          </button>
        ))}
      </div>
      <div className={p('lk-tools')}>
        <button type="button" onClick={() => void openSystemSettings(actions, 'people')}>
          Add a Person
        </button>
        <button type="button" aria-label="Accessibility" title="Accessibility" onClick={quickEase}>
          <G i="acc" s={20} />
        </button>
        {machine?.wifi ? (
          <span title={machine.wifi.ssid ?? 'Not connected'}>
            <G i={machine.wifi.ssid ? 'wifi' : 'wifioff'} s={20} />
          </span>
        ) : null}
        <button type="button" aria-label="Power" aria-haspopup="menu" title="Power" onClick={(e) => setPower(power ? null : e.currentTarget.getBoundingClientRect())}>
          <G i="power" s={20} />
        </button>
      </div>
      <PowerQuestion busy={[]} count={working} />
      {power ? <PowerMenu at={power} locked onClose={() => setPower(null)} /> : null}
    </div>
  );
}
