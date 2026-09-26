/* Runs inside the page. `render(t)` is the only entry point the recorder uses. */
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
const soft = bezier(0.32, 0.72, 0, 1);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ramp = (t, from, dur) => soft(clamp01((t - from) / dur));

const layers = document.getElementById('layers');

/* One DOM node per beat, built once. Nothing is created or destroyed during
   the render, because a node appearing mid-timeline is a layout and a layout
   is a frame that takes 200ms instead of 8. */
const nodes = BEATS.map((b) => {
  const el = document.createElement('div');
  /* Only a  beat is top-weighted: it has a tall window to make room for.
     A  beat is a headline and a one-line box, and top-aligning it leaves
     seven hundred pixels of empty gradient under a floating strip. */
  el.className = 'layer' + (b.kind === 'card' ? ' card' : '');
  el.style.opacity = '0';
  const inner = document.createElement('div');
  inner.className = 'stack';
  el.appendChild(inner);

  if (b.kind === 'mark') {
    /* The website's mark, rebuilt from the same three files and the same
       measured fractions. Not a video of it and not a GIF -- the motion is
       computed below, so it lands on the film's own frame clock. */
    inner.innerHTML =
      '<div id="markwrap">' +
      '<div id="head">' +
      '<img class="face" src="data:image/png;base64,' + HEAD + '" alt="">' +
      '<span class="eye eye--l"><img src="data:image/png;base64,' + EYE + '" alt=""></span>' +
      '<span class="eye eye--r"><img src="data:image/png;base64,' + EYE + '" alt=""></span>' +
      '</div>' +
      '<div class="word" id="markword">Lob Bot</div></div>';
  } else if (b.kind === 'type') {
    const copy = document.createElement('div');
    copy.className = 'copy card-copy';
    copy.innerHTML = '<span class="a">' + escapeHtml(b.lead) + '</span>';
    inner.appendChild(copy);
    const term = document.createElement('div');
    term.className = 'term';
    term.innerHTML =
      '<div class="term__who">#eng · new thread</div>' +
      '<div class="term__line"><span class="typed"></span><span class="caret"></span></div>';
    inner.appendChild(term);
  } else if (b.kind === 'end') {
    inner.innerHTML =
      '<div id="markwrap"><img class="chip" src="data:image/png;base64,' + MARK + '" alt="">' +
      '<div class="word">Lob Bot</div>' +
      '<div class="pill">Public beta · Windows · macOS · Linux</div>' +
      '<div class="url" style="margin-top:8px">lobstack.ai/lob-bot</div></div>';
  } else {
    const copy = document.createElement('div');
    copy.className = 'copy' + (b.kind === 'card' ? ' card-copy' : '');
    /* Lead-in grey, the phrase that carries the claim in black. */
    copy.innerHTML = b.ink
      ? escapeHtml(b.lead) + ' <span class="a">' + escapeHtml(b.ink) + '</span>'
      : '<span class="a">' + escapeHtml(b.lead) + '</span>';
    inner.appendChild(copy);
    if (b.kind === 'card') {
      const box = document.createElement('div');
      box.className = 'shot';
      const img = document.createElement('img');
      img.src = 'data:image/png;base64,' + SHOTS[b.shot];
      /* Target width in FRAME pixels. The source is a 2x capture, so its CSS
         size is half the bitmap; the scale factor is derived from the width you
         asked for, which is the number you can actually reason about while
         looking at a 1920-wide frame. */
      /*
       * `full` sizes the window to the frame instead of to a number: as wide as
       * the frame allows, but never so tall that its bottom leaves the picture.
       * That second clause is the whole point — the previous cut chose a width
       * and let the height fall where it fell, which is how every screen lost
       * its bottom edge.
       */
      if (b.full) img.dataset.full = '1';
      else img.dataset.width = String(b.width);
      if (b.crop) img.dataset.crop = b.crop.join(',');
      box.appendChild(img);
      inner.appendChild(box);
    }
  }
  layers.appendChild(el);
  return el;
});

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* Size the shots once the bitmaps are decoded. */
/* What a full-bleed window may occupy, in frame pixels. The headline block
   sits above it; the rest is margin, and a shot that touches the bottom edge
   looks like it fell out of the frame. */
const FULL_MAX_W = 1500;
const FULL_MAX_H = 862;

