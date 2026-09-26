/*
 * The promo film's stage: one HTML document, rendered a frame at a time.
 *
 * WHY A DETERMINISTIC CLOCK AND NOT CSS ANIMATION
 *
 * Playwright's `recordVideo` screencasts whatever the compositor happened to
 * paint, at whatever rate it managed. That is fine for the product film, which
 * is a recording of software being used and where a dropped frame costs
 * nothing. It is not fine for motion graphics, where the whole impression is
 * carried by easing curves: a 60fps timeline delivered at a wobbly 40 reads as
 * cheap, and you cannot tell from the file that it happened.
 *
 * So there is no CSS animation and no rAF. `render(t)` positions every element
 * for a time in seconds, the recorder steps t by exactly 1/60, and screenshots.
 * The output is frame-exact by construction and identical on every machine.
 *
 * THE FONT IS INLINED, and that is not an optimisation.
 *
 * A font is the only subresource that needs CORS. Loaded from a null origin the
 * faces register, never load, `document.fonts.ready` resolves anyway, and
 * `font-display: swap` paints the fallback without a word of complaint -- so
 * the film renders in DejaVu Sans and nothing tells you. Inlined as a data URI
 * there is no fetch to fail, and `assertFontReady()` checks it anyway.
 */
export const W = 1920;
export const H = 1080;
export const FPS = 60;
export const DURATION = 44;

/* Brand. Near-monochrome on purpose -- the Console demoted its red to a
   micro-accent and the site's `--accent` is #0F0F10. The one colour that
   survived is the amber the app paints on "a person is needed", which is
   exactly what this film is about, so it is the accent word. */
export const INK = '#0b0b0c';
export const AMBER = '#7a570f';

/* Cubic beziers, sampled by bisection. `soft` is the house curve: heavy start,
   long settle -- the one the site uses for its rise-ins. */
export const ease = {
  soft: bezier(0.32, 0.72, 0, 1),
  out: bezier(0.16, 1, 0.3, 1),
  inOut: bezier(0.65, 0, 0.35, 1),
};

function bezier(x1, y1, x2, y2) {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const fx = (t) => ((ax * t + bx) * t + cx) * t;
  const fy = (t) => ((ay * t + by) * t + cy) * t;
  return (x) => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 24; i++) {
      const e = fx(t) - x;
      if (Math.abs(e) < 1e-5) break;
      if (e > 0) hi = t; else lo = t;
      t = (lo + hi) / 2;
    }
    return fy(t);
  };
}

/** 0 before `from`, 1 after `from + dur`, eased in between. */
export const ramp = (t, from, dur, fn = ease.soft) =>
  fn(Math.max(0, Math.min(1, (t - from) / dur)));

/**
 * The beats.
 *
 * Every line here is a claim about shipped software, and three of them were
 * rewritten after checking what the screen behind them actually says:
 *
 *  - "Nothing runs unattended" is the invariant `verify` enforces ("a command
 *    is never run in an unattended run"), not a softer "every action waits" --
 *    which the Always allow button on the card would contradict on camera.
 *  - Spend says "estimated, not a bill" in its own subhead, so the line is
 *    about the cap that is real, not a per-call price that is disclaimed.
 *  - Skills are authored and bound, not learned, so nothing here says learned.
 */
export const BEATS = [
  { at: 0.0,  until: 3.0,  kind: 'mark' },
  { at: 3.0,  until: 6.8,  kind: 'line', lead: 'AI agents can already do the work.' },
  { at: 6.8,  until: 10.6, kind: 'line', lead: 'Would you let one', accent: 'near your repo?' },

  /*
   * `width` is the card's width IN THE 1920 FRAME, and `crop` is in the source's
   * CSS pixels -- half the bitmap, because every shot is a 2x capture.
   *
   * The first version of this said `scale: 0.6` and the cards came out ~870px
   * wide in a 1920 frame with the UI text too small to read, which is the one
   * thing a product film cannot afford. It also passed a crop in BITMAP pixels,
   * so the diff card got a box twice as wide as its own image and rendered
   * against half a frame of white.
   *
   * Keep every `width` at or below the source's bitmap width, or the shot is
   * being upscaled and will look it.
   */
  /* The Approvals page keeps its list on a measure, so the right third of a
     1440-wide capture is empty page. Cropped to where the ink actually stops
     (measured, not guessed) so the card fills the frame instead of floating in
     a band of white. */
  { at: 10.6, until: 15.4, kind: 'card', lead: 'Nothing runs', accent: 'unattended.',
    shot: 'approvals', crop: [0, 0, 1050, 700], width: 1280 },
  { at: 15.4, until: 20.2, kind: 'card', lead: 'You see the', accent: 'exact command.',
    shot: 'apr-1', width: 1400 },
  { at: 20.2, until: 25.0, kind: 'card', lead: 'You see the', accent: 'exact diff.',
    shot: 'apr-0', crop: [0, 0, 736, 500], width: 1240 },
  { at: 25.0, until: 29.4, kind: 'card', lead: 'Bots with names.', accent: 'Threads you can read.',
    shot: 'workspace', crop: [0, 0, 1440, 760], width: 1340 },
  { at: 29.4, until: 33.6, kind: 'card', lead: 'Teach one once.', accent: 'Give it to any bot.',
    shot: 'skills', crop: [0, 0, 1440, 760], width: 1340 },
  { at: 33.6, until: 38.0, kind: 'card', lead: 'Every run costed.', accent: 'Every bot capped.',
    shot: 'spend', crop: [0, 0, 1440, 760], width: 1340 },

  { at: 38.0, until: 44.0, kind: 'end' },
];
