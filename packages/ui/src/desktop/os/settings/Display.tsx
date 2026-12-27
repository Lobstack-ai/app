import { useEffect, useRef, useState } from 'react';
import type { Screen, ScreensState } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { setZoom, zoomLevel } from '../../../lib/zoom.js';
import { isDesktopShell } from '../../../lib/platform.js';
import { changeMachine, openSystemSettings, useMachine } from '../../machine.js';
import { mirrorPrefs, sawScreens } from '../../mirror.js';
import { p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { nightPrefs } from '../../prefs.js';
import { WallThumb } from '../../Wall.js';
import { Scard, Seg, Sh3, Slider, Srow, Tog, Trow, useAsk, useDo } from './rows.js';

/** System › Display: the screens as they stand on the desk, how big things are, brightness and Night Light. */

const SCALES = [100, 125, 150, 175].map((n) => [n, `${n}%`] as const);

export function Display(): JSX.Element {
  const actions = useActions();
  const machine = useMachine();
  const run = useDo();
  const { got, put, again } = useAsk('machine.screens', {});
  const [on, setOn] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [size, setSize] = useState(() => Math.round(zoomLevel() * 100));
  const night = nightPrefs.use();
  const { hide } = mirrorPrefs.use();
  useEffect(() => void (got && sawScreens(got)), [got]);
  const screens = got?.screens ?? [];
  const main = screens.find((s) => s.main) ?? screens[0];
  const at = screens.find((s) => s.id === on) ?? main;
  const two = screens.length > 1;
  const same = got?.mode === 'same';
  const change = async (params: { id: string; main?: true; x?: number; y?: number; hz?: number }): Promise<void> => {
    const next = await run('machine.screen', params, 'display');
    if (next) put(next);
  };
  const bright = machine?.brightness;
  const rates = at?.rates ?? [];
  return (
    <>
      {got && screens.length > 0 ? <Arrange state={got} on={at?.id ?? ''} pick={setOn} move={(id, x, y) => void change({ id, x, y })} /> : null}
      {two && !same ? <p className={p('muted ds-t')}>Drag a screen beside, above or below the other, to match your desk</p> : null}
      {two && at ? (
        <Scard>
          <Srow
            end={
              <Seg
                className={p('pr-seg')}
                label="What the screens show"
                value={got!.mode}
                options={[
                  ['more', 'More Space'],
                  ['same', 'Same on Both'],
                ]}
                onPick={(mode) => void run('machine.screenMode', { mode }, 'display').then((s) => s && put(s))}
              />
            }
          >
            Use {(screens.find((s) => !s.main) ?? at).name} for
          </Srow>
          {same ? (
            <Srow note="Someone may be watching. They wait in Approvals" end={<Tog on={hide} label="Keep agents’ questions off the screens" onChange={(on) => mirrorPrefs.set({ hide: on })} />}>
              Keep agents’ questions off the screens
            </Srow>
          ) : null}
        </Scard>
      ) : null}
      {at ? (
        <div className={p('ds-hd')}>
          <span className={p('two grow')}>
            <b>{at.name}</b>
            <small className={p('muted')}>{!two ? (at.builtIn ? 'Built into this computer' : 'Plugged in to this computer') : at.main ? (same ? 'Built into this computer' : 'Main screen. The dock and agents’ questions are here') : same ? 'Shows the same as the main screen' : 'Other apps’ windows go here. LobstackOS opens on the main screen'}</small>
          </span>
          {two ? (
            at.main || same ? null : <Btn onClick={() => void change({ id: at.id, main: true })}>Move the Dock Here</Btn>
          ) : (
            <Btn
              disabled={looking}
              onClick={() => {
                setLooking(true);
                void again().then(() => {
                  setLooking(false);
                  void actions.transport.request('machine.screens', {}).then((s) => {
                    put(s);
                    if (s.screens.length < 2) actions.store.toast('info', 'No other screen is plugged in');
                  }, () => undefined);
                });
              }}
            >
              {looking ? 'Looking…' : 'Look for a Screen'}
            </Btn>
          )}
        </div>
      ) : null}

      <Scard>
        <Srow
          note="Bigger makes text, windows and buttons larger"
          end={
            <Seg
              className={p('s4')}
              label="Size of everything"
              value={size}
              options={SCALES}
              onPick={(n) => {
                if (!isDesktopShell()) return actions.store.toast('info', 'In a web browser, the browser’s own zoom does this. Press Ctrl and +');
                void setZoom(n / 100).then(() => setSize(Math.round(zoomLevel() * 100)));
              }}
            />
          }
        >
          Size of everything
        </Srow>
        {bright && (!at || at.main || at.builtIn) ? (
          <Srow end={<Slider label="Brightness" min={5} value={bright.level} width={200} onChange={(brightness) => void changeMachine(actions, { brightness })} />}>Brightness</Srow>
        ) : (
          <Srow note="This screen’s brightness is set with the buttons on the screen" end={<Btn kind="ghost" onClick={() => void openSystemSettings(actions, 'display')}>Open Settings</Btn>}>
            Brightness
          </Srow>
        )}
        {at && at.hz > 0 ? (
          <Srow end={rates.length > 1 ? <Pick label="Refresh rate" value={String(at.hz)} options={rates.map((r) => [String(r), `${r} Hz`] as const)} onPick={(hz) => void change({ id: at.id, hz: Number(hz) })} /> : <span className={p('muted')}>{at.hz} Hz</span>}>Refresh rate</Srow>
        ) : null}
      </Scard>

      <Sh3>Night Light</Sh3>
      <Scard>
        <Trow name="Night light" note="Warmer colors, easier on your eyes at night" on={night.on} onChange={(on) => nightPrefs.set({ on })} />
        <Srow
          end={
            <Seg
              className={p('s3')}
              label="When"
              value={night.when}
              options={[
                ['sunset', 'Sunset to Sunrise'],
                ['always', 'Always'],
                ['custom', '9 PM to 7 AM'],
              ]}
              onPick={(when) => nightPrefs.set({ when })}
            />
          }
        >
          When
        </Srow>
      </Scard>
    </>
  );
}


interface Box { x: number; y: number; w: number; h: number }

/** Where a dragged screen lands: against the side of the other it is nearest to, in line where it was let go. */
export function landing(moved: Box, still: Box): { x: number; y: number } {
  const dx = moved.x + moved.w / 2 - (still.x + still.w / 2);
  const dy = moved.y + moved.h / 2 - (still.y + still.h / 2);
  const slide = (v: number, size: number, from: number, other: number): number => Math.round(Math.max(from - size + 1, Math.min(from + other - 1, v)));
  if (Math.abs(dx) / (moved.w + still.w) > Math.abs(dy) / (moved.h + still.h)) return { x: dx > 0 ? still.x + still.w : still.x - moved.w, y: slide(moved.y, moved.h, still.y, still.h) };
  return { x: slide(moved.x, moved.w, still.x, still.w), y: dy > 0 ? still.y + still.h : still.y - moved.h };
}

/** The screens, drawn small. Drag one, or use the arrow keys. */
function Arrange({ state, on, pick, move }: { state: ScreensState; on: string; pick: (id: string) => void; move: (id: string, x: number, y: number) => void }): JSX.Element {
  const actions = useActions();
  const [held, setHeld] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const start = useRef<{ x: number; y: number; id: string; far: boolean } | null>(null);
  const { screens } = state;
  const same = state.mode === 'same';
  const shown = same ? screens.map((s, i) => ({ ...s, x: i === 0 ? 0 : screens.slice(0, i).reduce((n, q) => n + q.w, 0), y: 0 })) : screens;
  const left = Math.min(...shown.map((s) => s.x));
  const top = Math.min(...shown.map((s) => s.y));
  const wide = Math.max(...shown.map((s) => s.x + s.w)) - left;
  const high = Math.max(...shown.map((s) => s.y + s.h)) - top;
  const many = screens.length > 1;
  const k = many ? Math.min(460 / wide, 190 / high) : 216 / wide;
  const gap = many ? 6 : 0;
  const near = (s: Screen): Screen | undefined => shown.filter((o) => o.id !== s.id).sort((a, b) => dist(a, s) - dist(b, s))[0];
  const drop = (s: Screen, dx: number, dy: number): void => {
    const still = near({ ...s, x: s.x + dx, y: s.y + dy });
    if (!still || same) return;
    if (!state.canSet) {
      actions.store.toast('warn', 'This system arranges its screens itself', { label: 'Open Settings', run: () => void openSystemSettings(actions, 'display') });
      return;
    }
    const to = landing({ ...s, x: s.x + dx, y: s.y + dy }, still);
    if (to.x !== s.x || to.y !== s.y) move(s.id, to.x, to.y);
  };
  return (
    <div className={p('ds-arr')}>
      <div className={p('ds-in')} style={{ width: Math.round(wide * k) + gap, height: Math.round(high * k) + (many && high > Math.max(...shown.map((s) => s.h)) ? gap : 0) }}>
        {shown.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className={p('ds-m', s.id === on && 'on')}
            aria-label={`${s.name}${s.main ? ', main screen' : ''}${many && !same ? '. Drag to move it' : ''}`}
            aria-pressed={s.id === on}
            style={{
              left: (s.x - left) * k + (s.x > left ? gap : 0),
              top: (s.y - top) * k + (s.y - top >= (near(s)?.h ?? Infinity) ? gap : 0),
              width: s.w * k,
              height: s.h * k,
              ...(held?.id === s.id ? { transform: `translate(${held.dx}px, ${held.dy}px)`, zIndex: 2 } : {}),
            }}
            onClick={() => !start.current?.far && pick(s.id)}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              start.current = { x: e.clientX, y: e.clientY, id: s.id, far: false };
              if (many && !same) e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const b = start.current;
              if (!b || b.id !== s.id || !e.buttons || !many || same) return;
              const [dx, dy] = [e.clientX - b.x, e.clientY - b.y];
              if (Math.abs(dx) + Math.abs(dy) > 4) b.far = true;
              if (b.far) setHeld({ id: s.id, dx, dy });
            }}
            onPointerUp={() => {
              const h = held;
              setHeld(null);
              if (h && Math.abs(h.dx) + Math.abs(h.dy) > 12) drop(s, h.dx / k, h.dy / k);
            }}
            onKeyDown={(e) => {
              const way = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
              const other = near(s);
              if (!way || !other || same) return;
              e.preventDefault();
              e.stopPropagation();
              drop({ ...s, x: other.x, y: other.y }, way[0]! * (s.w + other.w), way[1]! * (s.h + other.h));
            }}
          >
            <WallThumb />
            <b>{i + 1}</b>
            {many && s.main && !same ? <i className={p('ds-dk')} /> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
const dist = (a: Box, b: Box): number => Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2);
