/* Builds the single self-contained HTML document the recorder screenshots. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { W, H, INK, AMBER, BEATS } from './stage.mjs';

const HERE = import.meta.dirname;

export function buildPage(shotsDir, shotNames) {
  const font = readFileSync(join(HERE, 'geist.b64'), 'utf8').trim();
  const shots = Object.fromEntries(
    shotNames.map((n) => [n, readFileSync(join(shotsDir, `${n}.png`)).toString('base64')]),
  );
  const mark = readFileSync(
    join(HERE, '../../packages/ui/public/brand/lobbot-mark-128.png'),
  ).toString('base64');

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>promo</title>
<style>
@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font}) format("woff2-variations");
  font-weight:100 900;font-style:normal;font-display:block}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#fafafc}
#stage{position:relative;width:${W}px;height:${H}px;font-family:Geist,sans-serif;
  -webkit-font-smoothing:antialiased;overflow:hidden}
/* The wash. Two soft radials over near-white, sampled off the reference:
   lavender top-left, warm cream bottom-right, neutral through the middle. */
#wash{position:absolute;inset:-10%;background:
  radial-gradient(60% 55% at 12% 6%, rgba(183,160,246,.30), transparent 70%),
  radial-gradient(55% 50% at 92% 96%, rgba(246,205,140,.32), transparent 70%),
  radial-gradient(70% 60% at 85% 10%, rgba(255,255,255,.75), transparent 60%),
  #fafafc}
/* A little grain, so the gradient does not band on a 1080p h264 encode. */
#grain{position:absolute;inset:0;opacity:.030;pointer-events:none;
  background-image:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3'/></filter><rect width='160' height='160' filter='url(%23n)'/></svg>")}
.layer{position:absolute;inset:0;display:grid;place-items:center;will-change:transform,opacity}
/* A card beat is top-weighted: headline high, screenshot taking the rest.
   Centring the pair left a band of dead gradient under every card and made the
   shots look smaller than they were. */
.layer.card{align-items:start;padding-top:104px}
.copy{text-align:center;color:${INK};font-weight:680;letter-spacing:-.033em;
  line-height:1.06;font-size:96px;max-width:1500px}
.copy .a{color:${AMBER}}
.card-copy{font-size:70px;margin-bottom:46px}
.shot{border-radius:22px;overflow:hidden;
  box-shadow:0 2px 6px rgba(16,16,24,.05),0 26px 70px -18px rgba(16,16,24,.28),
    0 60px 140px -50px rgba(16,16,24,.22);
  background:#fff;outline:1px solid rgba(16,16,24,.07);outline-offset:-1px}
.shot img{display:block}
.stack{display:flex;flex-direction:column;align-items:center}
#markwrap{display:flex;flex-direction:column;align-items:center;gap:34px}
#markwrap img{width:132px;height:132px;image-rendering:-webkit-optimize-contrast}
.word{font-size:128px;font-weight:760;letter-spacing:-.045em;color:${INK}}
.meta{font-size:31px;font-weight:500;color:#57575e;letter-spacing:-.012em}
.url{font-size:29px;font-weight:600;color:${INK};letter-spacing:-.005em}
.pill{display:inline-flex;align-items:center;gap:14px;padding:15px 30px;border-radius:999px;
  background:rgba(16,16,24,.055);font-size:27px;font-weight:600;color:#3a3a42;letter-spacing:-.01em}
</style></head><body>
<div id="stage">
  <div id="wash"></div>
  <div id="layers"></div>
  <div id="grain"></div>
</div>
<script>
const BEATS = ${JSON.stringify(BEATS)};
const SHOTS = ${JSON.stringify(shots)};
const MARK = "${mark}";
const W = ${W}, H = ${H};
${readFileSync(join(HERE, 'runtime.js'), 'utf8')}
</script></body></html>`;
}