function layoutShots() {
  for (const img of layers.querySelectorAll('.shot img')) {
    const cssW = img.naturalWidth / 2;
    const cssH = img.naturalHeight / 2;
    const crop = img.dataset.crop ? img.dataset.crop.split(',').map(Number) : null;
    const target = img.dataset.full
      ? Math.min(FULL_MAX_W, (FULL_MAX_H / cssH) * cssW)
      : Number(img.dataset.width);
    /* Scale is set by the visible width -- the crop's if there is one. */
    const scale = target / (crop ? crop[2] : cssW);
    if (img.naturalWidth < target) {
      throw new Error(
        'shot ' + img.dataset.width + 'px wide from a ' + img.naturalWidth +
          'px bitmap — that is an upscale, and it will look like one',
      );
    }
    img.style.width = cssW * scale + 'px';
    img.style.height = cssH * scale + 'px';
    const box = img.parentElement;
    if (crop) {
      box.style.width = crop[2] * scale + 'px';
      box.style.height = crop[3] * scale + 'px';
      img.style.marginLeft = -crop[0] * scale + 'px';
      img.style.marginTop = -crop[1] * scale + 'px';
    }
  }
}

window.assetsReady = Promise.all(
  [...layers.querySelectorAll('img')].map((i) => (i.decode ? i.decode().catch(() => {}) : null)),
)
  .then(() => document.fonts.ready)
  .then(() => {
    layoutShots();
    /* The lesson this repo learned the hard way: `fonts.ready` resolves even
       when a face never loaded, so check the face itself. */
    if (!document.fonts.check('700 96px Geist')) {
      throw new Error('Geist did not load — the film would render in a fallback and nothing would say so');
    }
    return true;
  });

/*
 * The motion.
 *
 * One language, used everywhere: rise 44px and fade in over 0.62s on the house
 * curve; hold; fall 30px and fade out over 0.42s. The card, when there is one,
 * lags its headline by 0.14s and travels slightly further, which is what makes
 * the type feel like it is leading and the screenshot like it is following.
 */
/* ------------------------------------------------------------------ */
/* The mark's motion, and the typewriter                               */
/* ------------------------------------------------------------------ */

/*
 * The website runs these as CSS keyframe lists on infinite loops. Here they are
 * evaluated at an explicit t, which is the same motion sampled by this film's
 * own clock rather than by whenever the compositor happened to start the
 * animation. Percentages and durations below are copied from Banner.tsx --
 * change one there and change it here, or the page and the film drift.
 */
const linear = (a, b, u) => a + (b - a) * u;

/** Piecewise keyframes: [[stopPercent, value], ...], eased between stops. */
function track(stops, pct, easeFn) {
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, v0] = stops[i], [p1, v1] = stops[i + 1];
    if (pct >= p0 && pct <= p1) {
      const u = p1 === p0 ? 1 : (pct - p0) / (p1 - p0);
      return linear(v0, v1, easeFn ? easeFn(u) : u);
    }
  }
  return stops[stops.length - 1][1];
}

/* 13s, eased on the house curve, with long holds and short moves -- a mark
   whose eyes drift continuously reads as a loading spinner; one that darts and
   settles reads as something paying attention. Travel is expressed against the
   eye's own width, exactly as the stylesheet does. */
const TRAVEL = (GEOM.travel / GEOM.eye.width) * 100;
const LOOK_X = [[0, 0], [14, 0], [19, -TRAVEL], [30, -TRAVEL], [35, 0], [44, 0],
                [49, TRAVEL], [60, TRAVEL], [65, TRAVEL * 0.42], [73, TRAVEL * 0.42],
                [78, 0], [100, 0]];
const LOOK_Y = [[0, 0], [14, 0], [19, 4], [30, 4], [35, 0], [44, 0],
                [49, 2], [60, 2], [65, -9], [73, -9], [78, 0], [100, 0]];

