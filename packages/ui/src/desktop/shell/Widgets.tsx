import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useActions, useAppState, type Actions } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { formatCents } from '../../lib/format.js';
import { calendarAt, startsAt, useAgenda } from '../agenda.js';
import { doing } from '../agentsNow.js';
import { G, p } from '../p.js';
import { Pop, type MenuRow } from '../parts.js';
import { widgets, type WidgetId } from '../prefs.js';
import { useMinute } from './Bar.js';
import { goApp } from '../goApp.js';
import { goSettings } from './goSettings.js';
import { Ask, Computer, Done, Focus, Mail, Month, Next, Shelf, Spend } from './MoreWidgets.js';
import './widgets.css';

/** Small and live, on the wallpaper. Each opens the app it belongs to. They come from the Store, and Settings › Desktop and Dock keeps the ones you have. */

export type WidgetKind = 'Your Day' | 'Your Agents' | 'Money and Mail' | 'This Computer';
export const WIDGETS: Record<WidgetId, { name: string; note: string; kind: WidgetKind; w: number; h: number }> = {
  ask: { name: 'Ask', note: 'Type a job, and the right agent takes it', kind: 'Your Agents', w: 280, h: 112 },
  waiting: { name: 'Approvals', note: 'What needs your yes', kind: 'Your Agents', w: 280, h: 176 },
  agents: { name: 'Agents', note: 'Who’s working on what', kind: 'Your Agents', w: 280, h: 232 },
  next: { name: 'Up Next', note: 'What agents will do on their own, and when', kind: 'Your Agents', w: 280, h: 188 },
  done: { name: 'Done Today', note: 'What agents finished', kind: 'Your Agents', w: 280, h: 188 },
  clock: { name: 'Clock', note: 'The time and date', kind: 'Your Day', w: 280, h: 116 },
  today: { name: 'Today', note: 'What’s next on your calendar', kind: 'Your Day', w: 280, h: 196 },
  month: { name: 'Month', note: 'The whole month, with your busy days marked', kind: 'Your Day', w: 280, h: 272 },
  timer: { name: 'Timer', note: 'Five minutes, or a stretch of quiet work', kind: 'Your Day', w: 280, h: 148 },
  note: { name: 'Note', note: 'A sticky note, kept on this computer', kind: 'Your Day', w: 280, h: 200 },
  mail: { name: 'Mail', note: 'The newest you haven’t read', kind: 'Money and Mail', w: 280, h: 212 },
  spend: { name: 'Spending', note: 'Models and payments, this month and by day', kind: 'Money and Mail', w: 280, h: 188 },
  money: { name: 'Money Sent', note: 'What agents sent today, and what’s left', kind: 'Money and Mail', w: 280, h: 132 },
  computer: { name: 'This Computer', note: 'How hard it’s working, and the room left', kind: 'This Computer', w: 280, h: 204 },
  shelf: { name: 'Your Shelf', note: 'What you’ve earned here, and what’s next', kind: 'This Computer', w: 280, h: 124 },
};
export const WIDGET_KINDS: readonly WidgetKind[] = ['Your Agents', 'Your Day', 'Money and Mail', 'This Computer'];

export function widgetClass(id: WidgetId): string {
  const [clock, money, note] = [id === 'clock', id === 'money', id === 'note'];
  return p('dw', clock && 'dw-clock', money && 'dw-money', note && 'dw-note');
}

/** Put one on the desktop, or take it off. */
export function flipWidget(id: WidgetId, actions: Actions, screen: { w: number; h: number }): void {
  const was = widgets.get().list;
  const there = was.some((w) => w.id === id);
  widgets.set({ list: there ? was.filter((w) => w.id !== id) : [...was, { id, ...freePlace(id, was, screen) }] });
  actions.store.toast('info', `${WIDGETS[id].name} is ${there ? 'off' : 'on'} the desktop`, { label: 'Undo', run: () => widgets.set({ list: was }) });
}
/** Where new ones come from. */
export const moreWidgets = (actions: Actions): void => actions.store.set({ apps: { filter: 'all', shelf: 'looks', sub: 'Widgets' } });

