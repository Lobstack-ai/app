import { useEffect, useRef, useState } from 'react';
import { useActions, useAppearance, useAppState } from '../../state/app.js';
import { totalPending } from '../../state/store.js';
import { useDelegatedWaiting } from '../../lib/delegatedWaiting.js';
import { chromeKind, isDesktopShell, type ChromeKind } from '../../lib/platform.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { guessChrome, resolveChrome, WindowButtons } from '../../components/TitleBar.js';
import { deskApp } from '../apps.js';
import { useFullScreen } from '../fullScreen.js';
import { useLock, useMachine } from '../machine.js';
import { barMenus, printable, rowsOf } from '../menus.js';
import { DefaultModel } from '../ModelPicker.js';
import { easePrefs } from '../prefs.js';
import { useFacts } from '../windowAsk.js';
import { TellAsk, TellLine } from './Tell.js';
import { TimerButton } from './TimerButton.js';
import { ToolButtons } from './tools/Tools.js';
import { command } from './command.js';
import { G, Mark, p } from '../p.js';
import { Pop } from '../parts.js';
import type { AppId } from '../windows.js';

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
  /** Windows open in this workspace, front first. */
  windows: ReadonlyArray<{ app: AppId; front: boolean }>;
  /** The other workspaces. */
  others: ReadonlyArray<{ id: string; name: string }>;
  panel: 'env' | 'cc' | 'nc' | null;
  onPanel: (panel: 'env' | 'cc' | 'nc' | null) => void;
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

