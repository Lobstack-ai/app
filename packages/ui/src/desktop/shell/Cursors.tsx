import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { BotSigil } from '../../components/Sigil.js';
import { stage } from '../parts.js';
import { p } from '../p.js';
import { cursorPrefs } from '../prefs.js';
import { whereItWorks } from '../whereItWorks.js';
import { WIN_ID } from '../apps.js';
import type { AppId } from '../windows.js';

/**
 * Where agents are working, once you step away (Settings › Theme and Wallpaper).
 * Each cursor is on the window its newest step belongs to, and moves only when
 * there is a new step: nothing here is for show.
 */

const AWAY = 25_000;
interface At {
  app: AppId;
  text: string;
  n: number;
}
/* Calm places inside a window, as shares of it, one after the other. */
const SPOTS = [
  [0.34, 0.3],
  [0.58, 0.46],
  [0.42, 0.62],
  [0.66, 0.28],
  [0.3, 0.5],
] as const;

export function Cursors(): JSX.Element | null {
  const { show } = cursorPrefs.use();
  const state = useAppState();
  const actions = useActions();
  const [away, setAway] = useState(false);
  const [at, setAt] = useState<Record<string, At>>({});
  const [, look] = useState(0);
  const runs = useRef(new Map<string, string>());

  useEffect(() => {
    if (show !== 'away') return undefined;
    let t: ReturnType<typeof setTimeout>;
    const back = (): void => {
      setAway(false);
      clearTimeout(t);
      t = setTimeout(() => setAway(true), AWAY);
    };
    back();
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const e of events) globalThis.addEventListener(e, back, { passive: true, capture: true });
    return () => {
      clearTimeout(t);
      for (const e of events) globalThis.removeEventListener(e, back, { capture: true });
    };
  }, [show]);

  useEffect(() => {
    if (show === 'never') return undefined;
    const offs = [
      actions.transport.on('run.updated', ({ run }) => void runs.current.set(run.id, run.botId)),
      actions.transport.on('step.updated', ({ step, toolCall }) => {
        const bot = runs.current.get(step.runId);
        const app = toolCall ? whereItWorks(toolCall.server, toolCall.tool) : null;
        if (bot && app) setAt((now) => ({ ...now, [bot]: { app, text: step.summary, n: step.ordinal } }));
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, show]);

  const on = !state.locked && (show === 'always' || (show === 'away' && away));
  const working = useMemo(() => state.bots.filter((b) => state.presence[b.id]?.state === 'working'), [state.bots, state.presence]);
  /* A window can be moved while it shows. */
  useEffect(() => {
    if (!on || working.length === 0) return undefined;
    const t = setInterval(() => look((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [on, working.length]);
  if (!on || working.length === 0) return null;

  const all = stage().getBoundingClientRect();
  return (
    <>
      <div id="agcur" aria-hidden="true">
        {working.map((bot, i) => {
          const spot = at[bot.id];
          const win = spot ? document.getElementById(WIN_ID[spot.app]) : null;
          const r = win && !win.hidden ? win.getBoundingClientRect() : null;
          if (!spot || !r || r.width < 40) return null;
          const [sx, sy] = SPOTS[(spot.n + i) % SPOTS.length]!;
          const x = r.left - all.left + r.width * sx;
          const y = r.top - all.top + r.height * sy;
          const top = document.elementFromPoint(all.left + x, all.top + y);
          if (top && !win!.contains(top)) return null;
          return (
            <div key={bot.id} className={`${p('agc')} os-agc`} style={{ '--c': `var(--av-${i % 5}a)`, transform: `translate(${x}px, ${y}px)` } as CSSProperties}>
              <svg width="22" height="22" viewBox="0 0 24 24">
                <path d="M5 3l14 7.5-6.2 1.6L9.6 18z" fill="var(--c)" stroke="var(--win)" strokeWidth="1.2" strokeLinejoin="round" />
              </svg>
              <span className={p('agc-l')}>
                <BotSigil id={bot.id} name={bot.name} size={14} />
                <b>{bot.name}</b>
                <span className={p('agc-d')}>{spot.text}</span>
              </span>
            </div>
          );
        })}
      </div>
      {show === 'away' ? (
        <div id="agwatch">
          <span className={p('row g8')}>
            {working.slice(0, 5).map((b) => (
              <BotSigil key={b.id} id={b.id} name={b.name} size={18} />
            ))}
          </span>
          <span>{working.length === 1 ? `${working[0]!.name} is working` : `${working.length} agents are working`}</span>
          <small className={p('muted')}>Move the mouse to come back</small>
        </div>
      ) : null}
    </>
  );
}
