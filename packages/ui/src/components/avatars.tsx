import type { CSSProperties } from 'react';
import { LOB_TIPS, type LobFaceId, type LobTipId } from '@harness/core';

/**
 * Lob, Lobstack's mascot (2026-12-02: the Lob-family heads).
 *
 * One head for every Lobstack agent: a rounded helmet with a dark visor and
 * two glowing eyes. Agents differ by the tip of the antenna and its accent
 * colour (core avatars.ts `LOB_TIPS`), or, when a job template made them, by
 * what they wear for the job (`LOB_JOBS`: a headset, glasses...). The art is
 * raster, made from the mascot kit by scripts/gen-avatars.mjs into
 * public/avatars: 128px WebP for every face, plus 256px for the faces Lob
 * himself wears big. Each image is drawn at a fixed width and height, so
 * nothing moves when it loads.
 *
 * DEPTH (2026-12-09). The heads are cut out on a transparent ground: no disc.
 * Their depth comes from the theme, not the picture (sigil.css `--lob-depth`):
 * a soft contact shadow on a light ground, and on a dark one a faint glow in
 * the face's own accent (`LOB_TINT`) so the silver reads against black.
 *
 * STATE. The eyes say what Lob is doing -- open pills working, big and round
 * waiting on you, sleepy arcs idle, happy arcs done -- and they are never
 * identity. Only Lob himself (`LobMascot`: the app's own Lob, where a state
 * belongs to no one agent, and the welcome and empty screens) has a picture
 * for each state. An agent's face does not change with its state; its state
 * is the presence dot the rest of the app already uses (Sigil.tsx).
 *
 * Gold is a person's yes and is never on Lob; red is an error and is never on
 * Lob either.
 */

import './sigil.css';

/** Lob himself, by look: what an empty screen or a moment shows. */
export type Expression = 'default' | 'idle' | 'happy' | 'stuck';

/** What an agent is doing. No state is idle, or done. */
export type LobState = 'working' | 'waiting' | 'stuck';

/** The words for each state, for assistive tech and tooltips. */
export const LOB_STATE_WORDS: Record<LobState, string> = {
  working: 'working',
  waiting: 'waiting on you',
  stuck: 'stuck',
};

/**
 * Each face's accent, from its eyes in the art: the colour of its glow on a
 * dark ground. Not tokens -- like the pictures, they are the art.
 */
export const LOB_TINT: Record<LobFaceId, string> = {
  sphere: '#3fd8c6',
  star: '#7b93e8',
  ring: '#f39a52',
  bolt: '#a77de0',
  leaf: '#a8e05a',
  diamond: '#5fd6f0',
  heart: '#e46f9c',
  spark: '#ec8a6a',
  cube: '#6f86e3',
  moon: '#b18ae6',
  cone: '#4fe0e0',
  flower: '#e5779b',
  headset: '#5fd0d8',
  glasses: '#8c78d8',
  pencil: '#df73a0',
  hardhat: '#f39a52',
  eyeshade: '#a8e05a',
  bowtie: '#7088e0',
};

/** Where a face's pictures are. Exported for the test that checks every file exists. */
export function faceImage(id: LobFaceId): { src: string; srcSet?: string } {
  if (LOB_TIPS.some((t) => t.id === id)) {
    return { src: `/avatars/tips/${id}.webp`, srcSet: `/avatars/tips/${id}.webp 128w, /avatars/tips/${id}@2x.webp 256w` };
  }
  return { src: `/avatars/jobs/${id}.webp` };
}

/** Lob himself in each state: the teal sphere's own eyes. */
export const LOB_STATE_IMAGES = ['working', 'waiting-on-you', 'idle', 'done'] as const;
type LobStateImage = (typeof LOB_STATE_IMAGES)[number];

function stateImage(name: LobStateImage): { src: string; srcSet: string } {
  return { src: `/avatars/states/${name}.webp`, srcSet: `/avatars/states/${name}.webp 128w, /avatars/states/${name}@2x.webp 256w` };
}

/**
 * One of Lob's pictures, at a fixed size. Decorative: the wrapper carries the
 * name. `--lob-u` scales the theme's shadow and glow with the face (1px at
 * 24px); `--lob-tint` is the glow's colour.
 */
export function LobImage({
  src,
  srcSet,
  size,
  face,
}: {
  src: string;
  srcSet?: string | undefined;
  size: number;
  face: LobFaceId;
}): JSX.Element {
  const style = { '--lob-u': `${(size / 24).toFixed(3)}px`, '--lob-tint': LOB_TINT[face] } as CSSProperties;
  return (
    <img
      className="lob-img"
      style={style}
      src={src}
      {...(srcSet ? { srcSet, sizes: `${size}px` } : {})}
      width={size}
      height={size}
      alt=""
      decoding="async"
      draggable={false}
    />
  );
}

/**
 * Lob on his own: a welcome screen, an empty state, or -- small -- the app's
 * own Lob where a state belongs to no one agent ("2 agents working", an
 * approval waiting). In a state, or with `happy`, `idle` or `stuck`, he wears
 * the teal sphere and its eyes say it; otherwise `face` picks his head (the
 * welcome shows him with two teammates). An empty `label` hides him from
 * assistive tech, for when text beside him already says what he is.
 */
export function LobMascot({
  size = 256,
  expression = 'default',
  face = 'sphere',
  state = null,
  label = 'Lob, the Lobstack mascot',
  className = '',
}: {
  size?: number;
  expression?: Expression;
  /** A tip, for Lob at rest. Ignored in a state: only the sphere has one. */
  face?: LobTipId;
  state?: LobState | null;
  label?: string;
  className?: string;
}): JSX.Element {
  const look: LobStateImage | null =
    state === 'working'
      ? 'working'
      : state === 'waiting'
        ? 'waiting-on-you'
        : state === 'stuck' || expression === 'stuck' || expression === 'idle'
          ? 'idle'
          : expression === 'happy'
            ? 'done'
            : null;
  const image = look ? stateImage(look) : faceImage(face);
  return (
    <span
      className={`mascot${size <= 28 ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      data-face={look ? 'sphere' : face}
      data-look={look ?? undefined}
      data-lob={state ?? undefined}
      {...(label ? { role: 'img', 'aria-label': label, title: state ? label : undefined } : { 'aria-hidden': true })}
    >
      <LobImage src={image.src} srcSet={image.srcSet} size={size} face={look ? 'sphere' : face} />
    </span>
  );
}
