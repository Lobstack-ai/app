import type { CSSProperties, ReactNode } from 'react';
import './skeleton.css';

/**
 * The shape of what is coming, instead of the word "Loading…".
 *
 * A line of text where a list will be makes the list arrive as a jump: the
 * page reflows from one sentence to twelve rows. A skeleton is drawn in the
 * list's own geometry -- the row height, the lead mark, the column widths --
 * so when the data lands nothing moves; the grey just fills in.
 *
 * Every skeleton is one `role="status"` with a spoken "Loading", because a
 * screen reader cannot see grey bars and should not be read twenty of them.
 */

/** Widths cycled through so a stack of bars reads as text, not as a barcode. */
const TITLE_W = ['46%', '62%', '38%', '54%', '42%'];
const META_W = ['28%', '34%', '22%', '30%', '26%'];
const CONV_W = ['64%', '48%', '70%', '56%', '40%'];

export function Skeleton({
  w,
  h = 10,
  round = false,
  className = '',
  style,
}: {
  w?: number | string;
  h?: number | string;
  /** A circle or a pill rather than a bar. */
  round?: boolean;
  className?: string;
  style?: CSSProperties;
}): JSX.Element {
  return (
    <span
      className={`skel${round ? ' skel--round' : ''}${className ? ` ${className}` : ''}`}
      style={{ width: w, height: h, ...style }}
      aria-hidden="true"
    />
  );
}

/** The one accessible wrapper every skeleton shape sits in. */
function Loading({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <div className={className} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/**
 * Rows: a lead mark, a title and a line of metadata, and optionally a pill on
 * the right. The lead is a bot's sigil, a document's page, or a connector's tile,
 * at the size each list actually draws it.
 */
export function SkeletonRows({
  rows = 3,
  lead = 'sigil',
  trail = false,
  ruled = false,
  label = 'Loading',
}: {
  rows?: number;
  lead?: 'sigil' | 'doc' | 'tile' | 'none';
  trail?: boolean;
  /** Hairlines between rows, for the lists that have them. */
  ruled?: boolean;
  label?: string;
}): JSX.Element {
  return (
    <Loading label={label} className={`skel-rows${ruled ? ' skel-rows--ruled' : ''} skel-rows--${lead}`}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skel-row">
          {lead === 'sigil' ? <Skeleton w={22} h={22} className="skel--sigil" /> : null}
          {lead === 'doc' ? <Skeleton w={32} h={36} className="skel--doc" /> : null}
          {lead === 'tile' ? <Skeleton w={34} h={34} className="skel--tile" /> : null}
          <span className="skel-row__main">
            <Skeleton w={TITLE_W[i % TITLE_W.length]} h={11} />
            <Skeleton w={META_W[i % META_W.length]} h={9} />
          </span>
          {trail ? <Skeleton w={64} h={22} round /> : null}
        </div>
      ))}
    </Loading>
  );
}

/** The Library's table: its header and its five columns, empty. */
export function SkeletonTable({ rows = 6, label = 'Loading' }: { rows?: number; label?: string }): JSX.Element {
  return (
    <Loading label={label} className="lib skel-table">
      <div className="lib__row lib__row--head" aria-hidden="true">
        <span className="lib__name">Name</span>
        <span className="lib__bot">Agent</span>
        <span className="lib__thread">Conversation</span>
        <span className="lib__num lib__when">Updated</span>
        <span className="lib__num lib__size">Size</span>
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="lib__row skel-table__row" aria-hidden="true">
          <span className="lib__name skel-table__name">
            <Skeleton w={34} h={40} className="skel--doc" />
            <span className="skel-row__main">
              <Skeleton w={TITLE_W[i % TITLE_W.length]} h={11} />
              <Skeleton w={META_W[i % META_W.length]} h={9} />
            </span>
          </span>
          <span className="lib__bot skel-table__cell">
            <Skeleton w={18} h={18} round />
            <Skeleton w="50%" h={10} />
          </span>
          <span className="lib__thread skel-table__cell">
            <Skeleton w={CONV_W[i % CONV_W.length]} h={10} />
          </span>
          <span className="lib__when skel-table__cell skel-table__cell--end">
            <Skeleton w="60%" h={10} />
          </span>
          <span className="lib__size skel-table__cell skel-table__cell--end">
            <Skeleton w="50%" h={10} />
          </span>
        </div>
      ))}
    </Loading>
  );
}

/** Cards on a shelf, in the Skills library's own grid. */
export function SkeletonCards({ cards = 6, label = 'Loading' }: { cards?: number; label?: string }): JSX.Element {
  return (
    <Loading label={label} className="skel-cards">
      <Skeleton w="44%" h={11} className="skel-cards__lede" />
      <Skeleton w={120} h={12} className="skel-cards__title" />
      <ul className="skill-shelf" aria-hidden="true">
        {Array.from({ length: cards }, (_, i) => (
          <li key={i} className="skill-card">
            <Skeleton w={TITLE_W[i % TITLE_W.length]} h={12} />
            <span className="skel-row__main skel-cards__desc">
              <Skeleton w="92%" h={9} />
              <Skeleton w="70%" h={9} />
            </span>
            <Skeleton w={64} h={30} className="skel--control" />
          </li>
        ))}
      </ul>
    </Loading>
  );
}

/** A conversation opening: a few turns, each a sigil, a name and a paragraph. */
export function SkeletonThread({ label = 'Opening the conversation' }: { label?: string }): JSX.Element {
  const turns = [3, 2, 4];
  return (
    <Loading label={label} className="skel-thread">
      {turns.map((lines, i) => (
        <div key={i} className="skel-turn">
          <Skeleton w={28} h={28} className="skel--tile" />
          <span className="skel-turn__body">
            <Skeleton w={i % 2 ? 72 : 96} h={11} />
            {Array.from({ length: lines }, (_, j) => (
              <Skeleton key={j} w={j === lines - 1 ? '58%' : '100%'} h={10} />
            ))}
          </span>
        </div>
      ))}
    </Loading>
  );
}
