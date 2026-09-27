import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { typeahead, type TypeaheadState } from '../lib/typeahead.js';
import { Check, ChevronDown, Search } from './Icon.js';
import './select.css';

/**
 * A dropdown that belongs to this interface.
 *
 * A native `<select>` cannot be made to fit. `appearance: none` gets you the
 * closed control, but the *list* is drawn by the operating system: square
 * corners, its own type, its own greys, its own scrollbar. On Windows that is
 * a white rectangle in the middle of a near-black app, which is exactly the
 * "retro box" that gives the whole screen away.
 *
 * So the list is ours. What we owe in return is everything the native control
 * gave away for free, and the list below is the actual contract:
 *
 *   - `role="listbox"` with `aria-activedescendant`, so a screen reader
 *     announces the same thing it would for a native select.
 *   - Enter, Space, Up and Down open it. Up and Down move; Home and End jump;
 *     Enter and Space commit; Escape cancels and restores the previous value;
 *     Tab commits and moves on.
 *   - Typeahead: press `f`, `r`, `i` and it lands on Friday, the way a real
 *     select does. The buffer clears after 600ms.
 *   - Closed, Up and Down step through values without opening anything, which
 *     is how a keyboard user actually changes one of these.
 *
 * It renders through a portal because the drawer that holds most of these
 * scrolls, and an absolutely positioned popup inside a scrolling box is a
 * popup with its bottom cut off.
 */

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
  /** Optional second line: a model's provider, a connector's transport. */
  note?: string;
  glyph?: ReactNode;
  disabled?: boolean;
}

interface Props<T extends string | number> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  /** Shown when `value` matches no option. */
  placeholder?: string;
  id?: string;
  disabled?: boolean;
  /** Labels the control for assistive tech when there is no visible <label>. */
  ariaLabel?: string;
  className?: string;
}

/** Where the popup goes, in viewport coordinates. */
interface Anchor {
  /** Which edge the popup is pinned to, and how far in from it. */
  side: 'left' | 'right';
  offset: number;
  top: number;
  /** The trigger's width, which the popup matches but may exceed. */
  width: number;
  maxWidth: number;
  /** Set when the popup had to flip above the trigger. */
  above: boolean;
  maxHeight: number;
}

const GAP = 6;
const MIN_ROOM = 168;
/** More options than this and the list gets a filter box. */
const SEARCH_AFTER = 8;
/** Room a popup is allowed to claim beyond its trigger before it wraps. */
const MAX_WIDTH = 400;
/** Keep this much clear of the window edge. */
const EDGE = 12;

