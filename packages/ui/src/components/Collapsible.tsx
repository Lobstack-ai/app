import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from './Icon.js';
import './collapsible.css';

/*
 * One disclosure, used everywhere.
 *
 * There were five of these, hand-rolled, all the same shape: a chevron, a
 * label, sometimes a count, `aria-expanded` on the button, an `is-open` class
 * on the parent, and children rendered only when open. They differed in the
 * details that matter least and agreed on the details that matter most, which
 * is the signature of a component nobody got round to extracting.
 *
 * The rule they all got right and this keeps: children are NOT RENDERED when
 * closed, rather than hidden with CSS. A collapsed Models table that still
 * mounts every row is a collapsed table that still costs what an open one
 * costs, and the whole reason Settings needed this is that those rows are
 * unbounded.
 *
 * `summary` is for the line that should be readable WITHOUT opening — "Running
 * on Copilot · signed in". A disclosure whose closed state says nothing but
 * its own title has made the page shorter and told the reader less, which is
 * not the trade this is here to make.
 */

interface Props {
  /** The heading. Rendered inside the button, so it is the click target. */
  label: ReactNode;
  /** Shown to the right of the label when CLOSED. The answer without the click. */
  summary?: ReactNode;
  /** A count, shown always. Tabular, so a list that grows does not jiggle. */
  count?: number;
  /** Open on first render. Sections that are reference material default closed. */
  defaultOpen?: boolean;
  /** `h2` inside a page section, `h3` in a drawer. Default `h2`. */
  level?: 'h2' | 'h3';
  /** Extra class on the wrapping `<section>`, for per-use spacing. */
  className?: string;
  children: ReactNode;
}

export function Collapsible({
  label,
  summary,
  count,
  defaultOpen = false,
  level = 'h2',
  className,
  children,
}: Props): JSX.Element {
  const [open, setOpen] = useState(defaultOpen);
  /*
   * `aria-controls` needs an id that exists. useId rather than a counter
   * because two Collapsibles can mount in the same tick from different
   * subtrees, and a module-level counter makes that a race that only shows up
   * as a screen reader reading the wrong panel.
   */
  const panelId = useId();
  const Heading = level;

  return (
    <section className={`collapse${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      <Heading className="collapse__head">
        <button
          type="button"
          className="collapse__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="collapse__chev" aria-hidden="true">
            {open ? <ChevronDown /> : <ChevronRight />}
          </span>
          <span className="collapse__label">{label}</span>
          {typeof count === 'number' ? <span className="collapse__count">{count}</span> : null}
          {!open && summary ? <span className="collapse__summary">{summary}</span> : null}
        </button>
      </Heading>
      {open ? (
        <div className="collapse__body" id={panelId}>
          {children}
        </div>
      ) : (
        /*
         * An empty element carrying the id, so `aria-controls` always points at
         * something real. Pointing at a node that does not exist is the most
         * common way this pattern is got wrong, and it degrades silently.
         */
        <div id={panelId} hidden />
      )}
    </section>
  );
}
