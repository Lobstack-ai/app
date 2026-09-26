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
  el.className = 'layer' + (b.kind === 'card' ? ' card' : '');
  el.style.opacity = '0';
  const inner = document.createElement('div');
  inner.className = 'stack';
  el.appendChild(inner);

  if (b.kind === 'mark') {
    inner.innerHTML =
      '<div id="markwrap"><img src="data:image/png;base64,' + MARK + '" alt=""><div class="word">Lob Bot</div></div>';
  } else if (b.kind === 'end') {
    inner.innerHTML =
      '<div id="markwrap"><img src="data:image/png;base64,' + MARK + '" alt="">' +
      '<div class="word">Lob Bot</div>' +
      '<div class="pill">Public beta · Windows · macOS · Linux</div>' +
      '<div class="url" style="margin-top:8px">lobstack.ai/lob-bot</div></div>';
  } else {
    const copy = document.createElement('div');
    copy.className = 'copy' + (b.kind === 'card' ? ' card-copy' : '');
    copy.innerHTML = b.accent
      ? escapeHtml(b.lead) + ' <span class="a">' + escapeHtml(b.accent) + '</span>'
      : escapeHtml(b.lead);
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
      img.dataset.width = String(b.width);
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
function layoutShots() {
  for (const img of layers.querySelectorAll('.shot img')) {
    const target = Number(img.dataset.width);
    const cssW = img.naturalWidth / 2;
    const cssH = img.naturalHeight / 2;
    const crop = img.dataset.crop ? img.dataset.crop.split(',').map(Number) : null;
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
function render(t) {
  for (let i = 0; i < BEATS.length; i++) {
    const b = BEATS[i], el = nodes[i];
    const inA = ramp(t, b.at, 0.62);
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
  /* The wash drifts, very slowly, so a 44-second film is never a still image
     behind the type. One full pass over the whole timeline. */
  const d = t / 44;
  document.getElementById('wash').style.transform =
    'translate3d(' + (-26 * d).toFixed(2) + 'px,' + (-16 * d).toFixed(2) + 'px,0) scale(1.05)';
}
window.render = render;
