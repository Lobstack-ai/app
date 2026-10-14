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
export const DURATION = 60;

/*
 * Brand.
 *
 * MONOCHROME, and the accent is the ABSENCE of grey.
 *
 * The first cut put the accent word in the amber the app paints on "a person
 * is needed". On a 1920 frame of near-white it read as bronze, and bronze on
 * cream is a 2014 SaaS deck. The site's own `--accent` is #0F0F10 and it
 * demoted its red to a micro-accent years ago, so the honest move is to stop
 * looking for a colour: the lead-in runs grey, the phrase that matters runs
 * full black, and the emphasis comes from contrast rather than hue.
 */
export const INK = '#0b0b0c';
export const LEAD = '#8c8c96';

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
  /*
   * Running order and reasoning: scripts/promo/PLAN.md. Five seconds a beat,
   * not four — at four the eye has to choose between the line and the
   * screenshot, and it picks neither.
   *
   * `full: true` means the whole window, at its own proportions, never cropped.
   * The first cut cut every screen to 760 of 900 rows to make room for a
   * headline, so each one lost its bottom edge: the composer, the footer, the
   * last row of the ledger. A screenshot with its bottom sliced off reads as a
   * mistake rather than as a crop. The headline gets less room instead.
   */
  /* `cold: true` -- present at full opacity on frame one rather than rising
     into place over 0.62s. Every other beat rises, because it is arriving
     after something; the opener is arriving after nothing. It is also the
     frame every upload (X, LinkedIn, a bare <video> with no poster) grabs as
     the thumbnail, so if it fades in, the thumbnail is a blank white page.
     That is exactly what shipped in the first cut. */
  { at: 0.0,  until: 5.0,  kind: 'mark', cold: true },
  { at: 5.0,  until: 9.2,  kind: 'line', lead: 'A desktop workspace for AI teammates.' },

  { at: 9.2,  until: 14.2, kind: 'card', lead: 'Agents with names.', ink: 'Channels you can read.',
    shot: 'workspace', full: true },

  { at: 14.2, until: 19.4, kind: 'type',
    lead: 'Give one a job.',
    prompt: '@Repo Watcher the auth suite is flaky — find out why and fix it' },

  { at: 19.4, until: 24.4, kind: 'card', lead: 'It works in a checkout of', ink: 'its own.',
    shot: 'thread', full: true },
  { at: 24.4, until: 29.4, kind: 'card', lead: 'Nothing runs', ink: 'unattended.',
    shot: 'approvals', full: true },
  { at: 29.4, until: 34.4, kind: 'card', lead: 'You see the', ink: 'exact command.',
    shot: 'apr-1', width: 1440 },
  { at: 34.4, until: 39.4, kind: 'card', lead: 'And the', ink: 'exact change.',
    shot: 'apr-0', width: 1320 },
  { at: 39.4, until: 44.0, kind: 'card', lead: 'Teach it once.', ink: 'Give it to any agent.',
    shot: 'skills', full: true },
  { at: 44.0, until: 48.6, kind: 'card', lead: 'Connect the tools', ink: 'it already uses.',
    shot: 'connectors', full: true },
  { at: 48.6, until: 53.2, kind: 'card', lead: 'Every run costed.', ink: 'Every agent capped.',
    shot: 'spend', full: true },

  { at: 53.2, until: 60.0, kind: 'end' },
];
