import { useEffect, useRef, useState } from 'react';
import type { Bot } from '@harness/core';
import { useActions, useAppState, type Actions } from '../../state/app.js';
import type { AppState } from '../../state/store.js';
import { totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { doing } from '../agentsNow.js';
import { lockNow, useLock } from '../machine.js';
import { p } from '../p.js';
import { saverPrefs, type SaverId } from '../prefs.js';
import { useWall } from '../wallpaper.js';
import { Wallpaper } from '../Wall.js';
import { useMinute } from './Bar.js';

/** The screen saver. In Agents at Work every agent is a ribbon of light, all from one base, like the logo. */

type Look = 'work' | 'wait' | 'rest' | 'off';
interface Ribbon {
  bot: Bot;
  look: Look;
  words: string;
}
const SAYS: Record<Look, string> = { work: 'Working', wait: 'Waiting for you', rest: 'Resting', off: 'Paused' };
const ORDER: Record<Look, number> = { work: 0, wait: 1, rest: 2, off: 3 };
/** Never the job's title: a client's name would show on a screen nobody is at. */
function ribbons(state: AppState): Ribbon[] {
  return state.bots
    .filter((b) => !b.archived)
    .map((bot): Ribbon => {
      const now = doing(state, bot);
      const look: Look = now.words.startsWith('Paused') ? 'off' : now.dot === 'waiting' ? 'wait' : now.dot === 'working' ? 'work' : 'rest';
      return { bot, look, words: SAYS[look] };
    })
    .sort((a, b) => ORDER[a.look] - ORDER[b.look])
    .slice(0, 7);
}

type Pt = readonly [x: number, y: number];
export function pathOf(i: number, n: number, W: number, H: number): readonly [Pt, Pt, Pt, Pt] {
  const f = n < 2 ? 0.4 : i / (n - 1);
  const x0 = W * 0.075 + i * Math.min(20, 110 / n);
  const ye = H * (0.15 + 0.68 * f);
  const xe = W * (0.735 - 0.05 * Math.abs(f - 0.35));
  return [[x0, H + 40], [x0, H * (0.36 + 0.3 * f)], [W * (0.34 + 0.1 * f), ye + H * (0.2 - 0.16 * f)], [xe, ye]];
}
function pointOn(q: ReturnType<typeof pathOf>, t: number): [x: number, y: number, nx: number, ny: number] {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] as const;
  const at = (k: 0 | 1): number => w[0] * q[0][k] + w[1] * q[1][k] + w[2] * q[2][k] + w[3] * q[3][k];
  const slope = (k: 0 | 1): number => 3 * u * u * (q[1][k] - q[0][k]) + 6 * u * t * (q[2][k] - q[1][k]) + 3 * t * t * (q[3][k] - q[2][k]);
  const [dx, dy] = [slope(0), slope(1)];
  const l = Math.hypot(dx, dy) || 1;
  return [at(0), at(1), -dy / l, dx / l];
}
const POWER: Record<Look, number> = { work: 1, wait: 0.6, rest: 0.24, off: 0.12 };

