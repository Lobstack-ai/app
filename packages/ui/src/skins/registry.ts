/*
 * The skins: how the app looks, as a set of token values plus, at most, one
 * small stylesheet for a skin's signature parts. docs/design/skins.md says how
 * to add one.
 *
 * A skin never changes what anything means. Gold is a person's yes in every
 * skin, red is an error in every skin, amber a warning; a skin may add one
 * status light of its own (Cyber Deck's green) and only for "working".
 * styles/calm.test.ts holds every skin to that, per skin.
 *
 * The preview colours below are what the picker's swatch paints. They are the
 * skin's own --bg, --surface-raised, --text and working lamp, copied from its
 * token block (skins.test.ts checks they match) so the swatch can be drawn
 * before, and without, applying the skin.
 */

export type SkinId = 'lobstack' | 'cyber-deck';

export interface Skin {
  id: SkinId;
  /** What the picker calls it. */
  name: string;
  /** One line, for the picker's hint. */
  description: string;
  /**
   * `both`: the skin has a light and a dark palette and follows the theme
   * choice. `dark`: dark only -- choosing it paints dark whatever the theme
   * choice says, and the theme control says so. The choice itself is kept,
   * so switching back to a two-theme skin restores it.
   */
  modes: 'both' | 'dark';
  /**
   * The swatch: ground, a raised panel, the ink, and the "working" lamp --
   * the colour the skin lights a working agent with. Never gold: gold is a
   * person's yes, and a swatch is not one.
   */
  preview: { ground: string; panel: string; ink: string; lamp: string };
  /**
   * Built and tested, but not offered: left out of the picker, and a device
   * that had chosen it paints the default instead. Its stored choice is
   * ignored, not deleted, so offering it again brings it back (2026-12-13:
   * Cyber Deck was not good enough to ship).
   */
  hidden?: true;
}

export const DEFAULT_SKIN: SkinId = 'lobstack';

export const SKINS: readonly Skin[] = [
  {
    id: 'lobstack',
    name: 'Lobstack',
    description: 'Quiet ink and paper, in light or dark',
    modes: 'both',
    preview: { ground: '#151517', panel: '#242428', ink: '#ededef', lamp: '#f2f2f3' },
  },
  {
    id: 'cyber-deck',
    name: 'Cyber Deck',
    description: 'A graphite console with status lights. Dark only',
    modes: 'dark',
    preview: { ground: '#0f1113', panel: '#212529', ink: '#e8eaed', lamp: '#5fe08a' },
    hidden: true,
  },
];

/** The skins the picker offers. With fewer than two there is no choice, and Settings shows no Skin row. */
export const OFFERED_SKINS: readonly Skin[] = SKINS.filter((s) => !s.hidden);

/** A skin a device may paint: known to this build and offered. */
export function isOfferedSkin(v: unknown): v is SkinId {
  return OFFERED_SKINS.some((s) => s.id === v);
}

export function isSkinId(v: unknown): v is SkinId {
  return typeof v === 'string' && SKINS.some((s) => s.id === v);
}

/** The skin with this id, or the default for anything unknown (an old build's id, a typo, nothing). */
export function skinById(id: unknown): Skin {
  return SKINS.find((s) => s.id === id) ?? SKINS[0]!;
}
