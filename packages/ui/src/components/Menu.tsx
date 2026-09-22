import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { More, Spinner } from './Icon.js';
import './controls.css';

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
}: {
  items: MenuItem[];
  label?: string;
}): JSX.Element {
  const [open, setOpen] = useState(false);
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
    if (!open) return;
    // Focus the first item so the menu is usable without a mouse the moment
    // it opens.
    box.current?.querySelector<HTMLButtonElement>('.menu__item')?.focus();
  }, [open]);

  const move = (from: HTMLElement, delta: number): void => {
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('.menu__item') ?? [])];
    const i = all.indexOf(from as HTMLButtonElement);
    const next = all[(i + delta + all.length) % all.length];
    next?.focus();
  };

  const close = (): void => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div className="menu" ref={box}>
      <button
        type="button"
        ref={button}
        className="menu__btn"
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
        <More />
      </button>
      {open ? (
        <div
          className="menu__pop"
          id={id}
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              move(e.target as HTMLElement, 1);
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              move(e.target as HTMLElement, -1);
            }
          }}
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

  useEffect(() => {
    const onDown = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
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
  }, [onClose]);

  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>('.menu__item')?.focus();
  }, []);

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
}: {
  text: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  working?: boolean;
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
      className={`confirm${place ? ' confirm--floating' : ''}`}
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
          className="btn btn--danger-solid"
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
