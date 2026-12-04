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

/** One of Lob's pictures, at a fixed size. Decorative: the wrapper carries the name. */
export function LobImage({ src, srcSet, size }: { src: string; srcSet?: string | undefined; size: number }): JSX.Element {
  return (
    <img
      className="lob-img"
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
      className={`mascot${className ? ` ${className}` : ''}`}
      style={{ width: size, height: size }}
      data-face={look ? 'sphere' : face}
      data-look={look ?? undefined}
      data-lob={state ?? undefined}
      {...(label ? { role: 'img', 'aria-label': label, title: state ? label : undefined } : { 'aria-hidden': true })}
    >
      <LobImage src={image.src} srcSet={image.srcSet} size={size} />
    </span>
  );
}