interface Pulse {
  i: number;
  t: number;
}
function draw(cv: HTMLCanvasElement, list: readonly Ribbon[], W: number, H: number, T: number, k: number, pulses: readonly Pulse[] = []): void {
  const g = cv.getContext('2d');
  if (!g) return;
  if (cv.width !== Math.round(W * k)) {
    cv.width = Math.round(W * k);
    cv.height = Math.round(H * k);
  }
  /* The light's own colors, from the design's tokens. */
  const css = getComputedStyle(cv);
  const ink = (name: string, a: number): string => `rgb(${css.getPropertyValue(name).trim()} / ${a})`;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  g.lineCap = 'round';
  const SEG = 46;
  const THREADS = 20;
  list.forEach((a, i) => {
    const path = pathOf(i, list.length, W, H);
    const pw = POWER[a.look];
    const sp = a.look === 'work' ? 1 : 0.25;
    const w0 = Math.min(92, (H / list.length) * 0.72);
    const pts = Array.from({ length: SEG + 1 }, (_, s) => pointOn(path, s / SEG));
    const gr = g.createLinearGradient(path[0][0], H, path[3][0], path[3][1]);
    gr.addColorStop(0, ink('--sv-deep', 0));
    gr.addColorStop(0.22, ink('--sv-deep', 0.75));
    gr.addColorStop(0.72, ink('--sv-mid', 0.95));
    gr.addColorStop(1, a.look === 'wait' ? ink('--sv-wait', 0.9) : ink('--sv-tip', 0.95));
    g.strokeStyle = gr;
    const off = (q: number, s: number): Pt => {
      const t = s / SEG;
      const tw = Math.cos(t * 4.4 - T * 0.32 * sp + i * 1.3) * (0.35 + 0.65 * t);
      const sw = Math.sin(t * 3 - T * 0.25 * sp + i) * 7 * t;
      const e = Math.max(0, (t - 0.82) / 0.18);
      const z = pts[s]!;
      const o = (q * w0 * (0.35 + 0.65 * Math.min(1, t * 2)) * (0.28 + 0.72 * tw) + sw) * (1 - 0.9 * e * e * (3 - 2 * e));
      return [z[0] + z[2] * o, z[1] + z[3] * o];
    };
    /* The cloth: four soft bands, so the fold catches light, then fine threads on top. */
    g.fillStyle = gr;
    for (const [q0, q1, al] of [[-0.5, 0.5, 0.1], [-0.5, -0.12, 0.1], [0.1, 0.5, 0.07], [0.34, 0.5, 0.16]] as const) {
      g.globalAlpha = al * pw;
      g.beginPath();
      for (let s = 0; s <= SEG; s += 1) s ? g.lineTo(...off(q0, s)) : g.moveTo(...off(q0, s));
      for (let s = SEG; s >= 0; s -= 1) g.lineTo(...off(q1, s));
      g.fill();
    }
    for (let j = 0; j <= THREADS; j += 1) {
      const q = j / THREADS - 0.5;
      const edge = Math.abs(q) > 0.46;
      g.globalAlpha = Math.max(0, pw * (edge ? 0.8 : 0.11 + 0.12 * (Math.abs(q) * 2) ** 2 + 0.06 * Math.sin(j * 1.7 + T * 0.4 * sp)));
      g.lineWidth = edge ? 1.6 : 0.9;
      g.beginPath();
      for (let s = 0; s <= SEG; s += 1) s ? g.lineTo(...off(q, s)) : g.moveTo(...off(q, s));
      g.stroke();
    }
    /* A step finished: light runs from the base to the agent. */
    for (const u of pulses) {
      const t = (T - u.t) / 2.6;
      if (u.i !== i || t < 0 || t > 1.05) continue;
      const e = 1 - (1 - Math.min(1, t)) ** 2;
      g.fillStyle = ink('--sv-tip', 1);
      for (let q = 0; q < 26; q += 1) {
        const s = e - q * 0.0055;
        if (s < 0) break;
        const z = pointOn(path, s);
        const sw = Math.sin(s * 3 - T * 0.25 + i) * 7 * s * (s > 0.82 ? Math.max(0, (1 - s) / 0.18) : 1);
        g.globalAlpha = Math.max(0, 0.5 * (1 - q / 26) * (1 - Math.max(0, t - 0.92) * 7));
        g.beginPath();
        g.arc(z[0] + z[2] * sw, z[1] + z[3] * sw, 3.2 - q * 0.1, 0, 7);
        g.fill();
      }
    }
  });
  g.globalAlpha = 1;
}
const still = (): boolean => document.documentElement.classList.contains(p('nomotion')) || (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

export const saverClock = (now: Date): readonly [time: string, day: string] => [now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M/i, ''), now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })];

/** What a saver shows, whole or in its thumbnail. `live` moves. */
/* The design has a rule for the ones that move or dim. */
const LOOK = { work: p('svw-a'), wait: p('svw-a is-wait'), rest: p('svw-a is-rest'), off: p('svw-a is-off') } as const;

