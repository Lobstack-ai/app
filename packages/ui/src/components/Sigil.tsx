import { sigilShape } from '../lib/sigil.js';
import { readAvatar, type PresenceState } from '@harness/core';
import { useOptionalAppState } from '../state/app.js';
import { StockFigure } from './avatars.js';
import './sigil.css';

/**
 * A bot's mark.
 *
 * Two initials in a circle is what an interface renders when nobody has
 * decided what a bot should look like. It also fails at the size it is
 * actually used: at 20px in the rail, "RE" and "RW" are the same grey smudge,
 * so you end up reading the name anyway -- which is the exact work an avatar
 * exists to save.
 *
 * So the mark is generated instead. Each bot gets a tile in its own hue with a
 * geometric figure on it, both derived from its id: eight figures, four
 * rotations, ten hues. 320 combinations, which for a workspace with a handful
 * of bots means a collision is not something anyone will see.
 *
 * Three properties that matter more than how it looks:
 *
 *   - It is a pure function of the id. No schema change, no protocol change,
 *     no asset to ship. An existing workspace gets marks for free, and two
 *     clients agree on what a bot looks like without exchanging anything.
 *   - It survives a rename. Change a bot's name and its mark is unchanged,
 *     because the identity you recognise is not the text.
 *   - Shape carries it, not just colour. Ten hues alone would leave two bots
 *     indistinguishable to a colour-blind eye and identical in a screenshot;
 *     the figure is the part that still works in greyscale.
 *
 * The tile is a rounded square rather than a circle on purpose: in a product
 * where people and agents both appear, round is a person.
 *
 * 2026-10-14: monochrome. The tile is the panel ground with ink-2 on it -- the
 * agent's initial when its name is known, its figure when not -- and colour no
 * longer says who is who. What the tile says instead is what the agent is
 * doing: a ring round it, solid while it works and breathing while it waits
 * for you, none when idle (`data-state`, sigil.css). The hue palette was
 * spending red, green and amber on identity, which are the three colours that
 * mean something else.
 */

/** What the ring shows. `stuck` reads as waiting: it will not move without you. */
type Ring = 'running' | 'waiting' | 'idle';

function ringFor(state: PresenceState | undefined, pending: number): Ring {
  if (state === 'needs_you' || state === 'stuck' || pending > 0) return 'waiting';
  if (state === 'working') return 'running';
  return 'idle';
}

/** One letter, the first that is a letter or a digit. */
export function monogram(name: string | undefined): string | null {
  const m = name ? /[\p{L}\p{N}]/u.exec(name) : null;
  return m ? m[0].toLocaleUpperCase() : null;
}

/**
 * The figures, on a 32x32 grid.
 *
 * Drawn heavy -- 2.6px strokes and solid dots -- because these are read at
 * 20px far more often than at 40, and a delicate mark at 20px is a smudge.
 * Everything sits inside a 7px inset so nothing touches the tile's corners.
 */
function motif(index: number): JSX.Element {
  switch (index) {
    // A ring with one body on it.
    case 0:
      return (
        <>
          <circle cx="16" cy="16" r="6.6" fill="none" stroke="currentColor" strokeWidth="2.4" />
          <circle cx="16" cy="7.4" r="2.8" fill="currentColor" stroke="none" />
        </>
      );
    // Three bars at different heights.
    case 1:
      return (
        <g fill="currentColor" stroke="none">
          <rect x="8.4" y="16" width="3.4" height="8" rx="1.7" />
          <rect x="14.3" y="8.6" width="3.4" height="15.4" rx="1.7" />
          <rect x="20.2" y="13" width="3.4" height="11" rx="1.7" />
        </g>
      );
    // Two nested chevrons.
    case 2:
      return (
        <g
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M11 9.5 17.5 16 11 22.5" />
          <path d="M18.5 12.5 22 16l-3.5 3.5" />
        </g>
      );
    // A quarter disc against its own outline.
    case 3:
      return (
        <>
          <path d="M8.5 23.5V16a7.5 7.5 0 0 1 7.5-7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M23.5 8.5v7.5a7.5 7.5 0 0 1-7.5 7.5" fill="currentColor" stroke="none" opacity="0.75" />
        </>
      );
    // A disc split by a gap.
    case 4:
      return (
        <>
          <path d="M14.2 8.3a7.8 7.8 0 0 0 0 15.4z" fill="currentColor" stroke="none" />
          <path d="M17.8 8.3a7.8 7.8 0 0 1 0 15.4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </>
      );
    // A constellation: three nodes and the line through them.
    case 5:
      return (
        <>
          <path d="M9.6 21.4 16 10.6l6.4 10.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" opacity="0.65" />
          <circle cx="16" cy="10" r="2.9" fill="currentColor" stroke="none" />
          <circle cx="9.2" cy="22" r="2.4" fill="currentColor" stroke="none" />
          <circle cx="22.8" cy="22" r="2.4" fill="currentColor" stroke="none" />
        </>
      );
    // Two weights on a diagonal.
    case 6:
      return (
        <g fill="currentColor" stroke="none">
          <rect x="7.8" y="7.8" width="9.2" height="9.2" rx="3" />
          <rect x="18" y="18" width="6.2" height="6.2" rx="2.2" opacity="0.8" />
        </g>
      );
    // Concentric arcs, like range.
    default:
      return (
        <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <path d="M10 20.5a8.5 8.5 0 0 1 12 0" opacity="0.55" />
          <path d="M13.2 16.6a4.4 4.4 0 0 1 5.6 0" />
          <circle cx="16" cy="12.4" r="1.9" fill="currentColor" stroke="none" />
        </g>
      );
  }
}

