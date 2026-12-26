import { useEffect, useRef, useState } from 'react';
import { applyTheme, readTheme, useActions, useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { chromeKind, isDesktopShell, windowAction, type ChromeKind } from '../../lib/platform.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { runMenuCommand } from '../../lib/menuCommands.js';
import { guessChrome, resolveChrome, WindowButtons } from '../../components/TitleBar.js';
import { workName } from '../../lib/runtimes.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { deskApp } from '../apps.js';
import { stopEveryone } from '../agentsNow.js';
import { G, Mark, p } from '../p.js';
import { Pop, type MenuRow } from '../parts.js';
import type { AppId, Snap } from '../windows.js';

/** Whose window buttons these are to draw: LobstackOS's own, or the system's. */
export function useChromeKind(): ChromeKind {
  const [kind, setKind] = useState<ChromeKind>(() => guessChrome(isMacPlatform()));
  useEffect(() => {
    void chromeKind().then((k) => setKind(resolveChrome(k, isMacPlatform(), guessChrome(false) === 'custom' ? 'custom' : null)));
  }, []);
  return kind;
}

/** The bar across the top: the window in front, its menus, and how things are. */

export interface BarDoes {
  front: AppId | null;
  workspace: string;
  open: (app: AppId) => void;
  close: () => void;
  minimize: () => void;
  fill: () => void;
  snap: (to: Snap) => void;
  overview: () => void;
  start: () => void;
  /** Windows open in this workspace, front first. */
  windows: ReadonlyArray<{ app: AppId; front: boolean }>;
  spaces: ReadonlyArray<{ id: string; name: string; on: boolean }>;
  goSpace: (id: string) => void;
  newSpace: () => void;
  nextSpace: () => void;
  sendTo: (id: string) => void;
  panel: 'env' | 'cc' | 'nc' | null;
  onPanel: (panel: 'env' | 'cc' | 'nc' | null) => void;
  about: () => void;
}

export function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const next = (): void => {
      timer = setTimeout(() => {
        setNow(new Date());
        next();
      }, 60_000 - (Date.now() % 60_000) + 20);
    };
    next();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

interface BatteryLike extends EventTarget {
  level: number;
  charging: boolean;
}
/** The battery, on a computer that has one and says so. */
export function useBattery(): { level: number; charging: boolean } | null {
  const [now, setNow] = useState<{ level: number; charging: boolean } | null>(null);
  useEffect(() => {
    let battery: BatteryLike | null = null;
    let live = true;
    const read = (): void => {
      if (battery && live) setNow({ level: battery.level, charging: battery.charging });
    };
    const ask = (navigator as { getBattery?: () => Promise<BatteryLike> }).getBattery;
    void ask?.call(navigator).then(
      (b) => {
        // A desktop computer answers "full, charging, forever": there is no battery to show.
        if (!live || (b.level === 1 && b.charging && (b as { dischargingTime?: number }).dischargingTime === Infinity && (b as { chargingTime?: number }).chargingTime === 0)) return;
        battery = b;
        read();
        b.addEventListener('levelchange', read);
        b.addEventListener('chargingchange', read);
      },
      () => undefined,
    );
    return () => {
      live = false;
      battery?.removeEventListener('levelchange', read);
      battery?.removeEventListener('chargingchange', read);
    };
  }, []);
  return now;
}

export function useOnline(): boolean {
  const [on, setOn] = useState(() => globalThis.navigator?.onLine !== false);
  useEffect(() => {
    const read = (): void => setOn(navigator.onLine);
    globalThis.addEventListener('online', read);
    globalThis.addEventListener('offline', read);
    return () => {
      globalThis.removeEventListener('online', read);
      globalThis.removeEventListener('offline', read);
    };
  }, []);
  return on;
}

/** The app's own place to type, so Edit acts where you were. */
const edit = (what: 'undo' | 'redo' | 'cut' | 'copy' | 'selectAll'): void => void document.execCommand(what);

export function fullScreen(): void {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => undefined);
}