export function SaverView({ id, w, h, live = false }: { id: SaverId; w: number; h: number; live?: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [time, day] = saverClock(useMinute());
  const wall = useWall();
  const cv = useRef<HTMLCanvasElement>(null);
  const list = ribbons(state);
  const now = useRef(list);
  now.current = list;
  const pulses = useRef<Pulse[]>([]);
  const born = useRef(0);
  const [done, setDone] = useState<Record<string, number>>({});
  useEffect(() => {
    if (id !== 'work') return;
    void actions.ask('runs.ledger', { from: new Date(new Date().setHours(0, 0, 0, 0)).toISOString(), status: 'done', limit: 500 }).then((l) => {
      const n: Record<string, number> = {};
      for (const r of l?.runs ?? []) n[r.botId] = (n[r.botId] ?? 0) + 1;
      setDone(n);
    });
  }, [actions, id]);
  const looks = list.map((r) => r.bot.id + r.look).join();
  useEffect(() => {
    const el = cv.current;
    if (id !== 'work' || !el) return undefined;
    const k = live ? Math.min(1.5, globalThis.devicePixelRatio || 1) : 1;
    if (!live || still()) {
      draw(el, now.current, w, h, 6, k);
      return undefined;
    }
    born.current ||= performance.now();
    let last = 0;
    let raf = requestAnimationFrame(function step(ts) {
      raf = requestAnimationFrame(step);
      if (ts - last < 32) return;
      last = ts;
      draw(el, now.current, w, h, (ts - born.current) / 1000 + 4, k, pulses.current);
    });
    return () => cancelAnimationFrame(raf);
  }, [id, live, w, h, looks]);
  /* Light runs when an agent really finishes a step. */
  useEffect(() => {
    if (!live || id !== 'work') return undefined;
    let turn = 0;
    return actions.transport.on('step.updated', () => {
      const work = now.current.flatMap((r, i) => (r.look === 'work' ? [i] : []));
      const t = (performance.now() - born.current) / 1000 + 4;
      if (work.length === 0 || (pulses.current.at(-1)?.t ?? -9) > t - 1.2) return;
      pulses.current = [...pulses.current.filter((u) => t - u.t < 4), { i: work[turn++ % work.length]!, t }];
    });
  }, [actions, live, id]);
  if (id === 'clock') {
    return (
      <div className={p('sv-clock')}>
        <span className={p('num')}>{time}</span>
        <small>{day}</small>
      </div>
    );
  }
  if (id === 'drift') {
    return (
      <>
        <div className={p('sv-drift')}>
          <div className={p('lk-bg')} aria-hidden="true" data-wall={wall}>
            <Wallpaper />
          </div>
        </div>
        <div className={p('sv-corner')}>
          <b className={p('num')}>{time}</b>
          <small>{day}</small>
        </div>
      </>
    );
  }
  const waiting = totalPending(state);
  return (
    <div className={p('svw')}>
      <canvas ref={cv} data-svw />
      <div className={p('svw-h')}>
        <b className={p('num')}>{time}</b>
        <small>{day}</small>
      </div>
      {list.map((r, i) => {
        const [x, y] = pathOf(i, list.length, w, h)[3];
        return (
          <div key={r.bot.id} className={LOOK[r.look]} style={{ left: x + 18, top: y }}>
            <BotSigil id={r.bot.id} name={r.bot.name} size={48} />
            <span className={p('two')}>
              <b>{r.bot.name}</b>
              <small>
                {r.words}
                {done[r.bot.id] && r.look !== 'off' ? (
                  <>
                    <i>·</i>
                    <span className={p('num')}>{done[r.bot.id]} done today</span>
                  </>
                ) : null}
              </small>
            </span>
          </div>
        );
      })}
      <div className={p('svw-f')}>
        {waiting > 0 ? <i className={p('pip')} style={{ background: 'var(--amber)' }} /> : null}
        {waiting > 0 ? `${waiting} waiting for you` : 'Nothing needs you'}
      </div>
    </div>
  );
}

const TOUCH = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
let show: ((on: boolean) => void) | null = null;
/** Show it now, from Settings. */
export const previewSaver = (): void => void setTimeout(() => show?.(true), 60);

/** Comes on when nobody has touched anything for a while, and goes at the first touch, to the PIN if there is one. */
export function Saver({ actions }: { actions: Actions }): JSX.Element | null {
  const [on, setOn] = useState(false);
  const { style, after, pin } = saverPrefs.use();
  const lock = useLock();
  const hasPin = lock?.hasPin === true;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    show = setOn;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    let last = Date.now();
    const since = Date.now();
    const touch = (e: Event): void => {
      last = Date.now();
      if (!on) return;
      if (e.type === 'pointermove' && Date.now() - since < 900) return;
      if (e.type === 'keydown' || e.type === 'pointerdown') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      setOn(false);
      if (pin && hasPin) void lockNow(actions);
    };
    for (const t of TOUCH) globalThis.addEventListener(t, touch, { capture: true, passive: false });
    /* By the clock and not one long timer, which a sleeping computer stops. */
    const look = setInterval(() => {
      /* Somebody logging in on a company's page: that page keeps their typing to itself, so nothing is heard of it here. */
      if (!on && document.querySelector('.os-lfslot')) last = Date.now();
      if (on) {
        const s = Math.floor((Date.now() - since) / 20_000) % 4;
        box.current?.style.setProperty('--sx', `${[0, 18, -14, 9][s]}px`);
        box.current?.style.setProperty('--sy', `${[0, -12, 10, 16][s]}px`);
      } else if (after > 0 && Date.now() - last > after * 60_000) setOn(true);
    }, 2_000);
    return () => {
      for (const t of TOUCH) globalThis.removeEventListener(t, touch, { capture: true });
      clearInterval(look);
    };
  }, [actions, on, after, pin, hasPin]);
  useEffect(() => {
    if (!on || !box.current) return undefined;
    const fit = (): void => setSize({ w: box.current!.clientWidth, h: box.current!.clientHeight });
    fit();
    globalThis.addEventListener('resize', fit);
    return () => globalThis.removeEventListener('resize', fit);
  }, [on]);
  if (!on) return null;
  return (
    <div id="saver" ref={box} role="img" aria-label="Screen saver" data-k={style}>
      {size.w > 0 ? <SaverView id={style} w={size.w} h={size.h} live /> : null}
    </div>
  );
}
