import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useActions, useAppState, readTheme, type ThemeChoice } from '../state/app.js';
import { accelLabel, buildMenus, type MenuContext, type MenuItemSpec, type MenuSpec, type NativeRole } from '../lib/menu.js';
import { runMenuCommand } from '../lib/menuCommands.js';
import { chromeKind, isDesktopShell, setNativeMenu, windowAction, windowIsMaximized, type ChromeKind } from '../lib/platform.js';
import { isMacPlatform } from '../lib/shortcuts.js';
import { useRail } from '../lib/railState.js';
import { toggleFullScreen, useFullScreen } from '../desktop/fullScreen.js';
import './titlebar.css';

/**
 * The menu bar, and on Windows the whole title bar.
 *
 * Brandon, 2026-10-01: remove the Lobstack logo and wordmark from the top bar
 * and put menus there, "like Antigravity has". The system title bar said
 * "Lobstack" next to the icon, and the rail drew the mark again right under it.
 *
 *   Windows  frameless window; this bar is the title bar: menus, a drag
 *            region, and minimise / maximise / close (close still hides to
 *            the tray, as the system button did).
 *   Linux    the system frame stays; this bar sits under it, menus only.
 *   macOS    nothing is drawn: the same menus are built into the real menu
 *            bar at the top of the screen (see `set_native_menu`).
 *
 * Keyboard, as Windows menu bars behave: Alt (pressed and released alone) or
 * F10 moves focus to the first menu; ←/→ move between menus; ↓, Enter or Space
 * open one; ↑/↓ move inside it; → opens a sub-menu and ← closes it; Esc closes
 * and gives focus back to where it was.
 */
export function TitleBar({ end }: {
  /** What LobstackOS keeps at the right: desktops, approvals, the clock. */
  end?: ReactNode;
} = {}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const rail = useRail();
  const mac = isMacPlatform();
  // Drawn in the first frame, not after the shell answers (UX 1): the bar
  // arriving a beat late pushed the whole app down 34px. The guess only ever
  // differs from the answer in whether there are window buttons, which sit
  // inside the same 34px.
  const [kind, setKind] = useState<ChromeKind | null>(() => guessChrome(mac));
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);

  useEffect(() => {
    let live = true;
    void chromeKind().then((k) => {
      if (!live) return;
      // A browser tab on a Mac would draw a menu bar no Mac app has; the real
      // one is the shell's, and a tab has none to borrow.
      // `?chrome=custom` in a dev tab draws the Windows title bar, so it can be
      // looked at and screenshotted without a Windows machine.
      setKind(resolveChrome(k, mac, askedChrome()));
    });
    return () => {
      live = false;
    };
  }, [mac]);

  const ctx: MenuContext = {
    mac,
    version: state.daemonVersion,
    workspaces: state.workspaces.map((w) => ({ id: w.id, name: w.name })),
    activeWorkspaceId: state.activeWorkspaceId,
    theme,
    signedIn: Boolean(state.engine === 'lobstack' && state.provider?.lobstack.hasKey),
    inThread: state.view.kind === 'thread' && state.thread != null,
    railCollapsed: rail.collapsed,
    desktop: isDesktopShell(),
  };
  const menus = useMemo(() => buildMenus(ctx), [JSON.stringify(ctx)]);

  const run = useCallback(
    (id: string) => void runMenuCommand(id, { actions, onTheme: setTheme }),
    [actions],
  );

  // The Mac shell calls back here when a native item is chosen, and is handed
  // the model again whenever a label or a checkmark changes.
  useEffect(() => {
    const w = globalThis as { __lobstackMenu?: (id: string) => void };
    w.__lobstackMenu = run;
    return () => {
      if (w.__lobstackMenu === run) delete w.__lobstackMenu;
    };
  }, [run]);
  useEffect(() => {
    if (kind === 'native' && isDesktopShell()) void setNativeMenu(menus);
  }, [kind, menus]);

  if (kind === null || kind === 'native') {
    /* A Mac has its menus at the top of the screen; the right-hand end still needs a row. */
    return end ? (
      <div className="tbar">
        <div className="tbar__drag" data-tauri-drag-region="" />
        {end}
      </div>
    ) : null;
  }
  return <MenuRow menus={menus} mac={mac} chrome={kind} onRun={run} end={end} />;
}

