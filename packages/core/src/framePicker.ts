/**
 * Point and ask (canvas C4): the small script that lets a person point at one
 * element of a bot's page, design or app, so "Ask for a Change" can be about
 * that element instead of the whole file.
 *
 * WHY A SCRIPT IN THE FRAME. The page is shown in a sandbox without
 * `allow-same-origin` -- an opaque origin the app cannot reach into, which is
 * the only thing that makes rendering a bot's HTML safe. So the app cannot
 * ask the page what is under the pointer; the page has to say. This script is
 * the one thing the app puts into the page, and it says only that: which
 * element, by postMessage, to the parent.
 *
 * WHY A NONCE. With "Run scripts" off the page's own scripts must still not
 * run. The frame's policy is then `script-src 'nonce-…'` and nothing else, so
 * this script (carrying the nonce) runs and every script the page brought
 * does not -- nor do its `onclick=` attributes or `javascript:` links. With
 * "Run scripts" on the policy is `'unsafe-inline'` as it always was, and this
 * runs beside the page's scripts. Never both: a policy holding a nonce
 * ignores `'unsafe-inline'`, which would silently stop the page's scripts.
 *
 * WHERE IT IS ADDED. The app's fixtures build and a plain browser put it in
 * the frame's `srcdoc`. The desktop shell cannot: a srcdoc frame inherits the
 * window's own CSP, which forbids inline script, so the daemon's sandboxed
 * page route adds it instead (`/attachments/<sha>/page?point=1`). Both call
 * `withPicker` below, so the two can never inject different code.
 *
 * WHAT IT SAYS. Messages carry `source: 'lob-picker'`. Out: `pick` (selector
 * path, tag label, text, outer HTML, box), `escape`, `wheel` (Ctrl/Cmd+wheel
 * and pinch, so zooming works over the frame), `key` (the zoom shortcuts).
 * In: `mode` (on/off and the frame's scale, so the outline stays 1.5px on
 * screen however far the page is zoomed out) and `clear`. The parent checks
 * that a message came from its own frame and validates every field: the
 * page's own scripts, when they run, can post the same shapes, and the worst
 * they can do is describe an element.
 *
 * Plain ES2017 in a string, not a function's `toString()`: a bundler is free
 * to rewrite a function body (helpers, renamed globals), and this text runs in
 * a document none of those helpers exist in.
 */

export const PICKER_SOURCE = 'lob-picker';

/** The longest outer HTML the frame sends. The app trims it again. */
export const PICKER_HTML_MAX = 4000;