export function Select<T extends string | number>({
  value,
  options,
  onChange,
  placeholder = 'Select…',
  id,
  disabled = false,
  ariaLabel,
  className,
}: Props<T>): JSX.Element {
  const reactId = useId();
  const baseId = id ?? `sel${reactId}`;
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [active, setActive] = useState(0);
  // The capture handler above is bound once per open, so it reads the live
  // index from here rather than closing over a stale render's copy.
  const activeRef = useRef(0);
  activeRef.current = active;

  const trigger = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const typed = useRef<TypeaheadState>({ buffer: '', at: 0 });

  /*
   * A long list gets a filter box.
   *
   * Typeahead is right for eight weekdays and wrong for forty models, where
   * the name you want starts with the same six letters as nine others. Past
   * `SEARCH_AFTER` options, what you type goes into a box at the top of the
   * list and narrows it; the arrows walk what is left.
   */
  const searchable = options.length > SEARCH_AFTER;
  const [query, setQuery] = useState('');
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = options.map((_, i) => i);
    if (!q) return all;
    return all.filter((i) => {
      const o = options[i]!;
      return `${o.label} ${o.note ?? ''}`.toLowerCase().includes(q);
    });
  }, [options, query]);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value],
  );
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  /* ---------------------------------------------------------------- */
  /* Position                                                          */
  /* ---------------------------------------------------------------- */

  const place = useCallback((): void => {
    const el = trigger.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const below = globalThis.innerHeight - r.bottom - GAP * 2;
    const above = r.top - GAP * 2;
    // Prefer below, but flip when below is too cramped to show a few rows and
    // there is materially more space the other way.
    const flip = below < MIN_ROOM && above > below;

    /*
     * The popup matches the trigger's width but is allowed to exceed it.
     *
     * Two of these sit in a two-column grid inside a 400px drawer, which
     * leaves the trigger about 170px wide -- narrow enough that "GPT-5.6 Luna"
     * closes to "GPT-5…". Truncating the *closed* control is fine; truncating
     * the list you opened to read is not. So the list grows to its content,
     * and pins to whichever edge of the trigger has room, so a control near
     * the right of the window opens leftwards instead of off-screen.
     */
    const roomRight = globalThis.innerWidth - r.left - EDGE;
    const roomLeft = r.right - EDGE;
    const side = roomRight < Math.min(MAX_WIDTH, roomLeft) ? 'right' : 'left';

    setAnchor({
      side,
      offset: side === 'left' ? r.left : globalThis.innerWidth - r.right,
      width: r.width,
      maxWidth: Math.max(r.width, Math.min(MAX_WIDTH, side === 'left' ? roomRight : roomLeft)),
      top: flip ? r.top - GAP : r.bottom + GAP,
      above: flip,
      maxHeight: Math.max(120, Math.min(320, flip ? above : below)),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    // Any ancestor scrolling moves the trigger, so follow it rather than
    // leaving the popup floating over the wrong row.
    const onMove = (): void => place();
    globalThis.addEventListener('scroll', onMove, true);
    globalThis.addEventListener('resize', onMove);
    return () => {
      globalThis.removeEventListener('scroll', onMove, true);
      globalThis.removeEventListener('resize', onMove);
    };
  }, [open, place]);

  /* ---------------------------------------------------------------- */
  /* Open and close                                                    */
  /* ---------------------------------------------------------------- */

  const openList = useCallback((): void => {
    if (disabled) return;
    setQuery('');
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  }, [disabled, selectedIndex]);

  const close = useCallback((refocus = true): void => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  }, []);

  const commit = useCallback(
    (index: number): void => {
      const option = options[index];
      if (!option || option.disabled) return;
      if (option.value !== value) onChange(option.value);
      close();
    },
    [close, onChange, options, value],
  );

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (pop.current?.contains(target) || trigger.current?.contains(target)) return;
      close(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [close, open]);

  // The popup takes focus so it can own the keyboard while it is up; closing
  // hands focus back to the trigger, so tabbing never lands somewhere strange.
  useEffect(() => {
    if (!open) return;
    if (searchable) search.current?.focus();
    else pop.current?.focus();
  }, [open, searchable]);

  // A narrower list keeps the highlight on something that is still in it.
  useEffect(() => {
    if (!open || !query) return;
    const first = visible.find((i) => !options[i]?.disabled);
    if (first !== undefined) setActive(first);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the active row in view when the arrow keys walk past the fold.
  useEffect(() => {
    if (!open) return;
    pop.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  /* ---------------------------------------------------------------- */
  /* Keyboard                                                          */
  /* ---------------------------------------------------------------- */

  /** The next selectable row in a direction, skipping disabled ones. */
  const step = useCallback(
    (from: number, delta: number): number => {
      // Over what is showing, which is every option unless a filter is typed.
      const rows = visibleRef.current;
      const n = rows.length;
      if (n === 0) return from;
      let at = rows.indexOf(from);
      if (at < 0) at = delta > 0 ? -1 : n;
      for (let hop = 0; hop < n; hop += 1) {
        at = (at + delta + n) % n;
        const i = rows[at]!;
        if (!options[i]?.disabled) return i;
      }
      return from;
    },
    [options],
  );

  const edge = useCallback(
    (end: 'first' | 'last'): number => {
      const rows = visibleRef.current;
      const order = end === 'first' ? rows : [...rows].reverse();
      return order.find((i) => !options[i]?.disabled) ?? 0;
    },
    [options],
  );

  /** Jump to the option matching what was typed. See lib/typeahead.ts. */
  const runTypeahead = useCallback(
    (key: string, from: number): number => {
      const out = typeahead(options, key, from, typed.current, Date.now());
      typed.current = out.state;
      return out.index;
    },
    [options],
  );

  const onTriggerKey = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (open) return;
    switch (e.key) {
      case 'Enter':
      case ' ':
      case 'ArrowDown':
      case 'ArrowUp':
        e.preventDefault();
        openList();
        break;
      case 'Home':
      case 'End':
        e.preventDefault();
        commit(edge(e.key === 'Home' ? 'first' : 'last'));
        break;
      default:
        // Closed, a printable key selects directly -- no list, no ceremony.
        if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          commit(runTypeahead(e.key, selectedIndex));
        }
    }
  };

  /*
   * The open list owns the keyboard, and it takes it in the capture phase.
   *
   * The drawer and the app shell both listen for Escape on `window`. React
   * dispatches from the root container, which is *below* window in the tree,
   * so by the time a React onKeyDown runs, stopping propagation is too late
   * for anything already bound up there -- one Escape closed the dropdown and
   * the drawer behind it in a single keystroke. A capture listener on window
   * runs before every one of them, so the layer that is actually on top gets
   * first refusal on the key, which is what a stacked overlay is supposed to
   * mean.
   */
  useEffect(() => {
    if (!open) return undefined;

    const onKey = (e: KeyboardEvent): void => {
      const printable = e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey;
      // With a filter box, letters, spaces and Backspace are the box's; Home
      // and End move its caret.
      if (searchable && (printable || ['Backspace', 'Delete', 'Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key))) {
        return;
      }
      const known =
        printable ||
        ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape', 'Tab'].includes(e.key);
      if (!known) return;

      // Tab is deliberately not swallowed: it commits and lets focus move on,
      // the way a native select does.
      if (e.key !== 'Tab') {
        e.stopPropagation();
        e.preventDefault();
      }

      switch (e.key) {
        case 'ArrowDown':
          setActive((i) => step(i, 1));
          break;
        case 'ArrowUp':
          setActive((i) => step(i, -1));
          break;
        case 'Home':
          setActive(edge('first'));
          break;
        case 'End':
          setActive(edge('last'));
          break;
        case 'Enter':
        case ' ':
          if (visibleRef.current.includes(activeRef.current)) commit(activeRef.current);
          break;
        case 'Escape':
          close();
          break;
        case 'Tab':
          commit(activeRef.current);
          break;
        default:
          setActive((i) => runTypeahead(e.key, i));
      }
    };

    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, [open, searchable, step, edge, commit, close, runTypeahead]);

  /* ---------------------------------------------------------------- */

  return (
    <>
      <button
        ref={trigger}
        type="button"
        id={baseId}
        className={`sel${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}
        disabled={disabled}
        onClick={() => (open ? close() : openList())}
        onKeyDown={onTriggerKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-controls={open ? `${baseId}-list` : undefined}
      >
        {selected?.glyph ? <span className="sel__glyph">{selected.glyph}</span> : null}
        <span className={`sel__value${selected ? '' : ' sel__value--empty'}`}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown className="sel__caret" size={14} />
      </button>

      {open && anchor
        ? createPortal(
            <div
              ref={pop}
              id={`${baseId}-list`}
              className={`sel__pop${anchor.above ? ' sel__pop--above' : ''}`}
              style={{
                [anchor.side]: anchor.offset,
                minWidth: anchor.width,
                maxWidth: anchor.maxWidth,
                maxHeight: anchor.maxHeight,
                ...(anchor.above
                  ? { bottom: globalThis.innerHeight - anchor.top }
                  : { top: anchor.top }),
              }}
              role="listbox"
              tabIndex={-1}
              aria-activedescendant={`${baseId}-opt-${active}`}
              aria-labelledby={baseId}
            >
              {searchable ? (
                <div className="sel__search">
                  <Search size={13} />
                  <input
                    ref={search}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter…"
                    aria-label="Filter the list"
                    aria-controls={`${baseId}-list`}
                    aria-activedescendant={`${baseId}-opt-${active}`}
                    spellCheck={false}
                    autoComplete="off"
                  />
                </div>
              ) : null}
              {searchable && visible.length === 0 ? <p className="sel__none">Nothing matches “{query}”.</p> : null}
              {visible.map((i) => options[i]!).map((option, n) => {
                const i = visible[n]!;
                return (
                <div
                  key={String(option.value)}
                  id={`${baseId}-opt-${i}`}
                  data-index={i}
                  className={
                    'sel__opt' +
                    (i === active ? ' is-active' : '') +
                    (option.value === value ? ' is-on' : '') +
                    (option.disabled ? ' is-off' : '')
                  }
                  role="option"
                  aria-selected={option.value === value}
                  aria-disabled={option.disabled || undefined}
                  onMouseEnter={() => !option.disabled && setActive(i)}
                  onClick={() => commit(i)}
                >
                  {option.glyph ? <span className="sel__glyph">{option.glyph}</span> : null}
                  <span className="sel__opt-text">
                    <span className="sel__opt-label">{option.label}</span>
                    {option.note ? <span className="sel__opt-note">{option.note}</span> : null}
                  </span>
                  <span className="sel__tick">
                    {option.value === value ? <Check size={14} /> : null}
                  </span>
                </div>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
