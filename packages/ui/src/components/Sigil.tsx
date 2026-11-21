import { useState } from 'react';
import { autoAvatar, readAvatar } from '@harness/core';
import { useOptionalAppState } from '../state/app.js';
import { LOB_STATE_WORDS, LobEyes, LobFigure, SMALL, livelyAttr, lobSizeClass, type LobState } from './avatars.js';
import './sigil.css';

/**
 * An agent's face.
 *
 * 2026-10-31: every agent is Lob, Lobstack's mascot (avatars.tsx), in a
 * colour of its own -- the one it picked, or, until it picks, the one its id
 * lands on (`autoAvatar`, a pure function of the id, so it survives a rename
 * and two clients agree without syncing anything). Lob is drawn straight on
 * the UI, with no tile. An uploaded picture wins over both.
 *
 * What the agent is DOING it says only when the caller passes `state`
 * (2026-11-01, when Lob replaced the orb): then Lob's own eyes say it --
 * glancing while it works, looking up while it waits on you, flat when it is
 * stuck (avatars.tsx) -- so a live agent is one face that moves, never a face
 * with an orb beside it. An uploaded picture has no eyes to move; it gets a
 * band of Lob's eyes across its foot (`LobEyes`). Until 2026-10-30 a ring
 * round the tile said it, which drew a glowing border on every avatar; there
 * is no ring, and no colour for a state.
 *
 * The letter is kept for one case: an uploaded image that will not decode.
 */

/** One letter, the first that is a letter or a digit. */
export function monogram(name: string | undefined): string | null {
  const m = name ? /[\p{L}\p{N}]/u.exec(name) : null;
  return m ? m[0].toLocaleUpperCase() : null;
}

/**
 * Two letters for a name on the narrow sidebar (UX sweep A-30): the first
 * letters of the first two words ("Repo Watcher" → "RW"), or the first two of
 * a one-word name ("Ledger" → "Le"). Two, because one letter repeats too
 * often in a list of agents to tell them apart.
 */
export function initials(name: string | undefined): string {
  const words = (name ?? '').split(/[\s_\-#]+/u).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length === 0) return '';
  const first = (w: string): string => (/[\p{L}\p{N}]/u.exec(w)?.[0] ?? '').toLocaleUpperCase();
  if (words.length > 1) return first(words[0]!) + first(words[1]!);
  const letters = [...words[0]!].filter((c) => /[\p{L}\p{N}]/u.test(c));
  return (letters[0] ?? '').toLocaleUpperCase() + (letters[1] ?? '').toLocaleLowerCase();
}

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
  /** What the agent is doing now, shown by its eyes. Left out: still. */
  state?: LobState | null;
}

export function BotSigil({ id, name, size = 24, muted = false, className, avatar, state: live = null }: SigilProps): JSX.Element {
  const state = useOptionalAppState();
  const [broken, setBroken] = useState<string | null>(null);
  const chosen = avatar !== undefined ? avatar : id ? state?.bots.find((b) => b.id === id)?.avatar ?? null : null;
  const picture = readAvatar(chosen);
  const extra = `${size < SMALL ? ' is-small' : ''}${muted ? ' is-muted' : ''}${className ? ` ${className}` : ''}`;
  const label = `${name ?? 'Agent'}${live ? `, ${LOB_STATE_WORDS[live]}` : ''}`;

  if (picture.kind === 'image' && broken !== picture.src) {
    return (
      <span className={`sigil sigil--image${extra}`} style={{ width: size, height: size }} role="img" aria-label={label}>
        <img src={picture.src} alt="" width={size} height={size} draggable={false} onError={() => setBroken(picture.src)} />
        {live ? <LobEyes state={live} /> : null}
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
        {live ? <LobEyes state={live} /> : null}
      </span>
    );
  }

  const colour = picture.kind === 'stock' ? picture.id : id ? autoAvatar(id) : null;

  // No id and no picture means no identity yet -- a placeholder in the
  // new-agent form, a message whose author has been deleted. A neutral tile.
  if (!colour) {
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
      className={`sigil sigil--lob lob--${colour}${extra}${size >= SMALL ? lobSizeClass(size) : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
      data-colour={colour}
      data-lob={live ?? undefined}
      {...livelyAttr(size)}
    >
      <LobFigure size={size} expression={live === 'stuck' ? 'stuck' : 'default'} />
    </span>
  );
}
