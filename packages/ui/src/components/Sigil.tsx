import { useState } from 'react';
import { botFace, botRuntime, outsideAgentId } from '@harness/core';
import { useOptionalAppState } from '../state/app.js';
import { RUNTIME_MARKS } from '../lib/runtimeMarks.js';
import { runtimeBrand } from '../lib/runtimes.js';
import { BRAND_DISC, DISC, LOOKS } from './agentLook.js';
import './sigil.css';

/**
 * An agent's picture, from the LobstackOS design (2026-12-26): one line
 * drawing on a soft disc, with a dot at the corner that says what it is
 * doing. No robots.
 *
 * Which drawing: the one the person picked, else the one its job template or
 * its id lands on (core `botFace`), so it survives a rename and two computers
 * agree. A picture the person uploaded wins. An agent from another company
 * (Claude Code, Codex) keeps its maker's mark on its maker's color, or its
 * initials.
 *
 * Every picture is a fixed `size` square, so a row never shifts as it loads.
 */

/** What an agent is doing. No state is idle, or done. */
export type LobState = 'working' | 'waiting' | 'stuck';

/** The words for each state, for assistive tech and tooltips. */
export const LOB_STATE_WORDS: Record<LobState, string> = {
  working: 'working',
  waiting: 'waiting on you',
  stuck: 'stuck',
};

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
  /** The agent's id. Its picture comes from this. */
  id?: string | null;
  /** The agent's name, for assistive tech, and for the picture when there is no id. */
  name?: string;
  size?: number;
  /** Dims it, for an agent that is off or a row that is not current. */
  muted?: boolean;
  className?: string;
  /**
   * The agent's chosen picture (`Bot.avatar`). Left out, it is read from the
   * app state by id, so every place that draws an agent shows its picture
   * without each being told. `null` forces the default.
   */
  avatar?: string | null;
  /** What the agent is doing now, shown by the dot. Left out: no dot. */
  state?: LobState | 'idle' | null;
}

export function BotSigil({ id, name, size = 24, muted = false, className, avatar, state: live = null }: SigilProps): JSX.Element {
  const state = useOptionalAppState();
  const [broken, setBroken] = useState<string | null>(null);
  const bot = id ? state?.bots.find((b) => b.id === id) : undefined;
  const runtime = bot ? (botRuntime(bot) ?? bot.modelPolicy?.primary ?? null) : null;
  const face = botFace({ id, name, avatar: avatar !== undefined ? avatar : (bot?.avatar ?? null), role: bot?.role ?? null, model: runtime });
  const words = live && live !== 'idle' ? `, ${LOB_STATE_WORDS[live]}` : '';
  const brand = face.kind === 'outside' ? runtimeBrand(outsideAgentId(runtime)) : undefined;
  const look = face.kind === 'lob' ? LOOKS[face.id] : null;
  const letters = size < 16 ? (monogram(name) ?? '?') : initials(name) || '?';
  const icon = Math.round(size / 2);

  return (
    <span
      className={`sigil${size < 20 ? ' is-small' : ''}${muted ? ' is-muted' : ''}${brand ? ' sigil--brand' : ''}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${name ?? 'Agent'}${words}`}
      data-face={face.kind === 'lob' ? face.id : face.kind}
      data-doing={live ?? undefined}
    >
      {face.kind === 'image' && broken !== face.src ? (
        <img src={face.src} alt="" width={size} height={size} draggable={false} onError={() => setBroken(face.src)} />
      ) : (
        <span className="sigil__disc" style={{ background: look ? `linear-gradient(180deg, ${look.from}, ${look.to})` : brand ? (BRAND_DISC[brand] ?? DISC) : DISC }}>
          {look ? (
            <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d={look.path} />
            </svg>
          ) : brand ? (
            <svg width={Math.round(size * 0.54)} height={Math.round(size * 0.54)} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
              <path d={RUNTIME_MARKS[brand].path} />
            </svg>
          ) : face.kind === 'none' ? (
            <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden="true" focusable="false">
              <path d="M12 5v14M5 12h14" />
            </svg>
          ) : (
            <span className="sigil__letters" style={{ fontSize: Math.max(8, Math.round(size * (letters.length > 1 ? 0.38 : 0.46))) }} aria-hidden="true">
              {letters}
            </span>
          )}
        </span>
      )}
      {live ? <i className={`sigil__dot sigil__dot--${live}`} aria-hidden="true" /> : null}
    </span>
  );
}
