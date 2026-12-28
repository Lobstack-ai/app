import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useActions, useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { formatCents } from '../../lib/format.js';
import { calendarAt, startsAt, useAgenda } from '../agenda.js';
import { doing } from '../agentsNow.js';
import { p } from '../p.js';
import { Pop, type MenuRow } from '../parts.js';
import { widgets, type WidgetId } from '../prefs.js';
import { useMinute } from './Bar.js';
import { goSettings } from './goSettings.js';

/** Small and live, on the wallpaper. Each opens the app it belongs to. Settings › Desktop and Dock puts them here. */

export const WIDGETS: Record<WidgetId, { name: string; note: string; w: number; h: number }> = {
  clock: { name: 'Clock', note: 'The time and date', w: 232, h: 116 },
  today: { name: 'Today', note: 'What’s next on your calendar', w: 280, h: 196 },
  waiting: { name: 'Approvals', note: 'What needs your yes', w: 280, h: 176 },
  agents: { name: 'Agents', note: 'Who’s working on what', w: 280, h: 232 },
  money: { name: 'Money', note: 'What agents sent today', w: 232, h: 132 },
  note: { name: 'Note', note: 'A sticky note, kept on this computer', w: 232, h: 200 },
};

/** The first free place, from the top right. */
export function freePlace(id: WidgetId, taken: ReadonlyArray<{ id: WidgetId; x: number; y: number }>, screen: { w: number; h: number }): { x: number; y: number } {
  const { w, h } = WIDGETS[id];
  let x = screen.w - w - 24;
  let y = 56;
  const hit = (): boolean => taken.some((t) => x < t.x + WIDGETS[t.id].w + 12 && x + w + 12 > t.x && y < t.y + WIDGETS[t.id].h + 12 && y + h + 12 > t.y);
  for (let tries = 0; hit() && tries < 3000; tries += 1) {
    y += 8;
    if (y + h > screen.h - 96) {
      y = 56;
      x -= 32;
    }
  }
  return { x, y };
}

