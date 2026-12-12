import { useEffect, useRef, useState } from 'react';
import { botFace, botRuntime } from '@harness/core';
import { useOptionalAppState } from '../state/app.js';
import { prefersReducedMotion } from '../lib/presence.js';
import { LOB_STATE_WORDS, LobImage, faceImage, type LobState } from './avatars.js';
import './sigil.css';

/**
 * An agent's face.
 *
 * 2026-12-02: every Lobstack agent is Lob (avatars.tsx), with an antenna tip
 * and colour of its own -- the one it picked, or until it picks, the one its
 * id lands on (core `botFace`/`autoAvatar`, a pure function of the id, so it
 * survives a rename and two clients agree without syncing anything). An agent
 * a job template made wears that job (a headset for Help Desk). An uploaded
 * picture wins over all of them.
 *
 * An OUTSIDE agent (Claude Code, Codex... -- its model is `acp:<id>`) never
 * wears Lob: it is somebody else's program. It gets a plain tile with its
 * initials, drawn here in CSS so any outside agent works.
 *
 * What the agent is DOING it says only when the caller passes `state`: the
 * presence dot the sidebar already uses (working, waiting on you, stuck),
 * pinned to the face's corner. The picture itself never changes with state --
 * only Lob himself has a picture per state (avatars.tsx `LobMascot`) -- but
 * the head moves with it (sigil.css, "Lob's face moves"), from `data-lob`:
 * it breathes while working, nudges now and then while waiting on you, and
 * settles once when the work ends (`done`, below).
 *
 * Every face is a fixed `size` square, so a row never shifts as it loads.
 */

/** The presence dot for each state, as `.pip--*` in rail.css names them. */
const PIP: Record<LobState, string> = { working: 'working', waiting: 'needs_you', stuck: 'stuck' };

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

/** How long `done` stays on a face: one settle. tokens.css --dur-lob-done. */
export const DONE_MS = 720;

/**
 * True for one beat after `live` goes from working or waiting to nothing: the
 * work just ended, and the head settles once. Only on a change seen here -- a
 * face that mounts at rest never settles -- and never under reduced motion.
 * A face that goes stuck, or comes back from stuck, does not settle.
 */
export function settles(before: LobState | null, now: LobState | null): boolean {
  return !now && (before === 'working' || before === 'waiting');
}

export function useJustDone(live: LobState | null): boolean {
  const [done, setDone] = useState(false);
  const was = useRef(live);
  useEffect(() => {
    const before = was.current;
    was.current = live;
    if (!settles(before, live) || prefersReducedMotion()) {
      setDone(false);
      return undefined;
    }
    setDone(true);
    const t = setTimeout(() => setDone(false), DONE_MS);
    return () => clearTimeout(t);
  }, [live]);
  return done;
}

export interface SigilProps {
  /** The agent's id. Its default face comes from this. */
  id?: string | null;
  /** The agent's name, for assistive tech, and for the face when there is no id. */
  name?: string;
  size?: number;
  /** Dims the face, for an agent that is off or a row that is not current. */
  muted?: boolean;
  className?: string;
  /**
   * The agent's chosen picture (`Bot.avatar`). Left out, it is read from the
   * app state by id, so every place that draws an agent shows its picture
   * without each being told. `null` forces the default face.
   */
  avatar?: string | null;
  /** What the agent is doing now, shown by a dot at the corner. Left out: nothing. */
  state?: LobState | null;
}

export function BotSigil({ id, name, size = 24, muted = false, className, avatar, state: live = null }: SigilProps): JSX.Element {
  const state = useOptionalAppState();
  const [broken, setBroken] = useState<string | null>(null);
  const done = useJustDone(live);
  const bot = id ? state?.bots.find((b) => b.id === id) : undefined;
  const face = botFace({
    id,
    name,
    avatar: avatar !== undefined ? avatar : (bot?.avatar ?? null),
    role: bot?.role ?? null,
    model: bot ? (botRuntime(bot) ?? bot.modelPolicy?.primary ?? null) : null,
  });
  const extra = `${size < 20 ? ' is-small' : ''}${size <= 28 ? ' is-compact' : ''}${muted ? ' is-muted' : ''}${className ? ` ${className}` : ''}`;
  const label = `${name ?? 'Agent'}${live ? `, ${LOB_STATE_WORDS[live]}` : ''}`;
  const box = { width: size, height: size };
  const pip = live ? <span className={`sigil__pip pip pip--${PIP[live]}`} aria-hidden="true" /> : null;
  const common = { role: 'img', 'aria-label': label, 'data-lob': live ?? (done ? 'done' : undefined) } as const;

  if (face.kind === 'image' && broken !== face.src) {
    return (
      <span className={`sigil sigil--image${extra}`} style={box} {...common}>
        <img src={face.src} alt="" width={size} height={size} draggable={false} onError={() => setBroken(face.src)} />
        {pip}
      </span>
    );
  }

  // An uploaded picture that will not decode, and an outside agent: letters on a plain tile.
  if (face.kind === 'image' || face.kind === 'outside') {
    const letters = size < 16 ? (monogram(name) ?? '?') : initials(name) || '?';
    return (
      <span
        className={`sigil sigil--letters${face.kind === 'outside' ? ' sigil--outside' : ''}${extra}`}
        style={{ ...box, fontSize: Math.max(8, Math.round(size * (letters.length > 1 ? 0.38 : 0.46))) }}
        data-outside={face.kind === 'outside' ? '' : undefined}
        {...common}
      >
        <span aria-hidden="true">{letters}</span>
        {pip}
      </span>
    );
  }

  // No id, no name and no picture means no identity yet -- a placeholder in
  // the new-agent form. A neutral tile.
  if (face.kind === 'none') {
    return (
      <span className={`sigil sigil--blank${extra}`} style={box} {...common}>
        <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
          <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <rect x="8.5" y="11" width="15" height="12" rx="4" />
            <path d="M16 7v4M13 16.5v1M19 16.5v1" />
          </g>
        </svg>
        {pip}
      </span>
    );
  }

  const image = faceImage(face.id);
  return (
    <span className={`sigil sigil--lob${extra}`} style={box} data-face={face.id} {...common}>
      <LobImage src={image.src} srcSet={image.srcSet} size={size} face={face.id} />
      {pip}
    </span>
  );
}