export interface SigilProps {
  /** The bot's id. Everything about the mark comes from this. */
  id?: string | null;
  /** The bot's name, for assistive tech. The mark itself carries no text. */
  name?: string;
  size?: number;
  /** Dims the tile, for a bot that is off or a row that is not current. */
  muted?: boolean;
  className?: string;
  /**
   * The bot's chosen picture (`Bot.avatar`). Left out, it is read from the
   * app state by id, so the sixteen places that draw a bot's mark show its
   * picture without each being told. `null` forces the generated mark.
   */
  avatar?: string | null;
}

export function BotSigil({
  id,
  name,
  size = 24,
  muted = false,
  className,
  avatar,
}: SigilProps): JSX.Element {
  const state = useOptionalAppState();
  const chosen = avatar !== undefined ? avatar : id ? state?.bots.find((b) => b.id === id)?.avatar ?? null : null;
  const picture = readAvatar(chosen);
  const classes = `${muted ? ' is-muted' : ''}${className ? ` ${className}` : ''}`;
  const presence = id ? state?.presence[id] : undefined;
  const ring = ringFor(presence?.state, presence?.pendingApprovals ?? 0);

  if (picture.kind === 'stock') {
    return (
      <span
        className={`sigil sigil--stock${classes}`}
        style={{ width: size, height: size }}
        role="img"
        aria-label={name ?? 'Agent'}
        data-state={ring}
      >
        <StockFigure id={picture.id} size={size} />
      </span>
    );
  }
  if (picture.kind === 'image') {
    return (
      <span className={`sigil sigil--image${classes}`} style={{ width: size, height: size }} role="img" aria-label={name ?? 'Agent'} data-state={ring}>
        <img src={picture.src} alt="" width={size} height={size} draggable={false} />
      </span>
    );
  }

  // No id means no identity yet -- a placeholder in the new-bot form, a
  // message whose author has been deleted. A neutral tile, not a wrong one.
  if (!id) {
    return (
      <span
        className={`sigil sigil--blank${muted ? ' is-muted' : ''}${className ? ` ${className}` : ''}`}
        style={{ width: size, height: size }}
        role="img"
        aria-label={name ?? 'Agent'}
      >
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
          <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <rect x="8.5" y="11" width="15" height="12" rx="4" />
            <path d="M16 7v4M13 16.5v1M19 16.5v1" />
          </g>
        </svg>
      </span>
    );
  }

  const letter = monogram(name);
  const { motif: figure, turn } = sigilShape(id);

  return (
    <span
      className={`sigil${letter ? ' sigil--monogram' : ''}${classes}`}
      style={{ width: size, height: size, ...(letter ? { fontSize: Math.round(size * 0.48) } : {}) }}
      role="img"
      aria-label={name ?? 'Agent'}
      data-state={ring}
    >
      {letter ? (
        <span aria-hidden="true">{letter}</span>
      ) : (
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
          <g transform={turn ? `rotate(${turn} 16 16)` : undefined}>{motif(figure)}</g>
        </svg>
      )}
    </span>
  );
}
