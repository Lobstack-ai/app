import { useState } from 'react';
import { autoAvatar, readAvatar } from '@harness/core';
import { useOptionalAppState } from '../state/app.js';
import { StockFigure } from './avatars.js';
import './sigil.css';

/**
 * An agent's face.
 *
 * 2026-10-30: every agent is Lob, Lobstack's mascot (avatars.tsx), in a head
 * shape and colour of its own -- the ones it picked, or, until it picks, the
 * ones its id lands on (`autoAvatar`, a pure function of the id, so it
 * survives a rename and two clients agree without syncing anything). An uploaded picture wins over
 * both. The tile is a rounded square rather than a circle on purpose: in a
 * product where people and agents both appear, round is a person.
 *
 * What it no longer does is say what the agent is DOING. Until today a ring
 * round the tile did that -- solid while working, breathing while waiting --
 * which drew a glowing border on every avatar in the rail, the Library and
 * the messages, and contradicted the presence dot that the rail and the team
 * strip already show beside the name (channelTeam.css had to switch it off).
 * Status is that dot, drawn by the row that owns it, and nothing else.
 *
 * The letter is kept for one case: an uploaded image that will not decode.
 */

/** One letter, the first that is a letter or a digit. */
export function monogram(name: string | undefined): string | null {
  const m = name ? /[\p{L}\p{N}]/u.exec(name) : null;
  return m ? m[0].toLocaleUpperCase() : null;
}

/** Below this the glints and mouths are dropped (sigil.css): they are noise at 14px. */
const SMALL = 22;

export interface SigilProps {
  /** The agent's id. Its default character comes from this. */
  id?: string | null;
  /** The agent's name, for assistive tech. The mark itself carries no text. */
  name?: string;
  size?: number;
  /** Dims the tile, for an agent that is off or a row that is not current. */
  muted?: boolean;
  className?: string;
  /**
   * The agent's chosen picture (`Bot.avatar`). Left out, it is read from the
   * app state by id, so every place that draws an agent shows its picture
   * without each being told. `null` forces the default character.
   */
  avatar?: string | null;
}

export function BotSigil({ id, name, size = 24, muted = false, className, avatar }: SigilProps): JSX.Element {
  const state = useOptionalAppState();
  const [broken, setBroken] = useState<string | null>(null);
  const chosen = avatar !== undefined ? avatar : id ? state?.bots.find((b) => b.id === id)?.avatar ?? null : null;
  const picture = readAvatar(chosen);
  const extra = `${size < SMALL ? ' is-small' : ''}${muted ? ' is-muted' : ''}${className ? ` ${className}` : ''}`;
  const label = name ?? 'Agent';

  if (picture.kind === 'image' && broken !== picture.src) {
    return (
      <span className={`sigil sigil--image${extra}`} style={{ width: size, height: size }} role="img" aria-label={label}>
        <img src={picture.src} alt="" width={size} height={size} draggable={false} onError={() => setBroken(picture.src)} />
      </span>
    );
  }

  if (picture.kind === 'image') {
    const letter = monogram(name) ?? '?';
    return (
      <span
        className={`sigil sigil--monogram${extra}`}
        style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}
        role="img"
        aria-label={label}
      >
        <span aria-hidden="true">{letter}</span>
      </span>
    );
  }

  const character = picture.kind === 'stock' ? { id: picture.id, hue: picture.hue } : id ? autoAvatar(id) : null;

  // No id and no picture means no identity yet -- a placeholder in the
  // new-agent form, a message whose author has been deleted. A neutral tile.
  if (!character) {
    return (
      <span className={`sigil sigil--blank${extra}`} style={{ width: size, height: size }} role="img" aria-label={label}>
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
          <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <rect x="8.5" y="11" width="15" height="12" rx="4" />
            <path d="M16 7v4M13 16.5v1M19 16.5v1" />
          </g>
        </svg>
      </span>
    );
  }

  return (
    <span
      className={`sigil sigil--char av-h${character.hue}${extra}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
      data-character={character.id}
      data-hue={character.hue}
    >
      <StockFigure id={character.id} size={size} />
    </span>
  );
}