function renderMark(t) {
  const head = document.getElementById('head');
  if (!head) return;
  /* Float: 9s, sine, ±14px. No centring translate to carry any more -- the
     head is in normal flow now that there is no disc to absolutely position it
     inside, so this is the whole transform. */
  const lift = -14 * (0.5 - 0.5 * Math.cos((t / 9) * Math.PI * 2));
  head.style.transform = 'translate3d(0,' + lift.toFixed(2) + 'px,0)';

  /*
   * PHASE-SHIFTED, and this is the one number that is the film's and not the
   * website's.
   *
   * The look cycle is 13 seconds and the opener is 4.4. Started at zero it
   * spends the entire shot in the long hold between 0% and 14% -- the mark
   * looks straight ahead for the whole beat and reads as a still PNG, which is
   * precisely what it is not. Starting at 45% puts a dart just after the mark
   * lands and a blink just before it leaves, so the four seconds that are in
   * the film are four seconds where it is visibly alive.
   */
  const LOOK_PHASE = 0.47;
  const pct = (((t / 13) + LOOK_PHASE) % 1) * 100;
  const ex = track(LOOK_X, pct, soft), ey = track(LOOK_Y, pct, soft);
  /* Two held frames, not an eased droop. */
  const shut = (pct >= 32 && pct < 33) || (pct >= 76 && pct < 77);
  for (const eye of document.querySelectorAll('.eye')) {
    eye.style.transform = 'translate(' + ex.toFixed(2) + '%,' + ey.toFixed(2) + '%)';
    const img = eye.firstElementChild;
    if (img) img.style.transform = 'scaleY(' + (shut ? 0.08 : 1) + ')';
  }
}

/*
 * The typewriter.
 *
 * Characters revealed on a per-character cadence with a little jitter, because
 * a perfectly even reveal reads as a progress bar rather than as somebody
 * typing. The jitter is derived from the character index, so it is the same on
 * every render -- a random() here would make the film different every time it
 * was cut, which is the one property this whole renderer exists to avoid.
 */
function typeOut(el, caret, text, elapsed, startAfter, cps) {
  const since = elapsed - startAfter;
  if (since <= 0) { el.textContent = ''; caret.style.opacity = '1'; return 0; }
  let shown = Math.floor(since * cps);
  if (shown > text.length) shown = text.length;
  /* A beat at the mention, the way a person pauses after picking a name. */
  const at = text.indexOf(' ', text.indexOf('@'));
  if (at > 0 && shown > at && since < at / cps + 0.42) shown = at;
  el.textContent = text.slice(0, shown);
  const done = shown >= text.length;
  /* Solid while typing; blinks on a 1.06s square wave once it stops. */
  caret.style.opacity = done ? (((elapsed * 2) | 0) % 2 ? '0' : '1') : '1';
  return shown;
}

function render(t) {
  for (let i = 0; i < BEATS.length; i++) {
    const b = BEATS[i], el = nodes[i];
    /* A cold beat is at full presence from its own first frame -- see the
       `cold` note in stage.mjs. Nothing else in the film gets this. */
    const inA = b.cold ? 1 : ramp(t, b.at, 0.62);
    const outA = ramp(t, b.until - 0.42, 0.42);
    const vis = inA * (1 - outA);
    if (vis <= 0.001) { el.style.opacity = '0'; el.style.visibility = 'hidden'; continue; }
    el.style.visibility = 'visible';
    el.style.opacity = String(vis);
    const y = (1 - inA) * 44 + outA * -30;
    const s = 0.988 + inA * 0.012 - outA * 0.008;
    el.style.transform = 'translate3d(0,' + y.toFixed(2) + 'px,0) scale(' + s.toFixed(4) + ')';
    const shot = el.querySelector('.shot');
    if (shot) {
      const sIn = ramp(t, b.at + 0.14, 0.66);
      const sOut = ramp(t, b.until - 0.42, 0.42);
      const sy = (1 - sIn) * 66 + sOut * -22;
      const ss = 0.972 + sIn * 0.028;
      shot.style.opacity = String(sIn * (1 - sOut));
      shot.style.transform = 'translate3d(0,' + sy.toFixed(2) + 'px,0) scale(' + ss.toFixed(4) + ')';
    }
  }
  renderMark(t);

  for (let i = 0; i < BEATS.length; i++) {
    const b = BEATS[i];
    if (b.kind !== 'type') continue;
    const el = nodes[i].querySelector('.typed');
    const caret = nodes[i].querySelector('.caret');
    if (el && caret) typeOut(el, caret, b.prompt, t - b.at, 0.95, 21);
  }

  /* The wash drifts, very slowly, so a 44-second film is never a still image
     behind the type. One full pass over the whole timeline. */
  const d = t / 44;
  document.getElementById('wash').style.transform =
    'translate3d(' + (-26 * d).toFixed(2) + 'px,' + (-16 * d).toFixed(2) + 'px,0) scale(1.05)';
}
window.render = render;