/** `?chrome=custom|framed` in a browser tab, for looking at another platform's bar. */
function askedChrome(): ChromeKind | null {
  const asked = new URLSearchParams(globalThis.location?.search ?? '').get('chrome');
  return asked === 'custom' || asked === 'framed' ? asked : null;
}

/** What the shell's answer means here: a browser tab on a Mac borrows no menu bar. */
export function resolveChrome(k: ChromeKind, mac: boolean, asked: ChromeKind | null): ChromeKind {
  if (k === 'browser' && asked) return asked;
  return k === 'browser' && mac ? 'native' : k;
}

/**
 * The first frame's answer, before the shell has said anything. On a Mac
 * nothing is drawn either way; anywhere else a bar is, so draw it now.
 */
export function guessChrome(mac: boolean, asked: ChromeKind | null = askedChrome()): ChromeKind {
  return asked ?? (mac ? 'native' : 'framed');
}

/* ------------------------------------------------------------------ */

function MenuRow({
  menus,
  mac,
  chrome,
  onRun,
  end,
}: {
  menus: MenuSpec[];
  mac: boolean;
  chrome: ChromeKind;
  onRun: (id: string) => void;
  end?: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState<number | null>(null);
  const [armed, setArmed] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  const close = useCallback((restore: boolean) => {
    setOpen(null);
    setArmed(false);
    if (restore) returnTo.current?.focus?.();
  }, []);

  // Alt alone, or F10: focus the first menu, as on any Windows app.
  useEffect(() => {
    let altAlone = false;
    const down = (e: KeyboardEvent): void => {
      if (e.key === 'Alt') altAlone = !e.ctrlKey && !e.metaKey && !e.shiftKey;
      else altAlone = false;
      if (e.key === 'F10' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        focusBar();
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key === 'Alt' && altAlone) {
        e.preventDefault();
        if (armed || open !== null) close(true);
        else focusBar();
      }
      altAlone = false;
    };
    const focusBar = (): void => {
      returnTo.current = document.activeElement as HTMLElement | null;
      setArmed(true);
      buttons.current[0]?.focus();
    };
    globalThis.addEventListener('keydown', down);
    globalThis.addEventListener('keyup', up);
    return () => {
      globalThis.removeEventListener('keydown', down);
      globalThis.removeEventListener('keyup', up);
    };
  }, [armed, open, close]);

  // A click anywhere else closes the menu.
  useEffect(() => {
    if (open === null) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!bar.current?.contains(e.target as Node)) close(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open, close]);

  const choose = (id: string): void => {
    close(true);
    onRun(id);
  };

  const onBarKey = (e: React.KeyboardEvent, i: number): void => {
    const n = menus.length;
    const move = (to: number): void => {
      e.preventDefault();
      const j = (to + n) % n;
      buttons.current[j]?.focus();
      if (open !== null) setOpen(j);
    };
    if (e.key === 'ArrowRight' && open === null) move(i + 1);
    else if (e.key === 'ArrowLeft' && open === null) move(i - 1);
    else if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen(i);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
    }
  };

  return (
    <div
      className={`tbar tbar--${chrome}`}
      ref={bar}
      // Empty parts of the bar move the window; Tauri reads this attribute.
      data-tauri-drag-region=""
    >
      <div className="tbar__menus" role="menubar" aria-label="Menu">
        {menus.map((m, i) => (
          <div key={m.id} className="tbar__menu">
            <button
              type="button"
              ref={(el) => {
                buttons.current[i] = el;
              }}
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={open === i}
              className={`tbar__btn${open === i ? ' is-open' : ''}`}
              tabIndex={armed || i === 0 ? 0 : -1}
              // Keep the caret where it was, so Edit acts on the field you were in.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                if (open === null) returnTo.current = document.activeElement as HTMLElement | null;
                setOpen(open === i ? null : i);
              }}
              onMouseEnter={() => {
                if (open !== null && open !== i) setOpen(i);
              }}
              onKeyDown={(e) => onBarKey(e, i)}
              onBlur={() => {
                if (open === null) setArmed(false);
              }}
            >
              {m.label}
            </button>
            {open === i ? (
              <Popup
                items={m.items}
                mac={mac}
                onChoose={choose}
                onClose={() => close(true)}
                onSide={(dir) => {
                  const j = (i + dir + menus.length) % menus.length;
                  setOpen(j);
                  buttons.current[j]?.focus();
                }}
              />
            ) : null}
          </div>
        ))}
      </div>

      <div className="tbar__drag" data-tauri-drag-region="" />
      {end}

      {chrome === 'custom' ? <WindowButtons /> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */

const ITEM = '[role="menuitem"]:not([aria-disabled="true"]),[role="menuitemradio"]:not([aria-disabled="true"])';

function Popup({
  items,
  mac,
  onChoose,
  onClose,
  onSide,
  sub = false,
}: {
  items: MenuItemSpec[];
  mac: boolean;
  onChoose: (id: string) => void;
  onClose: () => void;
  /** ←/→ at the top level move to the neighbouring menu. */
  onSide?: (dir: 1 | -1) => void;
  sub?: boolean;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [subOpen, setSubOpen] = useState<number | null>(null);

  useEffect(() => {
    box.current?.querySelector<HTMLElement>(ITEM)?.focus();
  }, []);

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.target !== document.activeElement || !box.current?.contains(e.target as Node)) return;
    const all = [...box.current.querySelectorAll<HTMLElement>(`:scope > ${ITEM.split(',').join(', :scope > ')}`)];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const go = (n: number): void => {
      e.preventDefault();
      e.stopPropagation();
      all[(n + all.length) % all.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        go(i + 1);
        break;
      case 'ArrowUp':
        go(i < 0 ? all.length - 1 : i - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(all.length - 1);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        e.stopPropagation();
        if (sub) onClose();
        else onSide?.(-1);
        break;
      case 'ArrowRight': {
        e.preventDefault();
        e.stopPropagation();
        const el = document.activeElement as HTMLElement | null;
        const idx = el?.dataset.sub;
        if (idx !== undefined) setSubOpen(Number(idx));
        else if (!sub) onSide?.(1);
        break;
      }
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        onClose();
        break;
      case 'Tab':
        e.preventDefault();
        onClose();
        break;
      default:
    }
  };

  return (
    <div
      className={`tbar__pop${sub ? ' tbar__pop--sub' : ''}`}
      role="menu"
      ref={box}
      onKeyDown={onKey}
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.map((it, i) => {
        if (it.kind === 'sep') return <div key={`sep-${i}`} className="tbar__sep" role="separator" />;
        if (it.kind === 'sub') {
          return (
            <div
              key={`sub-${it.label}`}
              className="tbar__subwrap"
              onMouseEnter={() => setSubOpen(i)}
              onMouseLeave={() => setSubOpen((v) => (v === i ? null : v))}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={subOpen === i}
                data-sub={i}
                className="tbar__item"
                onClick={() => setSubOpen(i)}
              >
                <span className="tbar__label">{it.label}</span>
                <span className="tbar__chev" aria-hidden="true">›</span>
              </button>
              {subOpen === i ? (
                <Popup
                  items={it.items}
                  mac={mac}
                  sub
                  onChoose={onChoose}
                  onClose={() => {
                    setSubOpen(null);
                    box.current?.querySelector<HTMLElement>(`[data-sub="${i}"]`)?.focus();
                  }}
                />
              ) : null}
            </div>
          );
        }
        if (it.kind === 'role') {
          return (
            <button
              key={`role-${it.role}`}
              type="button"
              role="menuitem"
              className="tbar__item"
              onClick={() => {
                onClose();
                void editRole(it.role);
              }}
            >
              <span className="tbar__label">{it.label}</span>
              {it.accel ? <span className="tbar__key">{accelLabel(it.accel, mac)}</span> : null}
            </button>
          );
        }
        const disabled = it.enabled === false;
        const radio = it.checked !== undefined;
        return (
          <button
            key={it.id}
            type="button"
            role={radio ? 'menuitemradio' : 'menuitem'}
            aria-checked={radio ? it.checked : undefined}
            aria-disabled={disabled || undefined}
            className={`tbar__item${disabled ? ' is-disabled' : ''}`}
            onClick={() => {
              if (!disabled) onChoose(it.id);
            }}
          >
            {radio ? <span className="tbar__check" aria-hidden="true">{it.checked ? '✓' : ''}</span> : null}
            <span className="tbar__label">{it.label}</span>
            {it.note ? <span className="tbar__note">{it.note}</span> : null}
            {it.accel ? <span className="tbar__key">{accelLabel(it.accel, mac)}</span> : null}
            {it.external ? <span className="tbar__key" aria-label="opens in your browser">↗</span> : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Edit, on Windows and Linux.
 *
 * The menu never takes focus (every item cancels its mousedown), so these act
 * on the field the caret was in, exactly as the keyboard shortcut would.
 * Paste goes through the clipboard API because `execCommand('paste')` is
 * refused in a web page.
 */
async function editRole(role: NativeRole): Promise<void> {
  const exec = (cmd: string, value?: string): boolean => {
    try {
      return document.execCommand(cmd, false, value);
    } catch {
      return false;
    }
  };
  switch (role) {
    case 'undo':
    case 'redo':
    case 'cut':
    case 'copy':
      exec(role);
      return;
    case 'selectAll':
      exec('selectAll');
      return;
    case 'paste': {
      try {
        const text = await navigator.clipboard.readText();
        if (text) exec('insertText', text);
      } catch {
        /* the clipboard said no; the keyboard shortcut still works */
      }
      return;
    }
    default:
  }
}

/* ------------------------------------------------------------------ */

/** The same buttons over a screen that has no bar of its own: starting, or saying why it could not. */
export function CornerButtons(): JSX.Element | null {
  const [custom, setCustom] = useState(false);
  useEffect(() => void chromeKind().then((k) => setCustom(resolveChrome(k, isMacPlatform(), askedChrome()) === 'custom')), []);
  return custom ? (
    <div className="tbar__corner">
      <WindowButtons />
    </div>
  ) : null;
}

/** Minimise, maximise/restore, close -- drawn because the window is frameless. */
export function WindowButtons(): JSX.Element {
  const [max, setMax] = useState(false);
  const full = useFullScreen();
  useEffect(() => {
    const read = (): void => void windowIsMaximized().then(setMax);
    read();
    globalThis.addEventListener('resize', read);
    return () => globalThis.removeEventListener('resize', read);
  }, []);
  return (
    <div className="tbar__win">
      <button type="button" className="tbar__winbtn" aria-label="Minimise" onClick={() => void windowAction('minimize')}>
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0 5h10" />
        </svg>
      </button>
      <button
        type="button"
        className="tbar__winbtn"
        aria-label={full ? 'Leave Full Screen' : max ? 'Restore' : 'Maximise'}
        onClick={() => void (full ? toggleFullScreen() : windowAction('toggle_maximize'))}
      >
        {max || full ? (
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2.5 2.5V0.5h7v7h-2" />
            <rect x="0.5" y="2.5" width="7" height="7" />
          </svg>
        ) : (
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="tbar__winbtn tbar__winbtn--close"
        aria-label="Close"
        onClick={() => void windowAction('close')}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true">
          <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" />
        </svg>
      </button>
    </div>
  );
}
