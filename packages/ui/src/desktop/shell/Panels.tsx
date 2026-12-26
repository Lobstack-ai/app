import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CalendarEvent, RunSummary } from '@harness/core';
import { applyTheme, useActions, useAppState } from '../../state/app.js';
import { botById, totalPending } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { useNotifyPrefs, writePrefs } from '../../lib/notify.js';
import { workName } from '../../lib/runtimes.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { useNext } from '../agenda.js';
import { deskApp } from '../apps.js';
import { stopEveryone, useOverview } from '../agentsNow.js';
import type { Glyph } from '../glyphs.js';
import { changeMachine, openSystemSettings, readMachine, useMachine } from '../machine.js';
import { AppIcon, G, Mark, p } from '../p.js';
import { Toggle, Two } from '../parts.js';
import { frameOf, type Area, type Desk, type Space } from '../windows.js';
import { useBattery, useOnline } from './Bar.js';

/** What drops from the bar: workspaces, quick settings, notifications. */

/** A panel that goes away when you press anywhere else. */
function Panel({ id, label, onClose, children }: { id: string; label: string; onClose: () => void; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent): void => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest('[data-panel], #tbmenu')) onClose();
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, [onClose]);
  return (
    <div id={id} ref={box} role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

const windows = (n: number): string => (n === 0 ? 'No windows' : n === 1 ? '1 window' : `${n} windows`);
export const windowsIn = (desk: Desk, s: Space): string => windows(desk.wins.filter((w) => w.space === s.id).length);

/** A small picture of a workspace: its wallpaper, and where each window is. */
export function Mini({ desk, space, area, width, height }: { desk: Desk; space: string; area: Area; width: number; height: number }): JSX.Element {
  const k = width / area.w;
  return (
    <span className={p('ws-m wthumb wt-fold')} style={{ width, height }}>
      <img src={document.documentElement.dataset.theme === 'light' ? '/desktop/drift-light.webp' : '/desktop/drift-dark.webp'} alt="" draggable={false} />
      {desk.wins
        .filter((w) => w.space === space && !w.min)
        .sort((a, b) => a.z - b.z)
        .map((w) => {
          const f = frameOf(w, area);
          const s = Math.round(Math.max(10, Math.min(24, Math.min(f.w * k, f.h * k) * 0.36)));
          return (
            <i key={w.app} style={{ left: f.x * k, top: (f.y + 32) * k, width: f.w * k, height: f.h * k }}>
              <AppIcon src={deskApp(w.app).icon} size={s} />
            </i>
          );
        })}
    </span>
  );
}

export function Workspaces({ desk, area, onGo, onNew, onOverview, onClose }: { desk: Desk; area: Area; onGo: (id: string) => void; onNew: () => void; onOverview: () => void; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const agents = state.bots.filter((b) => !b.archived).length;
  const then = (run: () => void) => (): void => {
    onClose();
    run();
  };
  return (
    <Panel id="envmenu" label="Workspaces" onClose={onClose}>
      <div className={p('sm muted ws-mh')}>Workspaces</div>
      {desk.spaces.map((s) => {
        const on = s.id === desk.active;
        return (
          <button key={s.id} type="button" className={p('envrow', on && 'on')} aria-current={on} onClick={then(() => onGo(s.id))}>
            <Mini desk={desk} space={s.id} area={area} width={52} height={29} />
            <span className={p('two grow')} style={{ textAlign: 'left' }}>
              <b style={{ fontWeight: 500 }} className={p('clip')}>
                {s.name}
              </b>
              <small>{windowsIn(desk, s)}</small>
            </span>
            {on ? (
              <span className={p('mk')}>
                <G i="check" s={16} />
              </span>
            ) : null}
          </button>
        );
      })}
      <button type="button" className={p('envrow')} onClick={then(onNew)}>
        <G i="plus" s={18} />
        <span className={p('grow')} style={{ textAlign: 'left' }}>
          New Workspace
        </span>
      </button>
      <button type="button" className={p('envrow')} onClick={then(onOverview)}>
        <G i="apps" s={18} />
        <span className={p('grow')} style={{ textAlign: 'left' }}>
          Overview
        </span>
        <span className={p('mk')}>F3</span>
      </button>
      <div className={p('sep')} />
      <div className={p('sm muted ws-mh')} style={{ padding: '6px 10px 8px' }}>
        On This Computer
      </div>
      {state.workspaces.map((w) => {
        const on = w.id === state.activeWorkspaceId;
        return (
          <button key={w.id} type="button" className={p('envrow', on && 'on')} aria-current={on} onClick={then(() => (on ? undefined : void actions.switchWorkspace(w.id)))}>
            <span className={p('sico')}>
              <G i="desk" s={18} />
            </span>
            <span className={p('two grow')} style={{ textAlign: 'left' }}>
              <b style={{ fontWeight: 500 }} className={p('clip')}>
                {w.name.trim() || 'This computer'}
              </b>
              <small>{on ? (agents === 1 ? '1 agent' : `${agents} agents`) : 'Its own agents, files and receipts'}</small>
            </span>
            {on && pending > 0 ? (
              <small style={{ color: 'var(--amber)' }}>
                <span className={p('pip')} style={{ background: 'currentColor', marginRight: 6 }} />
                {pending === 1 ? '1 approval' : `${pending} approvals`}
              </small>
            ) : null}
            {on ? <G i="check" s={16} /> : <span style={{ width: 16 }} />}
          </button>
        );
      })}
      <div className={p('sep')} />
      <button type="button" className={p('envrow')} onClick={then(() => actions.setView({ kind: 'new_workspace' }))}>
        <G i="plus" s={18} />
        <span>Add Another Company</span>
      </button>
      <button type="button" className={p('envrow')} onClick={then(() => actions.store.openSettings('devices'))}>
        <G i="link" s={18} />
        <span>Phones and Other Computers</span>
      </button>
      <div className={p('sm muted')} style={{ padding: '8px 10px 4px', lineHeight: '17px' }}>
        Each company has its own agents, files and receipts
      </div>
    </Panel>
  );
}

function Quick({ i, name, note, on, onPress }: { i: Glyph; name: string; note: string; on: boolean; onPress?: () => void }): JSX.Element {
  const inside = (
    <>
      <span className={p('ccq-i')}>
        <G i={i} s={16} />
      </span>
      <Two note={note}>{name}</Two>
    </>
  );
  return onPress ? (
    <button type="button" className={p('cc-tile cc-q', on && 'on')} aria-pressed={on} onClick={onPress}>
      {inside}
    </button>
  ) : (
    <span className={p('cc-tile cc-q', on && 'on')}>{inside}</span>
  );
}

/** A slider with its picture, which is a button where there is something to press. */
export function Slide({ i, label, value, min = 0, press, onPress, onChange }: { i: Glyph; label: string; value: number; min?: number; press?: string; onPress?: () => void; onChange: (v: number) => void }): JSX.Element {
  return (
    <div className={p('row g8')}>
      {onPress ? (
        <button type="button" className="os-bare" aria-label={press} title={press} onClick={onPress}>
          <G i={i} s={16} />
        </button>
      ) : (
        <G i={i} s={16} />
      )}
      <input type="range" className={p('grow')} min={min} max={100} value={value} aria-label={label} style={{ '--p': `${((value - min) / (100 - min)) * 100}%` } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function QuickSettings({ onClose }: { onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const prefs = useNotifyPrefs();
  const online = useOnline();
  const battery = useBattery();
  const overview = useOverview();
  const working = overview?.working.length ?? 0;
  const machine = useMachine();
  useEffect(() => void readMachine(actions), [actions]);
  const change = (c: Parameters<typeof changeMachine>[1]): void => void changeMachine(actions, c);
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme !== 'light');
  const theme = (to: 'light' | 'dark'): void => {
    applyTheme(to);
    setDark(to === 'dark');
  };
  return (
    <Panel id="cc" label="Quick settings" onClose={onClose}>
      <div className={p('cc-grid')}>
        <div className={p('cc-two')}>
          {machine?.wifi ? (
            <Quick i={machine.wifi.on ? 'wifi' : 'wifioff'} name="Wi-Fi" note={!machine.wifi.on ? 'Off' : (machine.wifi.ssid ?? (online ? 'On' : 'Not connected'))} on={machine.wifi.on} onPress={() => change({ wifi: !machine.wifi!.on })} />
          ) : (
            <Quick i={online ? 'wifi' : 'wifioff'} name="Internet" note={online ? 'Connected' : 'Not connected'} on={online} />
          )}
          {machine?.bluetooth ? (
            <Quick
              i="bt"
              name="Bluetooth"
              note={!machine.bluetooth.on ? 'Off' : machine.bluetooth.connected.length === 1 ? machine.bluetooth.connected[0]! : machine.bluetooth.connected.length > 1 ? `${machine.bluetooth.connected.length} connected` : 'On'}
              on={machine.bluetooth.on}
              onPress={() => (machine.bluetooth!.canSet ? change({ bluetooth: !machine.bluetooth!.on }) : void openSystemSettings(actions, 'bluetooth'))}
            />
          ) : battery ? (
            <Quick i="battery" name={`${Math.round(battery.level * 100)}%`} note={battery.charging ? 'Charging' : 'On battery'} on={battery.charging} />
          ) : (
            <Quick i="desk" name="Lobstack" note={state.status === 'open' ? 'Running' : 'Not running'} on={state.status === 'open'} />
          )}
        </div>
        {machine?.sound || machine?.brightness ? (
          <div className={p('cc-tile')}>
            {machine.sound ? (
              <>
                <div className={p('cap0')}>Sound</div>
                <Slide i={machine.sound.muted ? 'mute' : 'vol'} label="Volume" value={machine.sound.muted ? 0 : machine.sound.level} press={machine.sound.muted ? 'Turn sound on' : 'Mute'} onPress={() => change({ muted: !machine.sound!.muted })} onChange={(volume) => change({ volume, ...(machine.sound!.muted ? { muted: false } : {}) })} />
              </>
            ) : null}
            {machine.brightness ? (
              <>
                <div className={p('cap0')} style={machine.sound ? { marginTop: 10 } : undefined}>
                  Display
                </div>
                <Slide i="sun" label="Brightness" min={5} value={machine.brightness.level} onChange={(brightness) => change({ brightness })} />
              </>
            ) : null}
          </div>
        ) : null}
        <div className={p('cc-tile')}>
          <div className={p('cap0')}>Appearance</div>
          <div className={p('seg')}>
            <button type="button" className={p(!dark && 'on')} aria-pressed={!dark} onClick={() => theme('light')}>
              Light
            </button>
            <button type="button" className={p(dark && 'on')} aria-pressed={dark} onClick={() => theme('dark')}>
              Dark
            </button>
          </div>
        </div>
        <div className={p('cc-tile row2')}>
          <Two grow note={prefs.on ? 'Off' : 'On. Approvals still wait for you here'}>
            Do Not Disturb
          </Two>
          <Toggle label="Do Not Disturb" on={!prefs.on} onChange={(quiet) => writePrefs({ on: !quiet })} />
        </div>
        <div className={p('cc-tile row2')}>
          <Two grow note={working === 0 ? 'No agent is working' : working === 1 ? '1 job is running' : `${working} jobs are running`}>
            Agents
          </Two>
          <button type="button" className={p('btn')} disabled={working === 0} onClick={() => void stopEveryone(actions)}>
            Stop All
          </button>
        </div>
        <div className={p('cc-tile row2')}>
          <span className={p('grow')}>New jobs think with</span>
          <button
            type="button"
            className={p('mp-btn')}
            onClick={() => {
              onClose();
              actions.store.openSettings('runtime');
            }}
          >
            <Mark size={16} />
            <span className={p('clip')}>{workName(null, state.models, own)}</span>
            <G i="chevd2" s={12} />
          </button>
        </div>
      </div>
    </Panel>
  );
}

const CLEARED = 'harness.notes.cleared';
const read = (): string => {
  try {
    return globalThis.localStorage?.getItem(CLEARED) ?? '';
  } catch {
    return '';
  }
};

/** What finished today that has not been cleared. */
export function notesToday(recent: readonly RunSummary[], cleared: string, now = new Date()): RunSummary[] {
  return recent.filter((r) => {
    const at = r.run.endedAt ?? r.run.startedAt;
    return at > cleared && new Date(at).toDateString() === now.toDateString();
  });
}

const clock = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function Notifications({ onClose, onCalendar }: { onClose: () => void; onCalendar: (e?: CalendarEvent) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const overview = useOverview();
  const [cleared, setCleared] = useState(read);
  const next = useNext();
  const go = (e?: CalendarEvent): void => {
    onClose();
    onCalendar(e);
  };
  const now = new Date();
  const waiting = [...state.pendingApprovals].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const total = waiting.length + useDelegatedWaiting().length;
  const notes = notesToday(overview?.recent ?? [], cleared, now);
  const nameOf = (id: string): string => botById(state, id)?.name ?? 'An agent';
  return (
    <Panel id="nc" label="Notifications" onClose={onClose}>
      <div className={p('nc-cal')}>
        <button type="button" className={p('nc-d')} aria-label="Open Calendar" title="Open Calendar" onClick={() => go()}>
          <small className={p('muted')}>{now.toLocaleDateString(undefined, { weekday: 'short' })}</small>
          <b>{now.getDate()}</b>
        </button>
        <div className={p('nc-n')}>
          <small className={p('muted')}>{next.length ? 'Next' : 'Nothing coming up this week'}</small>
          {next.map(({ event, words }) => (
            <button key={event.id} type="button" onClick={() => go(event)}>
              <i style={{ background: 'var(--blue)' }} />
              <span className={p('two')}>
                <b className={p('clip')}>{event.title || 'No title'}</b>
                <small className={p('num')}>{words}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className={p('sh')}>
        <b>Approvals</b>
        {total > 0 ? (
          <span className={p('num')} style={{ color: 'var(--amber)' }}>
            {total}
          </span>
        ) : null}
      </div>
      {waiting.length === 0 ? (
        <p className={p('muted sm nc-f')}>Nothing needs you</p>
      ) : (
        <div className={p('gl nc-l')}>
          {waiting.slice(0, 7).map((a) => (
            <button
              key={a.id}
              type="button"
              className={p('gl-r')}
              onClick={() => {
                onClose();
                actions.setView({ kind: 'approvals', focus: a.id });
              }}
            >
              <BotSigil id={a.botId} name={nameOf(a.botId)} size={28} />
              <Two grow note={a.intention}>
                {nameOf(a.botId)}
              </Two>
              <G i="chev_r" s={14} />
            </button>
          ))}
        </div>
      )}
      <div className={p('sh')}>
        <b>Today</b>
        {notes.length > 0 ? (
          <button
            type="button"
            className={p('link')}
            onClick={() => {
              const at = new Date().toISOString();
              setCleared(at);
              try {
                globalThis.localStorage?.setItem(CLEARED, at);
              } catch {
                // They come back next time, which is fine.
              }
            }}
          >
            Clear All
          </button>
        ) : null}
      </div>
      {notes.length === 0 ? (
        <p className={p('muted sm nc-f')}>Nothing new since you last looked</p>
      ) : (
        <div className={p('gl nc-l')}>
          {notes.slice(0, 12).map((r) => (
            <button
              key={r.run.id}
              type="button"
              className={p('gl-r')}
              onClick={() => {
                onClose();
                void actions.openThread(r.run.threadId);
              }}
            >
              <BotSigil id={r.run.botId} name={nameOf(r.run.botId)} size={28} />
              <Two grow note={`${r.run.status === 'done' ? 'Finished' : r.run.status === 'failed' ? 'Stopped by a problem' : 'Stopped'}: ${r.threadTitle.trim() || r.run.prompt}`}>
                {nameOf(r.run.botId)}
              </Two>
              <small className={p('num muted')}>{clock(r.run.endedAt ?? r.run.startedAt)}</small>
            </button>
          ))}
        </div>
      )}
      <p className={p('muted sm nc-f')}>Nothing is sent without you</p>
    </Panel>
  );
}

