/** The page the other computer opens (moveIn.ts). One file with nothing from anywhere else, so it works with no internet. */
export const MOVE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Move Your Things to LobstackOS</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--t:#1b1c1f;--t2:#5d6068;--line:#dfe1e6;--btn:#2f5bc0;--ink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#121317;--t:#f2f3f6;--t2:#a0a3ab;--line:#2c2e35;--btn:#b9c8ff;--ink:#121317}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--t);font:16px/24px system-ui,sans-serif}
main{width:min(480px,100% - 48px);padding:48px 0;display:flex;flex-direction:column;gap:20px}
h1{font-size:32px;line-height:38px;font-weight:500;letter-spacing:-.02em;margin:0}p{margin:0;color:var(--t2)}
.code{font-size:56px;line-height:64px;font-weight:500;letter-spacing:.04em;font-variant-numeric:tabular-nums}
button{font:inherit;height:44px;padding:0 20px;border:0;border-radius:10px;background:var(--btn);color:var(--ink);cursor:pointer}button.q{background:none;color:var(--t);box-shadow:inset 0 0 0 1px var(--line)}button:disabled{opacity:.45;cursor:default}
.r{display:flex;gap:8px;flex-wrap:wrap}ul{list-style:none;margin:0;padding:0}li{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid var(--line)}li small{color:var(--t2);font-size:14px;white-space:nowrap}
.b{height:6px;border-radius:3px;background:var(--line);overflow:hidden}.b i{display:block;height:100%;width:0;background:var(--btn)}
</style></head><body><main id="m" aria-live="polite"></main>
<script>
(function () {
  var m = document.getElementById('m'), name = '%COMPUTER%', secret = null, code = '', picked = [], sent = 0, bytes = 0, missed = 0;
  function el(tag, text, cls) { var e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; }
  function show() { m.replaceChildren.apply(m, Array.prototype.slice.call(arguments)); }
  function row() { var d = el('div', '', 'r'); Array.prototype.forEach.call(arguments, function (b) { d.append(b); }); return d; }
  function button(text, run, quiet) { var b = el('button', text, quiet ? 'q' : ''); b.type = 'button'; b.onclick = run; return b; }
  function size(n) { return n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(0) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'; }
  function ask(method, path, body) { return fetch(path, { method: method, headers: { 'x-move': secret || '' }, body: body }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.said || 'That didn\\u2019t work.'); return j; }); }); }
  function stopped(e) { show(el('h1', 'This page stopped'), el('p', e && e.message && e.message.indexOf('fetch') < 0 && e.message.indexOf('Network') < 0 ? e.message : 'The new computer isn\\u2019t answering. Look there, then open its address again.')); }
  function wait() { ask('GET', '/state').then(function (s) { if (s.step === 'code') setTimeout(wait, 1000); else if (s.step === 'idle' || s.step === 'done') stopped(); else choose(); }, stopped); }
  function agree() { sessionStorage.setItem('move', JSON.stringify([secret, code])); show(el('h1', 'Check the code'), el('p', name + ' should show this one too. If it does, press The Codes Match there.'), el('div', code, 'code')); wait(); }
  function choose() {
    var list = el('ul'), total = 0, n = 0;
    picked.forEach(function (p, i) { var b = p.files.reduce(function (a, f) { return a + f.size; }, 0); total += b; n += p.files.length; var li = el('li'), x = button('Remove', function () { picked.splice(i, 1); choose(); }, true); x.style.height = '32px'; li.append(el('span', p.name), el('small', p.files.length + (p.files.length === 1 ? ' file, ' : ' files, ') + size(b)), x); list.append(li); });
    var input = el('input'); input.type = 'file'; input.multiple = true; input.webkitdirectory = true; input.hidden = true;
    input.onchange = function () { var f = Array.prototype.slice.call(input.files); if (f.length) picked.push({ name: (f[0].webkitRelativePath || f[0].name).split('/')[0], files: f }); choose(); };
    var go = button('Send ' + (n ? n + (n === 1 ? ' File' : ' Files') : ''), send); go.disabled = !n;
    show(el('h1', 'What should move?'), el('p', 'Choose folders, like Documents, Desktop and Pictures. They are copied to ' + name + ', and nothing here changes. Your browser asks before it reads each one.'), list, input, row(button('Choose a Folder', function () { input.click(); }, true), go));
  }
  function send() {
    var all = []; picked.forEach(function (p) { p.files.forEach(function (f) { all.push(f); }); }); var total = all.reduce(function (a, f) { return a + f.size; }, 0);
    ask('POST', '/count?files=' + all.length + '&bytes=' + total).then(function () {
      var bar = el('div', '', 'b'), fill = el('i'), line = el('p'); bar.append(fill); show(el('h1', 'Moving your things'), el('p', 'Leave both computers on, and keep this page open.'), bar, line);
      window.onbeforeunload = function () { return true; };
      var i = 0, going = 0, over = false;
      function step() { fill.style.width = (total ? bytes / total * 100 : 100) + '%'; line.textContent = sent + ' of ' + all.length + ' files, ' + size(bytes) + ' of ' + size(total); }
      function next() {
        if (i >= all.length) { if (!going && !over) { over = true; end(); } return; }
        var f = all[i++]; going++;
        ask('PUT', '/file?path=' + encodeURIComponent(f.webkitRelativePath || f.name) + '&size=' + f.size + '&when=' + f.lastModified, f).then(function (r) { if (r.kept) sent++; }, function () { missed++; return ask('GET', '/state').catch(function (e) { over = true; window.onbeforeunload = null; stopped(e); }); }).then(function () { going--; bytes += f.size; if (over) return; step(); next(); });
      }
      step(); next(); next(); next();
      function end() { ask('POST', '/done?missed=0').then(function () { window.onbeforeunload = null; sessionStorage.removeItem('move'); show(el('h1', 'Your things are on ' + name), el('p', sent + (sent === 1 ? ' file' : ' files') + ' copied' + (missed ? '. ' + missed + ' didn\\u2019t copy, most likely because another program had them open' : '') + '. Everything here is as it was.')); }, stopped); }
    }, function (e) { var p = el('p', e.message); p.setAttribute('role', 'alert'); choose(); m.append(p); });
  }
  try { var was = JSON.parse(sessionStorage.getItem('move')); if (was) { secret = was[0]; code = was[1]; ask('GET', '/state').then(function (s) { if (s.step === 'code') agree(); else choose(); }, begin); return; } } catch (e) {}
  begin();
  function begin() { secret = null; sessionStorage.removeItem('move'); show(el('h1', 'Move your things to ' + name), el('p', 'Files you choose here are copied to your new computer over your own network. Nothing here is changed or removed.'), row(button('Start', function () { ask('POST', '/hello').then(function (h) { secret = h.secret; code = h.code; agree(); }, stopped); }))); }
})();
</script></body></html>
`;