export function Widgets({ screen, onLobstack }: { screen: { w: number; h: number }; onLobstack: () => void }): JSX.Element | null {
  const actions = useActions();
  const { list } = widgets.use();
  const [held, setHeld] = useState<{ id: WidgetId; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ id: WidgetId; x: number; y: number } | null>(null);
  if (list.length === 0) return null;
  const go: Partial<Record<WidgetId, () => void>> = {
    clock: () => calendarAt.open(),
    today: () => calendarAt.open(),
    waiting: () => {
      onLobstack();
      actions.setView({ kind: 'approvals' });
    },
    agents: () => actions.setView({ kind: 'agents' }),
    money: () => goSettings(actions, 'spending'),
  };
  const off = (id: WidgetId): void => {
    const was = widgets.get().list;
    widgets.set({ list: was.filter((x) => x.id !== id) });
    actions.store.toast('info', `${WIDGETS[id].name} is off the desktop`, { label: 'Undo', run: () => widgets.set({ list: was }) });
  };
  const rows = (id: WidgetId): MenuRow[] => [
    id === 'note'
      ? {
          label: 'Clear the Note',
          run: () => {
            const { note } = widgets.get();
            widgets.set({ note: '' });
            actions.store.toast('info', 'Note cleared', { label: 'Undo', run: () => widgets.set({ note }) });
          },
        }
      : { label: 'Open', note: 'Enter', run: () => go[id]?.() },
    { label: 'Remove Widget', note: 'Delete', run: () => off(id) },
    null,
    { label: 'Add Another Widget…', run: () => goSettings(actions, 'desktop') },
  ];
  return (
    <div id="dwidgets">
      {list.map((it) => {
        const { name, w, h } = WIDGETS[it.id];
        const [clock, money, note] = [it.id === 'clock', it.id === 'money', it.id === 'note'];
        const at = held?.id === it.id ? held : { x: Math.max(8, Math.min(screen.w - w - 8, it.x)), y: Math.max(40, Math.min(screen.h - h - 8, it.y)) };
        return (
          <section
            key={it.id}
            className={p('dw', clock && 'dw-clock', money && 'dw-money', note && 'dw-note', held?.id === it.id && 'mv')}
            tabIndex={0}
            aria-label={name}
            style={{ left: at.x, top: at.y, width: w, height: h }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenu({ id: it.id, x: e.clientX, y: e.clientY });
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === 'Enter') go[it.id]?.();
              if (e.key === 'Delete') off(it.id);
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target instanceof HTMLTextAreaElement && document.activeElement === e.target)) return;
              const el = e.currentTarget;
              const from = { x: e.clientX, y: e.clientY };
              let to: { x: number; y: number } | null = null;
              const move = (ev: PointerEvent): void => {
                if (!to && Math.abs(ev.clientX - from.x) + Math.abs(ev.clientY - from.y) < 5) return;
                if (!to) el.setPointerCapture(ev.pointerId);
                const snap = (v: number, least: number, most: number): number => Math.round(Math.max(least, Math.min(most, v)) / 8) * 8;
                to = { x: snap(at.x + ev.clientX - from.x, 8, screen.w - w - 8), y: snap(at.y + ev.clientY - from.y, 40, screen.h - h - 8) };
                setHeld({ id: it.id, ...to });
              };
              const up = (): void => {
                globalThis.removeEventListener('pointermove', move);
                globalThis.removeEventListener('pointerup', up);
                globalThis.removeEventListener('pointercancel', up);
                setHeld(null);
                if (to) widgets.set({ list: widgets.get().list.map((x) => (x.id === it.id ? { ...x, ...to } : x)) });
                else if (it.id !== 'note') go[it.id]?.();
              };
              globalThis.addEventListener('pointermove', move);
              globalThis.addEventListener('pointerup', up);
              globalThis.addEventListener('pointercancel', up);
            }}
          >
            {BODY[it.id]()}
          </section>
        );
      })}
      {menu ? <Pop at={menu} rows={rows(menu.id)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

const Top = ({ children, end }: { children: ReactNode; end?: ReactNode }): JSX.Element => (
  <div className={p('dw-h')}>
    <b>{children}</b>
    {end}
  </div>
);
const BODY: Record<WidgetId, () => JSX.Element> = {
  clock: () => <Clock />,
  today: () => <Today />,
  waiting: () => <Waiting />,
  agents: () => <Agents />,
  money: () => <Money />,
  note: () => <Note />,
};

function Clock(): JSX.Element {
  const now = useMinute();
  return (
    <>
      <b className={p('dw-t num')}>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</b>
      <span className={p('muted')}>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
    </>
  );
}
function Today(): JSX.Element {
  const now = useMinute();
  const next = useAgenda(1)
    .filter((e) => !e.allDay && startsAt(e).getTime() > now.getTime() - 15 * 60_000 && startsAt(e).toDateString() === now.toDateString())
    .slice(0, 3);
  return (
    <>
      <Top>Today</Top>
      {next.length === 0 ? <p className={p('muted')}>Nothing else today</p> : null}
      {next.map((e) => (
        <div key={e.id + e.start} className={p('dw-r')}>
          <i style={{ background: 'var(--blue)' }} />
          <span className={p('clip grow')}>{e.title}</span>
          <small className={p('muted num')}>{startsAt(e).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</small>
        </div>
      ))}
    </>
  );
}
function Waiting(): JSX.Element {
  const state = useAppState();
  const n = totalPending(state);
  return (
    <>
      <Top end={n > 0 ? <span className={p('num dw-n')}>{n}</span> : null}>Approvals</Top>
      {n === 0 ? <p className={p('muted')}>Nothing needs you</p> : null}
      {state.pendingApprovals.slice(0, 2).map((a) => (
        <div key={a.id} className={p('dw-r')}>
          <BotSigil id={a.botId} name={state.bots.find((b) => b.id === a.botId)?.name ?? ''} size={24} />
          <span className={p('clip grow')}>{a.intention}</span>
        </div>
      ))}
    </>
  );
}
function Agents(): JSX.Element {
  const state = useAppState();
  const bots = state.bots.filter((b) => !b.archived).slice(0, 4);
  return (
    <>
      <Top>Agents</Top>
      {bots.length === 0 ? <p className={p('muted')}>No agents yet</p> : null}
      {bots.map((b) => (
        <div key={b.id} className={p('dw-r')}>
          <BotSigil id={b.id} name={b.name} size={24} />
          <span className={p('grow')}>{b.name}</span>
          <small className={p('muted clip')}>{doing(state, b).words}</small>
        </div>
      ))}
    </>
  );
}
function Money(): JSX.Element {
  const actions = useActions();
  const [now, setNow] = useState<{ sent: number; limit: number }>({ sent: 0, limit: 0 });
  const minute = useMinute();
  useEffect(() => {
    let live = true;
    void actions.ask('money.spending', {}).then((s) => live && s && setNow({ sent: s.todayUsd, limit: s.limitUsd }));
    return () => {
      live = false;
    };
  }, [actions, minute]);
  return (
    <>
      <Top>Money Sent Today</Top>
      <b className={p('dw-m num')}>{formatCents(now.sent)}</b>
      <div className={p('pbar')}>
        <i style={{ width: `${now.limit > 0 ? Math.min(100, (now.sent / now.limit) * 100) : 0}%` }} />
      </div>
      <small className={p('muted num')}>{`${formatCents(Math.max(0, now.limit - now.sent))} left of ${formatCents(now.limit).replace(/\.00$/, '')}`}</small>
    </>
  );
}
function Note(): JSX.Element {
  const { note } = widgets.use();
  const box = useRef<HTMLTextAreaElement>(null);
  return <textarea ref={box} aria-label="Note" placeholder="Write something" spellCheck={false} value={note} onChange={(e) => widgets.set({ note: e.target.value })} />;
}