/** The first free place, from the top right. */
export function freePlace(id: WidgetId, taken: ReadonlyArray<{ id: WidgetId; x: number; y: number }>, screen: { w: number; h: number }): { x: number; y: number } {
  const { w, h } = WIDGETS[id];
  let x = screen.w - w - 24;
  let y = 56;
  const hit = (): boolean => taken.some((t) => x < t.x + WIDGETS[t.id].w + 12 && x + w + 12 > t.x && y < t.y + WIDGETS[t.id].h + 12 && y + h + 12 > t.y);
  while (hit()) {
    y += 4;
    if (y + h <= screen.h - 96) continue;
    y = 56;
    x -= 4;
    /* No room left anywhere: on top, a little in from the corner, where it can be dragged from. */
    if (x < 8) return { x: screen.w - w - 48, y: 80 };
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
    spend: () => goSettings(actions, 'spending'),
    month: () => calendarAt.open(),
    next: () => actions.setView({ kind: 'routines' }),
    done: () => {
      onLobstack();
      actions.setView({ kind: 'work' });
    },
    mail: () => goApp('mail'),
    computer: () => goSettings(actions, 'system'),
    shelf: () => actions.store.set({ apps: { filter: 'all', shelf: 'shelf' } }),
  };
  const off = (id: WidgetId): void => flipWidget(id, actions, screen);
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
      : go[id]
        ? { label: 'Open', note: 'Enter', run: () => go[id]?.() }
        : { label: 'Open the Store', run: () => moreWidgets(actions) },
    { label: 'Remove Widget', note: 'Delete', run: () => off(id) },
    null,
    { label: 'Add Another Widget…', run: () => moreWidgets(actions) },
  ];
  return (
    <div id="dwidgets">
      {list.map((it) => {
        const { name, w, h } = WIDGETS[it.id];
        const at = held?.id === it.id ? held : { x: Math.max(8, Math.min(screen.w - w - 8, it.x)), y: Math.max(40, Math.min(screen.h - h - 8, it.y)) };
        return (
          <section
            key={it.id}
            className={`${widgetClass(it.id)} ${p(held?.id === it.id && 'mv')}`.trim()}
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
              const pressed = e.target as Element;
              if (e.button !== 0 || pressed.closest('button, input') || (pressed instanceof HTMLTextAreaElement && document.activeElement === pressed)) return;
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

export const Top = ({ children, end }: { children: ReactNode; end?: ReactNode }): JSX.Element => (
  <div className={p('dw-h')}>
    <b>{children}</b>
    {end}
  </div>
);
export const BODY: Record<WidgetId, () => JSX.Element> = {
  clock: () => <Clock />,
  today: () => <Today />,
  waiting: () => <Waiting />,
  agents: () => <Agents />,
  money: () => <Money />,
  note: () => <Note />,
  month: () => <Month />,
  ask: () => <Ask />,
  spend: () => <Spend />,
  next: () => <Next />,
  done: () => <Done />,
  mail: () => <Mail />,
  computer: () => <Computer />,
  timer: () => <Focus />,
  shelf: () => <Shelf />,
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
const DAY = 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4';
const PERSON = 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0';
export const TICK = 'M5 12l5 5L20 7';
/** Nothing to show, in the middle of the room it leaves. */
export const None = ({ i, children }: { i: string; children: ReactNode }): JSX.Element => (
  <p className="os-w-none">
    <G d={i} s={22} />
    {children}
  </p>
);
function Today(): JSX.Element {
  const now = useMinute();
  const next = useAgenda(1)
    .filter((e) => !e.allDay && startsAt(e).getTime() > now.getTime() - 15 * 60_000 && startsAt(e).toDateString() === now.toDateString())
    .slice(0, 3);
  return (
    <>
      <Top>Today</Top>
      {next.length === 0 ? <None i={DAY}>Nothing else today</None> : null}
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
      {n === 0 ? <None i={TICK}>Nothing needs you</None> : null}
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
      {bots.length === 0 ? <None i={PERSON}>No agents yet</None> : null}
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