export const PICKER_SCRIPT = `(function () {
  if (window.__lobPicker) return;
  window.__lobPicker = 1;
  var SRC = 'lob-picker', on = false, scale = 1, hovered = null, picked = null;
  var INK = '#0b0b0c', HALO = 'rgba(255,255,255,0.92)';
  function post(m) { m.source = SRC; try { parent.postMessage(m, '*'); } catch (e) {} }
  function layer() {
    var d = document.createElement('div');
    d.setAttribute('data-lob-picker', '');
    var s = d.style;
    s.position = 'fixed'; s.left = '0'; s.top = '0'; s.pointerEvents = 'none'; s.zIndex = '2147483647';
    s.boxSizing = 'border-box'; s.display = 'none'; s.margin = '0';
    return d;
  }
  var hover = layer(), sel = layer(), chip = layer();
  chip.style.font = '500 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace';
  chip.style.color = '#fff'; chip.style.background = INK; chip.style.padding = '4px 6px';
  chip.style.borderRadius = '4px'; chip.style.whiteSpace = 'nowrap'; chip.style.transformOrigin = '0 0';
  chip.style.boxShadow = '0 0 0 1px ' + HALO + ', 0 2px 8px rgba(0,0,0,0.25)';
  function mount() {
    var root = document.body || document.documentElement;
    if (!root || hover.parentNode) return;
    root.appendChild(hover); root.appendChild(sel); root.appendChild(chip);
  }
  function ours(el) { return el && el.hasAttribute && el.hasAttribute('data-lob-picker'); }
  function seg(el, nth) {
    var t = el.tagName.toLowerCase();
    if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id)) return t + '#' + el.id;
    var cls = (el.getAttribute('class') || '').trim().split(/\\s+/).filter(function (c) { return /^[A-Za-z_][\\w-]*$/.test(c); }).slice(0, 2);
    var s = t + (cls.length ? '.' + cls.join('.') : '');
    var p = el.parentElement;
    if (nth && p) {
      var n = 0, at = 0;
      for (var k = p.firstElementChild; k; k = k.nextElementSibling) { if (k.tagName === el.tagName) { n++; if (k === el) at = n; } }
      if (n > 1) s += ':nth-of-type(' + at + ')';
    }
    return s;
  }
  function path(el) {
    var parts = [];
    for (var e = el; e && e.nodeType === 1 && e !== document.documentElement && parts.length < 8; e = e.parentElement) {
      if (e === document.body) break;
      parts.unshift(seg(e, true));
      if (e.id) break;
    }
    return parts.join(' > ') || 'body';
  }
  function target(el) {
    if (!el || el.nodeType !== 1 || ours(el)) return null;
    if (el === document.documentElement || el === document.body) return null;
    return el;
  }
  function place(box, el, fill) {
    var r = el.getBoundingClientRect(), w = 1.5 / scale, h = 1 / scale, s = box.style;
    s.display = 'block'; s.width = r.width + 'px'; s.height = r.height + 'px';
    s.transform = 'translate(' + r.left + 'px,' + r.top + 'px)';
    s.border = w + 'px solid ' + INK; s.borderRadius = (2 / scale) + 'px';
    s.boxShadow = '0 0 0 ' + h + 'px ' + HALO + (fill ? ', inset 0 0 0 9999px rgba(11,11,12,0.06)' : '');
    return r;
  }
  function label(el, r) {
    chip.textContent = seg(el, false);
    var s = chip.style, k = 1 / scale, up = r.top - 22 * k;
    s.display = 'block';
    s.transform = 'translate(' + r.left + 'px,' + (up < 2 * k ? r.top + 2 * k : up) + 'px) scale(' + k + ')';
  }
  function draw() {
    if (!on) { hover.style.display = sel.style.display = chip.style.display = 'none'; return; }
    if (picked && picked.isConnected) place(sel, picked, true); else sel.style.display = 'none';
    var show = hovered && hovered.isConnected ? hovered : picked && picked.isConnected ? picked : null;
    if (hovered && hovered !== picked && hovered.isConnected) place(hover, hovered, false); else hover.style.display = 'none';
    if (show) label(show, show.getBoundingClientRect()); else chip.style.display = 'none';
  }
  document.addEventListener('mousemove', function (e) {
    if (!on) return;
    var t = target(e.target);
    if (t !== hovered) { hovered = t; mount(); draw(); }
  }, true);
  document.documentElement.addEventListener('mouseleave', function () { hovered = null; draw(); });
  ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'submit'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (!on) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      if (type !== 'click') return;
      var t = target(e.target);
      if (!t) return;
      picked = t; hovered = null; mount(); draw();
      var r = t.getBoundingClientRect();
      var text = (t.innerText || t.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 300);
      post({ type: 'pick', selector: path(t), tag: seg(t, false), text: text, html: String(t.outerHTML || '').slice(0, ${PICKER_HTML_MAX}),
        box: { x: r.left, y: r.top, w: r.width, h: r.height } });
    }, true);
  });
  window.addEventListener('scroll', draw, true);
  window.addEventListener('resize', draw);
  window.addEventListener('wheel', function (e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    post({ type: 'wheel', dx: e.deltaX, dy: e.deltaY, x: e.clientX, y: e.clientY });
  }, { passive: false });
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (on) { e.preventDefault(); post({ type: 'escape' }); } return; }
    if ((e.ctrlKey || e.metaKey) && /^[01=+-]$/.test(e.key)) { e.preventDefault(); post({ type: 'key', key: e.key }); }
  }, true);
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var m = e.data;
    if (!m || m.source !== SRC) return;
    if (m.type === 'mode') {
      on = !!m.on;
      if (typeof m.scale === 'number' && m.scale > 0 && isFinite(m.scale)) scale = m.scale;
      if (!on) hovered = null;
      document.documentElement.style.cursor = on ? 'crosshair' : '';
      mount(); draw();
    } else if (m.type === 'clear') { picked = null; draw(); }
  });
  post({ type: 'ready' });
})();`;

const NONCE = /^[A-Za-z0-9+/=_-]{8,64}$/;

/**
 * The page with the picker put first: after a doctype (a doctype that is not
 * first puts the page in quirks mode), before everything the page brought, so
 * its listeners are in place before any of the page's own.
 */
export function withPicker(html: string, nonce: string): string {
  if (!NONCE.test(nonce)) throw new Error('A picker nonce is 8 to 64 base64 characters.');
  const tag = `<script nonce="${nonce}">${PICKER_SCRIPT}</script>`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? `${doctype[0]}${tag}${html.slice(doctype[0].length)}` : `${tag}${html}`;
}

/**
 * A policy's `script-src` swapped for the nonce alone, for a page whose own
 * scripts stay off while the picker runs. Whatever else the policy says
 * (sandbox, no network, no forms) is kept word for word.
 */
export function nonceOnlyScripts(policy: string, nonce: string): string {
  if (!NONCE.test(nonce)) throw new Error('A picker nonce is 8 to 64 base64 characters.');
  const parts = policy.split(';').map((p) => p.trim()).filter(Boolean).filter((p) => !/^script-src\b/i.test(p));
  return [...parts, `script-src 'nonce-${nonce}'`].join('; ');
}
