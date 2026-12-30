import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { PowerAction } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { isDesktopShell, windowAction } from '../../lib/platform.js';
import { runMenuCommand } from '../../lib/menuCommands.js';
import { doing, jobsNow, useOverview } from '../agentsNow.js';
import { lockNow, powerLater, useLock, useMachine, usePowerLater } from '../machine.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { DrawnLogo } from './Starting.js';

/** The power button's menu. Each choice says what it means for your agents. */

const VERB: Record<PowerAction, string> = { sleep: 'Sleep', restart: 'Restart', shutdown: 'Shut Down' };
const SOON: Record<PowerAction, string> = { sleep: 'Sleeps', restart: 'Restarts', shutdown: 'Shuts down' };


let ask: ((action: PowerAction) => void) | null = null;

export function PowerMenu({ at, locked = false, onClose }: { at: DOMRect; locked?: boolean; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  const lock = useLock();
  const box = useRef<HTMLDivElement>(null);
  const able = machine !== null && machine.platform !== 'other';
  useEffect(() => {
    box.current?.querySelector('button')?.focus();
    const away = (e: PointerEvent): void => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, [onClose]);

  const rows: Array<{ name: string; note: string; i?: Glyph; run: () => void }> = [
    ...(!locked && lock ? [{ name: 'Lock', note: 'Agents keep working', i: 'lock' as const, run: () => void lockNow(actions) }] : []),
    ...(able
      ? [
          { name: 'Turn Off the Screen', note: 'Agents keep working', i: 'scr' as const, run: () => void goDark(actions, 'screen') },
          { name: 'Sleep', note: 'Agents pause until you’re back', i: 'moon' as const, run: () => ask?.('sleep') },
          { name: 'Restart', note: 'Agents stop until it’s back', i: 'restart' as const, run: () => ask?.('restart') },
          { name: 'Shut Down', note: 'Agents stop until you turn it on', i: 'power' as const, run: () => ask?.('shutdown') },
        ]
      : []),
    ...(isDesktopShell() && !locked
      ? [
          { name: 'Show Windows', note: 'LobstackOS keeps running', i: 'desk' as const, run: () => void windowAction('minimize') },
          { name: 'Quit LobstackOS', note: 'Agents stop. The computer stays on', i: 'x' as const, run: () => void runMenuCommand('app.quit', { actions }) },
        ]
      : []),
  ];
  const s = stage().getBoundingClientRect();
  return createPortal(
    <div
      id="pw-menu"
      ref={box}
      role="menu"
      aria-label="Power"
      style={{ left: Math.max(12, at.right - s.left - 280), bottom: globalThis.innerHeight - at.top + 8 }}
      onKeyDown={(e) => {
        const all = [...box.current!.querySelectorAll('button')];
        const k = all.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          all[(k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {rows.map((r) => (
        <button
          key={r.name}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            r.run();
          }}
        >
          <G {...(r.i ? { i: r.i } : {})} s={18} />
          <span className={p('two grow')}>
            <span>{r.name}</span>
            <small className={p('muted')}>{r.note}</small>
          </span>
        </button>
      ))}
    </div>,
    stage(),
  );
}

/** Its question, on the desktop, where it knows which agents are working. */
export function PowerAsk(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const overview = useOverview();
  const later = usePowerLater();
  const working = overview?.working ?? [];
  const jobs = jobsNow(working);
  const busy = [...new Set(working.map((w) => w.run.botId))].map((id) => ({ id, name: botById(state, id)?.name ?? 'An agent', job: jobs.get(id) ?? 'A job' }));

  /* "When they finish": the last one has. */
  const idle = overview !== null && working.length === 0;
  useEffect(() => {
    if (later && idle) void goPower(actions, later);
  }, [later, idle, actions]);
  return (
    <>
      <PowerQuestion busy={busy} count={busy.length} />
      {later ? (
        <div id="pw-q" role="status">
          <span>
            {SOON[later]} when {busy.length === 1 ? `${busy[0]!.name} finishes` : 'your agents finish'}
          </span>
          <Btn kind="sm" onClick={() => void goPower(actions, later)}>
            Do It Now
          </Btn>
          <Btn kind="sm ghost" onClick={() => powerLater(null)}>
            Cancel
          </Btn>
        </div>
      ) : null}
    </>
  );
}

/**
 * Asks before the computer goes off or restarts: other programs may have
 * something unsaved, and agents may be in the middle of a job. Sleep loses
 * nothing, so it asks only while agents are working.
 */
export function PowerQuestion({ busy, count }: { /** Empty on the lock screen, which is told how many and not who. */ busy: ReadonlyArray<{ id: string; name: string; job: string }>; count: number }): JSX.Element | null {
  const actions = useActions();
  const [on, setOn] = useState<PowerAction | null>(null);
  useEffect(() => {
    const mine = (action: PowerAction): void => {
      if (action === 'sleep' && count === 0) void goPower(actions, 'sleep');
      else setOn(action);
    };
    ask = mine;
    return () => {
      if (ask === mine) ask = null;
    };
  }, [actions, count]);
  useEffect(() => {
    if (!on) return undefined;
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOn(null);
    };
    globalThis.addEventListener('keydown', esc);
    return () => globalThis.removeEventListener('keydown', esc);
  }, [on]);
  if (!on) return null;
  const title = count > 0 ? (count === 1 ? '1 agent is still working' : `${count} agents are still working`) : `${VERB[on]} this computer?`;
  const go = (): void => {
    setOn(null);
    void goPower(actions, on);
  };
  const close = 'Your other programs close too, so save what you have open in them first';
  return createPortal(
    <div id="pw-ask" role="dialog" aria-modal="true" aria-label={title} onPointerDown={(e) => e.target === e.currentTarget && setOn(null)}>
      <div className={p('pw-box')}>
        <h3>{title}</h3>
        {busy.length > 0 ? (
          <div className={p('pw-ags')}>
            {busy.map((a) => (
              <div key={a.id}>
                <BotSigil id={a.id} name={a.name} size={32} />
                <span className={p('two grow')}>
                  <b>{a.name}</b>
                  <small className={p('muted clip')}>{a.job}</small>
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <p className={p('muted')}>
          {count === 0 ? close : on === 'sleep' ? 'They stop until the computer wakes, and may have to start their step again' : `Their jobs stop here. What they already did stays in their receipts. ${close}`}
        </p>
        <div className={p('pw-btns')}>
          <Btn kind="ghost" onClick={() => setOn(null)}>
            Cancel
          </Btn>
          <span className={p('grow')} />
          {busy.length > 0 ? (
            <Btn
              onClick={() => {
                powerLater(on);
                setOn(null);
              }}
            >
              {VERB[on]} When They Finish
            </Btn>
          ) : null}
          <Btn kind="white" autoFocus onClick={go}>
            {VERB[on]}
            {count > 0 ? ' Now' : ''}
          </Btn>
        </div>
      </div>
    </div>,
    stage(),
  );
}

/* ---- the screens while it happens ---- */

type Dark = { why: 'sleep' | 'screen' | 'off'; working: number } | { why: 'restart' | 'shutdown'; working: number };
let dark: Dark | null = null;
const heard = new Set<() => void>();
export const showDark = (d: Dark | null): void => {
  dark = d;
  heard.forEach((h) => h());
};
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const running = (actions: ReturnType<typeof useActions>): number => {
  const s = actions.store.getSnapshot();
  return s.bots.filter((b) => !b.archived && doing(s, b).dot === 'working').length;
};

/** Asleep, or only the screen off: dark, and locked by the time somebody is back. */
export async function goDark(actions: ReturnType<typeof useActions>, why: 'sleep' | 'screen'): Promise<void> {
  showDark({ why, working: running(actions) });
  await lockNow(actions);
  try {
    if (why === 'sleep') await actions.transport.request('machine.power', { action: 'sleep' });
    else await actions.transport.request('machine.screenOff', {});
  } catch (err) {
    showDark(null);
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
}
async function goPower(actions: ReturnType<typeof useActions>, action: PowerAction): Promise<void> {
  powerLater(null);
  if (action === 'sleep') return goDark(actions, 'sleep');
  const working = running(actions);
  showDark({ why: action, working });
  await wait(1_500);
  try {
    await actions.transport.request('machine.power', { action });
    showDark({ why: 'off', working });
  } catch (err) {
    showDark(null);
    actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }
  return undefined;
}

/** Over everything, the lock screen too. */
export function PowerScreens(): JSX.Element | null {
  const now = useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => dark,
    () => null,
  );
  const wakes = now?.why === 'sleep' || now?.why === 'screen' || now?.why === 'off';
  useEffect(() => {
    if (!wakes) return undefined;
    const since = Date.now();
    const wake = (e: Event): void => {
      if (Date.now() - since < 500 || (e.type === 'pointermove' && now?.why !== 'screen')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      showDark(null);
    };
    const kinds = ['keydown', 'pointerdown', 'pointermove'] as const;
    for (const k of kinds) globalThis.addEventListener(k, wake, true);
    return () => {
      for (const k of kinds) globalThis.removeEventListener(k, wake, true);
    };
  }, [wakes, now?.why]);
  if (!now) return null;
  const n = now.working;
  return (
    <div className="lobos os-power">
      {now.why === 'restart' || now.why === 'shutdown' ? (
        <div id="pw-scr" className={p('boot stop')} role="status">
          <DrawnLogo size={132} how="out" />
          <div className={p('bt-f')}>
            <span>{now.why === 'restart' ? 'Restarting' : 'Shutting Down'}</span>
            <small>{n ? `${n} ${n === 1 ? 'agent' : 'agents'} stopped. What they did is in their receipts` : 'Everything is saved'}</small>
          </div>
        </div>
      ) : (
        <div id="pw-scr" className={p('black')} role="status">
          {now.why === 'off' ? null : (
            <>
              <p className={p('pw-hint')}>{now.why === 'sleep' ? 'Asleep. Agents are paused' : `Screen off. ${n ? `${n} ${n === 1 ? 'agent keeps' : 'agents keep'} working` : 'The computer stays on'}`}</p>
              <small className={p('pw-hint')}>Press any key to wake it</small>
            </>
          )}
        </div>
      )}
    </div>
  );
}