export function Bar(does: BarDoes): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = useMinute();
  const battery = useBattery();
  const online = useOnline();
  const own = useOwnRuntime();
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const [open, setOpen] = useState<number | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const last = useRef<HTMLElement | null>(null);
  const kind = useChromeKind();
  const [full, setFull] = useState(false);
  useEffect(() => {
    const read = (): void => setFull(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', read);
    return () => document.removeEventListener('fullscreenchange', read);
  }, []);

  const run = (id: string) => (): void => void runMenuCommand(id, { actions });
  const app = does.front;
  const none = app === null;
  const theme = readTheme();
  const dark = document.documentElement.dataset.theme !== 'light';
  const making: MenuRow =
    app === 'files'
      ? { label: 'New Folder', run: () => globalThis.dispatchEvent(new CustomEvent('lobstack:new-folder')) }
      : app === 'terminal'
        ? { label: 'New Shell', run: run('view.newTerminal') }
        : app === 'agents'
          ? { label: 'New Agent', note: 'Ctrl Shift N', run: run('file.newBot') }
          : { label: 'New Job', note: 'Ctrl Space', run: () => actions.store.setPalette(true) };
  const other = does.spaces.filter((s) => !s.on);
  const companies = state.workspaces;
  const loggedIn = state.engine === 'lobstack' && Boolean(state.provider?.lobstack.hasKey);

  const menus: ReadonlyArray<readonly [string, readonly MenuRow[]]> = [
    [
      'File',
      [
        making,
        { label: 'Open…', note: 'Ctrl Space', run: () => actions.store.setPalette(true) },
        null,
        { label: 'Import Agents From a File…', run: run('file.import') },
        { label: 'Export Agents to a File…', run: run('file.export') },
        null,
        { label: 'Close Window', note: 'Ctrl W', disabled: none, run: does.close },
        null,
        loggedIn ? { label: 'Log Out', run: run('app.signOut') } : { label: 'Log In', run: run('app.signIn') },
        ...(isDesktopShell() ? [{ label: 'Quit LobstackOS', run: run('app.quit') }] : []),
      ],
    ],
    [
      'Edit',
      [
        { label: 'Undo', note: 'Ctrl Z', run: () => edit('undo') },
        { label: 'Redo', note: 'Ctrl Shift Z', run: () => edit('redo') },
        null,
        { label: 'Cut', note: 'Ctrl X', run: () => edit('cut') },
        { label: 'Copy', note: 'Ctrl C', run: () => edit('copy') },
        { label: 'Select All', note: 'Ctrl A', run: () => edit('selectAll') },
        null,
        { label: 'Find…', note: 'Ctrl K', run: () => actions.store.setPalette(true) },
      ],
    ],
    [
      'View',
      [
        { label: 'Light', on: !dark, run: () => applyTheme('light') },
        { label: 'Dark', on: dark, run: () => applyTheme('dark') },
        { label: 'Match This Computer', on: theme === 'system', run: () => applyTheme('system') },
        null,
        { label: 'Larger Text', note: 'Ctrl +', run: run('view.zoomIn') },
        { label: 'Smaller Text', note: 'Ctrl −', run: run('view.zoomOut') },
        { label: 'Actual Size', note: 'Ctrl 0', run: run('view.zoomReset') },
        null,
        { label: 'Zoom Window', disabled: none, run: does.fill },
        { label: full ? 'Leave Full Screen' : 'Enter Full Screen', note: 'F11', run: fullScreen },
        { label: 'Overview', note: 'F3', run: does.overview },
      ],
    ],
    [
      'Agents',
      [
        { label: 'Ask Lobstack…', note: 'Ctrl Space', run: () => actions.store.setPalette(true) },
        { label: 'Approvals', note: pending > 0 ? String(pending) : undefined, run: () => actions.setView({ kind: 'approvals' }) },
        { label: 'Receipts', run: () => actions.setView({ kind: 'receipts' }) },
        null,
        { label: 'Work', run: () => actions.setView({ kind: 'work' }) },
        { label: 'Stop All Agents', run: () => void stopEveryone(actions) },
        null,
        { label: 'Manage Agents', run: () => actions.setView({ kind: 'agents' }) },
        { label: 'Teams', run: () => actions.setView({ kind: 'teams' }) },
        { label: 'What Agents Can Touch', run: () => actions.store.openSettings('permissions') },
        { label: 'Automations', run: () => actions.setView({ kind: 'routines' }) },
        { label: 'New Agent', run: run('file.newBot') },
        { label: 'New Team…', run: run('file.newChannel') },
      ],
    ],
    [
      'Window',
      [
        { label: 'Minimize', note: 'Ctrl M', disabled: none, run: does.minimize },
        { label: 'Zoom', disabled: none, run: does.fill },
        null,
        { label: 'Snap Left', note: 'Ctrl Alt ←', disabled: none, run: () => does.snap('left') },
        { label: 'Snap Right', note: 'Ctrl Alt →', disabled: none, run: () => does.snap('right') },
        { label: 'Overview and Workspaces', note: 'F3', run: does.overview },
        { label: 'Next Workspace', note: 'Ctrl Alt PgDn', disabled: does.spaces.length < 2, run: does.nextSpace },
        { label: 'New Workspace', run: does.newSpace },
        ...(none ? [] : other.map((s) => ({ label: `Move to ${s.name}`, run: () => does.sendTo(s.id) }))),
        ...(does.windows.length > 0 ? [null] : []),
        ...does.windows.map((w) => ({ label: deskApp(w.app).name, on: w.front, run: () => does.open(w.app) })),
      ],
    ],
    [
      'Help',
      [
        { label: 'Keyboard Shortcuts', note: 'Ctrl /', run: run('help.shortcuts') },
        { label: 'Guides', run: run('help.docs') },
        { label: 'Report a Problem…', run: run('help.report') },
        null,
        ...(isDesktopShell() ? [{ label: 'Check for Updates…', run: run('app.update') }] : []),
        { label: 'About LobstackOS', run: does.about },
      ],
    ],
  ];

  const shown = open === null ? null : menus[open]!;
  const box = open === null ? null : buttons.current[open]?.getBoundingClientRect();
  const close = (): void => {
    setOpen(null);
    last.current?.focus?.();
  };
  const down = state.status !== 'open';

  return (
    <header className={p('topbar')} data-tauri-drag-region="">
      <button type="button" id="start-mini" className={p('tbtn')} aria-label="Start" onClick={does.start}>
        <Mark size={15} />
      </button>
      <b id="appname">{app ? deskApp(app).name : 'Lobstack'}</b>
      {menus.map(([name], i) => (
        <button
          key={name}
          ref={(el) => {
            buttons.current[i] = el;
          }}
          type="button"
          className={p('menu', open === i && 'on')}
          aria-haspopup="menu"
          aria-expanded={open === i}
          onPointerDown={(e) => {
            // The caret stays where it was, so Edit acts on the field you were in.
            e.preventDefault();
            if (open === null) last.current = document.activeElement as HTMLElement | null;
            const again = open === i;
            // After the open menu has taken itself away for this same press.
            setTimeout(() => setOpen(again ? null : i));
          }}
          onClick={(e) => e.detail === 0 && setOpen(i)}
          onPointerEnter={() => open !== null && open !== i && setOpen(i)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(i);
            }
          }}
        >
          {name}
        </button>
      ))}
      <span className={p('tb-right')}>
        {down ? (
          <button type="button" className={p('tbtn')} style={{ color: 'var(--amber)' }} onClick={() => actions.transport.retry()}>
            {state.status === 'failed' ? 'Can’t Connect. Retry' : 'Reconnecting…'}
          </button>
        ) : null}
        <button type="button" id="tb-env" className={p('tbtn envchip')} title={`${does.workspace} on This computer. Change workspace or company`} aria-haspopup="menu" aria-expanded={does.panel === 'env'} data-panel onClick={() => does.onPanel(does.panel === 'env' ? null : 'env')}>
          <G d="M3.5 5.5h17v10h-17zM7 19h10M3.5 9h17" s={14} />
          <span>{companies.length > 1 ? `${state.workspace?.name ?? ''} · ${does.workspace}` : does.workspace}</span>
          <G i="chevd2" s={12} />
        </button>
        {pending > 0 ? (
          <button type="button" id="tb-wait" className={p('tbtn')} style={{ color: 'var(--amber)' }} onClick={() => actions.setView({ kind: 'approvals' })}>
            <span className={p('pip')} style={{ background: 'var(--amber)' }} />
            {pending === 1 ? '1 Approval' : `${pending} Approvals`}
          </button>
        ) : null}
        <button type="button" id="tb-model" className={p('tb-mp')} title="What new jobs think with" onClick={() => actions.store.openSettings('runtime')}>
          <Mark size={14} />
          <span>{workName(null, state.models, own)}</span>
        </button>
        <span className={p('tbi')} title={online ? 'Connected' : 'No internet'} style={online ? undefined : { color: 'var(--amber)' }}>
          <G i="wifi" s={16} />
        </span>
        {battery ? (
          <span className={p('tbtn')} title={`Battery ${Math.round(battery.level * 100)}%${battery.charging ? ', charging' : ''}`}>
            <svg width="22" height="12" viewBox="0 0 24 13" fill="none" aria-hidden="true">
              <rect x="0.7" y="0.7" width="19.6" height="11.6" rx="3.4" stroke="currentColor" strokeWidth="1.3" opacity="0.5" />
              <path d="M22 4.5v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.5" />
              <rect x="2.4" y="2.4" width={Math.max(1.6, 16.2 * battery.level)} height="8.2" rx="2" fill={battery.level < 0.15 && !battery.charging ? 'var(--amber)' : 'currentColor'} />
            </svg>
          </span>
        ) : null}
        <button type="button" id="cc-btn" className={p('tbtn')} aria-label="Quick settings" aria-expanded={does.panel === 'cc'} data-panel onClick={() => does.onPanel(does.panel === 'cc' ? null : 'cc')}>
          <G i="toggles" s={16} />
        </button>
        <button type="button" id="clock" className={p('num')} aria-label="Notifications" aria-expanded={does.panel === 'nc'} data-panel onClick={() => does.onPanel(does.panel === 'nc' ? null : 'nc')}>
          <span className={p('ck-d')}>{now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
          <span className={p('ck-t')}>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
        </button>
      </span>
      {kind === 'custom' && !full ? <WindowButtons /> : null}
      {shown && box ? <Pop key={open} at={{ x: Math.round(box.left - 8), y: 30 }} rows={shown[1]} onClose={close} /> : null}
    </header>
  );
}

/** Leaving, from Start's power button. */
export const powerRows = (actions: ReturnType<typeof useActions>): MenuRow[] => [
  { label: 'Stop All Agents', run: () => void stopEveryone(actions) },
  { label: 'Enter Full Screen', note: 'F11', run: fullScreen },
  ...(isDesktopShell()
    ? [
        null,
        { label: 'Minimize LobstackOS', run: () => void windowAction('minimize') },
        { label: 'Quit LobstackOS', run: () => void runMenuCommand('app.quit', { actions }) },
      ]
    : []),
];