export function Bar(does: BarDoes): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const now = useMinute();
  const battery = useBattery();
  const online = useOnline();
  const machine = useMachine();
  const lock = useLock();
  const dark = useAppearance().effective === 'dark';
  const { text, zoom } = easePrefs.use();
  const facts = useFacts();
  const pending = totalPending(state) + useDelegatedWaiting().length;
  const [open, setOpen] = useState<{ i: number; quiet: boolean } | null>(null);
  /** On a narrow screen the menus are behind one button. */
  const [more, setMore] = useState(false);
  const buttons = useRef<Array<HTMLSpanElement | null>>([]);
  const last = useRef<HTMLElement | null>(null);
  const kind = useChromeKind();
  const full = useFullScreen();
  const app = does.front;
  const companies = state.workspaces;

  const menus = barMenus({
    front: app,
    dark,
    bigText: text > 0,
    full,
    magnified: zoom > 1,
    pending,
    paused: state.agentsPaused,
    picked: facts.files?.picked?.kind === 'file',
    prints: printable(app, facts.files?.picked?.kind === 'file'),
    changed: facts.code?.changed === true,
    loggedIn: state.engine === 'lobstack' && Boolean(state.provider?.lobstack.hasKey),
    canLock: lock !== null,
    canQuit: isDesktopShell(),
    others: does.others,
    windows: does.windows,
  });
  const shown = open === null ? null : menus[open.i]!;
  const box = open === null ? null : buttons.current[open.i]?.getBoundingClientRect();
  const show = (i: number, quiet: boolean): void => {
    if (open === null) last.current = document.activeElement as HTMLElement | null;
    setOpen({ i, quiet });
  };
  const close = (): void => {
    setOpen(null);
    setMore(false);
    last.current?.focus?.({ preventScroll: true });
  };
  useEffect(() => {
    if (!more) return undefined;
    const away = (e: PointerEvent): void => {
      if (!(e.target as Element).closest?.('.p-topbar .p-menu, #tb-more, #tbmenu')) setMore(false);
    };
    globalThis.addEventListener('pointerdown', away, true);
    return () => globalThis.removeEventListener('pointerdown', away, true);
  }, [more]);
  const down = state.status !== 'open';

  return (
    <header className={p('topbar', more && 'mopen')} data-tauri-drag-region="" onContextMenu={(e) => e.preventDefault()}>
      <button type="button" id="start-mini" className={p('tbtn')} aria-label="Lobstack" onClick={() => command('press:lobstack')}>
        <Mark size={15} />
      </button>
      <b id="appname">{app ? deskApp(app).name : 'Lobstack'}</b>
      <button type="button" id="tb-more" className={p('tbtn')} aria-label="Menus" aria-expanded={more} onClick={() => setMore(!more)}>
        <G d="M4 7h16M4 12h16M4 17h16" s={16} />
      </button>
      {menus.map(([name], i) => (
        <span
          key={name}
          ref={(el) => {
            buttons.current[i] = el;
          }}
          role="button"
          tabIndex={0}
          className={p('menu', open?.i === i && 'on')}
          aria-haspopup="menu"
          aria-expanded={open?.i === i}
          onPointerDown={(e) => {
            // The caret stays where it was, so Edit acts on the field you were in.
            e.preventDefault();
            const again = open?.i === i;
            // After the open menu has taken itself away for this same press.
            setTimeout(() => (again ? setOpen(null) : show(i, true)));
          }}
          onPointerEnter={() => open !== null && open.i !== i && setOpen({ i, quiet: true })}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            show(i, false);
          }}
        >
          {name}
        </span>
      ))}
      <span className={p('tb-right')}>
        {down ? (
          <button type="button" className={p('tbtn')} style={{ color: 'var(--amber)' }} onClick={() => actions.transport.retry()}>
            {state.status === 'failed' ? 'Can’t Connect. Retry' : 'Reconnecting…'}
          </button>
        ) : null}
        <TellAsk />
        <ToolButtons />
        <TimerButton />
        <button type="button" id="tb-env" className={p('tbtn envchip')} title={`${does.workspace}, on ${state.inCloud ? 'your cloud computer, which works day and night' : 'this computer'}. Change workspace or company`} aria-haspopup="menu" aria-expanded={does.panel === 'env'} data-panel onClick={() => does.onPanel(does.panel === 'env' ? null : 'env')}>
          {state.inCloud ? <G i="cloud" s={16} /> : <G d="M3.5 5.5h17v10h-17zM7 19h10M3.5 9h17" s={14} />}
          {state.inCloud ? <b className="os-cloud">Cloud Computer</b> : null}
          <span>{companies.length > 1 ? `${state.workspace?.name ?? ''} · ${does.workspace}` : does.workspace}</span>
          <G i="chevd2" s={12} />
        </button>
        {pending > 0 ? (
          <button type="button" id="tb-wait" className={p('tbtn')} data-n={pending} title={pending === 1 ? '1 Approval' : `${pending} Approvals`} style={{ color: 'var(--amber)' }} onClick={() => actions.setView({ kind: 'approvals' })}>
            <span className={p('pip')} style={{ background: 'var(--amber)' }} />
            {pending === 1 ? '1 Approval' : `${pending} Approvals`}
          </button>
        ) : null}
        <DefaultModel bar />
        <button type="button" className={p('tbtn')} aria-label="Network" title={online ? (machine?.wifi?.on && machine.wifi.ssid ? machine.wifi.ssid : 'Connected') : 'No internet'} style={online ? undefined : { color: 'var(--amber)' }} onClick={() => command('set:network')}>
          <G i={online ? 'wifi' : 'wifioff'} s={16} />
        </button>
        {battery ? (
          <span className={p('tbtn')} title={`Battery ${Math.round(battery.level * 100)}%${battery.charging ? ', charging' : ''}`}>
            <svg width="22" height="12" viewBox="0 0 24 13" fill="none" aria-hidden="true">
              <rect x="0.7" y="0.7" width="19.6" height="11.6" rx="3.4" stroke="currentColor" strokeWidth="1.3" opacity="0.5" />
              <path d="M22 4.5v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" opacity="0.5" />
              <rect x="2.4" y="2.4" width={Math.max(1.6, 16.2 * battery.level)} height="8.2" rx="2" fill={battery.level < 0.15 && !battery.charging ? 'var(--amber)' : 'currentColor'} />
            </svg>
          </span>
        ) : null}
        <button type="button" id="cc-btn" className={p('tbtn')} aria-label="Control Center" aria-expanded={does.panel === 'cc'} data-panel onClick={() => does.onPanel(does.panel === 'cc' ? null : 'cc')}>
          <G i="toggles" s={16} />
        </button>
        <button type="button" id="clock" className={p('num')} aria-label="Notifications" aria-expanded={does.panel === 'nc'} data-panel onClick={() => does.onPanel(does.panel === 'nc' ? null : 'nc')}>
          <span className={p('ck-d')}>{now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}</span>
          <span className={p('ck-t')}>{now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
        </button>
      </span>
      {kind === 'custom' && !full ? <WindowButtons /> : null}
      {shown && box ? (
        <Pop
          key={open!.i}
          at={{ x: Math.round(more ? box.right + 4 : box.left - 8), y: more ? Math.round(box.top) : 30 }}
          rows={rowsOf(shown[1], command)}
          quiet={open!.quiet}
          onSide={(by) => setOpen({ i: (open!.i + by + menus.length) % menus.length, quiet: false })}
          onClose={close}
        />
      ) : null}
      <TellLine />
    </header>
  );
}
