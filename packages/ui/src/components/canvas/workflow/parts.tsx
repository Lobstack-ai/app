import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Words } from './recipe.js';
import './workflow.css';

/*
 * The parts the recipe, the editor and the live run are drawn with: a
 * vertical flow of cards on a thin rail, each with a small node where it
 * meets the rail.
 */

export function Flow({ children, label, className }: { children: ReactNode; label: string; className?: string }): JSX.Element {
  return (
    <ol className={`flow${className ? ` ${className}` : ''}`} aria-label={label}>
      {children}
    </ol>
  );
}

/**
 * One stop on the rail. `node` replaces the plain dot (a step's number, a
 * status mark). `bare` is a label on the rail with no card under it, for the
 * heading of a group of steps.
 */
export function FlowItem({
  label,
  node,
  children,
  bare = false,
  className,
  aside,
  state,
}: {
  label?: ReactNode;
  node?: ReactNode;
  children?: ReactNode;
  bare?: boolean;
  className?: string;
  /** Top right of the card: a bot, a status, an action. */
  aside?: ReactNode;
  state?: string;
}): JSX.Element {
  return (
    <li className={`flow__item${bare ? ' flow__item--bare' : ''}${className ? ` ${className}` : ''}`} data-state={state}>
      <span className={`flow__node${node ? ' flow__node--custom' : ''}`} aria-hidden={node ? undefined : true}>
        {node ?? <span className="flow__dot" />}
      </span>
      <div className="flow__card">
        {label || aside ? (
          <div className="flow__top">
            {label ? <p className="flow__label">{label}</p> : <span />}
            {aside ? <span className="flow__aside">{aside}</span> : null}
          </div>
        ) : null}
        {children}
      </div>
    </li>
  );
}

export function FlowWords({ words, children }: { words: Words; children?: ReactNode }): JSX.Element {
  return (
    <>
      <p className="flow__headline">{words.headline}</p>
      {words.detail ? <p className="flow__detail">{words.detail}</p> : null}
      {children}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* A textarea that grows with what is typed                            */
/* ------------------------------------------------------------------ */

export function AutoGrow({
  value,
  onChange,
  minRows = 2,
  className = 'field',
  ...rest
}: {
  value: string;
  onChange: (v: string) => void;
  minRows?: number;
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  id?: string;
  autoFocus?: boolean;
}): JSX.Element {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Measured before paint, so the box never shows a scrollbar for a frame and then jumps.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      className={`${className} autogrow`}
      rows={minRows}
      value={value}
      onChange={(e) => onChange(e.currentTarget.value)}
      {...rest}
    />
  );
}

/* ------------------------------------------------------------------ */
/* A chip that opens a small popover                                   */
/* ------------------------------------------------------------------ */

/**
 * A step's control, closed: what it is and what it is set to. Open: a small
 * panel under it. Escape closes it and puts focus back on the chip; a click
 * anywhere else closes it too, except inside a Select's list, which is drawn
 * in a portal outside this box.
 */
export function ChipPopover({
  name,
  value,
  set,
  children,
  glyph,
}: {
  name: string;
  value: ReactNode;
  /** Changed from its default: drawn in ink rather than faint. */
  set: boolean;
  glyph?: ReactNode;
  children: (close: () => void) => ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const [end, setEnd] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();

  // Measured before paint: a panel that would run past the pane opens leftwards from the chip.
  useLayoutEffect(() => {
    if (!open || !pop.current || !chip.current) return;
    const scroller = chip.current.closest('.pane__body') ?? document.documentElement;
    const limit = scroller.getBoundingClientRect().right - 8;
    setEnd(chip.current.getBoundingClientRect().left + pop.current.offsetWidth > limit);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent): void => {
      const t = e.target as Element | null;
      if (box.current?.contains(t)) return;
      if (t?.closest?.('[role="listbox"]')) return;
      setOpen(false);
    };
    globalThis.addEventListener('mousedown', onDown);
    return () => globalThis.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('.wf-pop input, .wf-pop textarea, .wf-pop button')?.focus();
  }, [open]);

  const close = (): void => {
    setOpen(false);
    chip.current?.focus();
  };

  return (
    <span className="wf-chipwrap" ref={box}>
      <button
        ref={chip}
        type="button"
        className={`wf-chip${set ? ' is-set' : ''}${open ? ' is-open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {glyph ? <span className="wf-chip__glyph">{glyph}</span> : null}
        <span className="wf-chip__k">{name}</span>
        <span className="wf-chip__v">{value}</span>
      </button>
      {open ? (
        <div
          ref={pop}
          className={`wf-pop${end ? ' wf-pop--end' : ''}`}
          id={id}
          role="dialog"
          aria-label={name}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        >
          {children(close)}
        </div>
      ) : null}
    </span>
  );
}

/** Re-render on a clock while something is live (an elapsed time), and not otherwise. */
export function useNow(live: boolean, every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return undefined;
    setNow(Date.now());
    const t = globalThis.setInterval(() => setNow(Date.now()), every);
    return () => globalThis.clearInterval(t);
  }, [live, every]);
  return now;
}
