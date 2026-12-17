import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { More, Spinner } from './Icon.js';
import { useExitThen, usePresence } from '../lib/presence.js';
import './controls.css';

/* ------------------------------------------------------------------ */
/* Keyboard                                                            */
/* ------------------------------------------------------------------ */

const ITEM = '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled])';

/** Focus the first item in a menu, so it is usable without a mouse the moment it opens. */
export function focusFirstItem(box: HTMLElement | null): void {
  box?.querySelector<HTMLElement>(ITEM)?.focus();
}

/**
 * One set of menu keys for every menu in the app.
 *
 * Arrow keys move and wrap, Home and End jump, Escape closes (and the caller
 * returns focus to whatever opened it), and Tab closes too -- a menu is one
 * stop in the tab order, not a trap. The workspace switcher, the row overflow
 * and the right-click menu all used to have their own subset of these, which
 * is how the switcher ended up with none of the arrows.
 */
export function onMenuKeyDown(
  e: React.KeyboardEvent<HTMLElement>,
  close: (reason: 'escape' | 'tab') => void,
): void {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(ITEM)];
  const i = all.indexOf(document.activeElement as HTMLElement);
  const go = (n: number): void => {
    e.preventDefault();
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
    case 'Escape':
      e.preventDefault();
      e.stopPropagation();
      close('escape');
      break;
    case 'Tab':
      close('tab');
      break;
    default:
  }
}

/* ------------------------------------------------------------------ */
/* Overflow menu                                                       */
/* ------------------------------------------------------------------ */

export interface MenuItem {
  label: string;
  onSelect: () => void;
  glyph?: ReactNode;
  danger?: boolean;
}

/**
 * The row overflow.
 *
 * A row can only carry one or two visible actions before it stops being a row,
 * so Edit and Delete live behind a "⋯". It is a real menu: arrow keys move,
 * Home and End jump, Escape closes and returns focus to the button, and
 * clicking anywhere else closes it.
 */
export function OverflowMenu({
  items,
  label = 'More actions',
  trigger,
  triggerClassName,
  align = 'right',
}: {
  items: MenuItem[];
  label?: string;
  /** What the button shows instead of "⋯" -- a chip that opens its choices. */
  trigger?: ReactNode;
  triggerClassName?: string;
  /** Which edge of the trigger the menu lines up with. */
  align?: 'left' | 'right';
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) focusFirstItem(box.current);
  }, [open]);

  const close = (reason: 'escape' | 'tab'): void => {
    setOpen(false);
    if (reason === 'escape') button.current?.focus();
  };

  return (
    <div className="menu" ref={box}>
      <button
        type="button"
        ref={button}
        className={triggerClassName ?? 'menu__btn'}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger ?? <More />}
      </button>
      {presence.mounted ? (
        <div
          className={`menu__pop${align === 'left' ? ' menu__pop--left' : ''}`}
          id={id}
          role="menu"
          data-state={presence.state}
          onAnimationEnd={presence.onAnimationEnd}
          onKeyDown={(e) => onMenuKeyDown(e, close)}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`menu__item${item.danger ? ' menu__item--danger' : ''}`}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
            >
              {item.glyph ? <span className="menu__glyph">{item.glyph}</span> : null}
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Context menu (right click)                                          */
/* ------------------------------------------------------------------ */

/**
 * The same menu as `OverflowMenu`, opened at a point instead of anchored to a
 * button.
 *
 * Rail rows have no room for a visible "⋯" next to every bot and channel
 * without the rail turning into a column of buttons, so right-click is the
 * way in instead — the same items, the same keyboard handling, just summoned
 * at the cursor rather than under a trigger.
 */
export function ContextMenu({
  x,
  y,
  items,
  onClose,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  // Choosing an item closes at once -- the item's own effect is what should be
  // seen next. Dismissing (a click away, Escape) plays the exit.
  const exit = useExitThen(onClose);
  const dismiss = exit.close;

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) dismiss();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') dismiss();
    };
    // The right-click that opens this menu also fires a `contextmenu` event on
    // whatever is under the cursor; without a tick's delay the same gesture's
    // `mousedown` would close the menu it had not finished opening.
    const t = globalThis.setTimeout(() => {
      globalThis.addEventListener('mousedown', onDown);
      globalThis.addEventListener('contextmenu', onDown);
    }, 0);
    globalThis.addEventListener('keydown', onKey);
    return () => {
      globalThis.clearTimeout(t);
      globalThis.removeEventListener('mousedown', onDown);
      globalThis.removeEventListener('contextmenu', onDown);
      globalThis.removeEventListener('keydown', onKey);
    };
  }, [dismiss]);

  useEffect(() => focusFirstItem(box.current), []);

  // Clamped so a right-click near the right or bottom edge of the window
  // still opens a menu the window can actually show.
  const left = Math.min(x, globalThis.innerWidth - 200);
  const top = Math.min(y, globalThis.innerHeight - items.length * 36 - 16);

  return (
    <div
      className="menu__pop menu__pop--context"
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      role="menu"
      ref={box}
      data-state={exit.state}
      onAnimationEnd={exit.onAnimationEnd}
      onKeyDown={(e) => onMenuKeyDown(e, dismiss)}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          className={`menu__item${item.danger ? ' menu__item--danger' : ''}`}
          onClick={() => {
            onClose();
            item.onSelect();
          }}
        >
          {item.glyph ? <span className="menu__glyph">{item.glyph}</span> : null}
          {item.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Confirmation                                                        */
/* ------------------------------------------------------------------ */

/**
 * The strip that stands between a person and something irreversible.
 *
 * It states the consequence in a sentence -- what goes, and what does not come
 * back -- rather than asking "Are you sure?", which is a question nobody has
 * ever answered with new information.
 */
export function Confirm({
  text,
  confirmLabel,
  onConfirm,
  onCancel,
  working = false,
  place,
  tone = 'danger',
}: {
  text: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  working?: boolean;
  /**
   * `plain` for a confirmation that loses nothing -- putting an old version of
   * a skill back is itself undoable -- so it is not drawn as a warning.
   */
  tone?: 'danger' | 'plain';
  /** Pin the strip at a point instead of letting it flow in the layout — for
      a delete confirmed from a right-click menu, where there is no row left
      wide enough to hold it in place. */
  place?: { x: number; y: number };
}): JSX.Element {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);

  const style = place
    ? {
        left: Math.max(8, Math.min(place.x, globalThis.innerWidth - 320)),
        top: Math.max(8, Math.min(place.y, globalThis.innerHeight - 100)),
      }
    : undefined;

  return (
    <div
      className={`confirm${place ? ' confirm--floating' : ''}${tone === 'plain' ? ' confirm--plain' : ''}`}
      style={style}
      role="alertdialog"
      aria-label={confirmLabel}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <p className="confirm__text">{text}</p>
      <div className="confirm__actions">
        <button
          type="button"
          ref={first}
          className="btn btn--quiet"
          onClick={onCancel}
          disabled={working}
        >
          Cancel
        </button>
        <button
          type="button"
          className={tone === 'plain' ? 'btn btn--primary' : 'btn btn--danger-solid'}
          onClick={onConfirm}
          disabled={working}
        >
          {working ? <Spinner /> : null}
          {confirmLabel}
        </button>
      </div>
    </div>
  );
}
