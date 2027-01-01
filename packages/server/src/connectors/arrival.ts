/**
 * The page a browser ends on after a company's own page: connected, or why
 * not. It looks like LobstackOS, because that is where the person came from
 * and is going back to (Brandon, 2026-12-30). lobstack.ai has the same page
 * for the apps connected through it (its lib/oauth-relay/pages.ts).
 *
 * No script. The wallpaper, the font and the company's mark are written into
 * the page. They used to be asked for at the same address, where only a server
 * with a window of its own has them: in the installed app every company was a
 * letter on a plain ground (Monid, 2026-12-31). The installed app carries them
 * in `arrival/` (scripts/package-daemon.mjs).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resourceDir } from '../config.js';
import { CONNECTOR_CATALOG } from './catalog.js';

export interface Arrival {
  title: string;
  message: string;
  ok: boolean;
  /** The company, as the app names it. */
  company?: string | null;
}

/** Where the pictures are: beside the installed app's daemon, with a server's own window, or in this repository. */
function picturesDir(): string | null {
  const packaged = resourceDir();
  return [packaged && join(packaged, 'arrival'), process.env.HARNESS_UI_DIR, fileURLToPath(new URL('../../../ui/public', import.meta.url))].find((d) => d && existsSync(join(d, 'marks'))) ?? null;
}
const kept = new Map<string, string | null>();
/** One of them, as base64. A page is still a page without it. */
function bytes(name: string): string | null {
  let got = kept.get(name);
  if (got === undefined) {
    const dir = picturesDir();
    try {
      got = dir ? readFileSync(join(dir, name)).toString('base64') : null;
    } catch {
      got = null;
    }
    kept.set(name, got);
  }
  return got;
}
const file = (name: string, type: string): string => `url(data:${type};base64,${bytes(name) ?? ''})`;

/** What the page may load, wherever it is sent from. */
export const ARRIVAL_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";

const style = (): string => `
  @font-face { font-family: Familjen Grotesk; src: ${file('fonts/familjen-grotesk-latin.woff2', 'font/woff2')} format("woff2"); font-weight: 400 700; font-display: swap; }
  :root { color-scheme: light dark; --ink: #14161d; --soft: #454a5c; --tile: #fff; --edge: rgba(27,36,86,.12); --ok: #2f7a55; --warn: #95651a;
          --ground: ${file('desktop/drift-light.webp', 'image/webp')} 60% 100% / cover no-repeat, linear-gradient(160deg, #e6ebff, #c3cdf5); }
  @media (prefers-color-scheme: dark) { :root { --ink: #f3f4f9; --soft: #b3b8ca; --tile: #fff; --edge: rgba(255,255,255,.14); --ok: #7fb894; --warn: #e0b064;
          --ground: ${file('desktop/drift-dark.webp', 'image/webp')} 60% 100% / cover no-repeat, linear-gradient(200deg, #232c66, #0a0d1c 45%, #05060b); } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: flex; flex-direction: column; justify-content: center; padding: 48px clamp(24px, 9vw, 144px); background: var(--ground); color: var(--ink);
         font: 17px/1.5 "Familjen Grotesk", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
  main { width: 100%; max-width: 27rem; }
  .pair { display: flex; align-items: center; margin: 0 0 32px; }
  .tile { width: 72px; height: 72px; border-radius: 18px; display: grid; place-items: center; background: var(--tile); box-shadow: 0 0 0 1px var(--edge), 0 12px 28px -12px rgba(16,24,64,.35); color: #14161d; font-size: 30px; font-weight: 600; }
  .tile img, .tile svg { width: 38px; height: 38px; display: block; }
  .tile.us { background: #0c0d12; color: #fff; }
  .join { position: relative; width: 72px; height: 2px; background: currentColor; color: var(--soft); }
  .join span { position: absolute; left: 50%; top: 50%; width: 28px; height: 28px; margin: -14px; border-radius: 50%; display: grid; place-items: center; background: var(--soft); color: #fff; }
  .join svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .ok .join { color: var(--ok); } .ok .join span { background: var(--ok); }
  .no .join { color: var(--warn); } .no .join span { background: var(--warn); }
  h1 { font-size: clamp(30px, 4.4vw, 40px); line-height: 1.12; font-weight: 600; letter-spacing: -.02em; margin: 0 0 14px; text-wrap: balance; }
  p { margin: 0 0 14px; color: var(--soft); text-wrap: pretty; }
  @media (prefers-reduced-motion: no-preference) {
    .ok .join { animation: join .5s cubic-bezier(.23,1,.32,1) both; } .ok .join span { animation: pop .32s .34s cubic-bezier(.23,1,.32,1) both; }
    @keyframes join { from { width: 128px; opacity: 0; } } @keyframes pop { from { transform: scale(.6); opacity: 0; } }
  }
  @media (max-width: 720px) { body { justify-content: flex-start; padding-top: 14vh; background-position: 4% 100%; } }
`;
const LOBSTACK = `<svg viewBox="0 0 679 704" aria-hidden="true"><path fill="currentColor" transform="translate(339.5 352) translate(-504.47 -491.02)" d="M165 840L165.1 840.6L165.2 841.1L165.5 841.6L165.9 842.1L166.3 842.5L166.8 842.8L167.4 842.9L168 843L200.6 843L201.3 843L236.5 843L237.3 843L270 843L270.8 842.9L271.5 842.6L272 842.3L272.5 841.7L272.9 841L273 840.5L273.2 834.8L273.6 829.1L274 824.7L274.7 819.4L275.6 814.3L276.6 809.4L277.7 804.7L279 800.1L280.4 795.8L282 791.6L283.6 787.6L285.4 783.8L287.4 780.1L289.4 776.6L291.5 773.2L293.8 770L296.1 766.9L299.1 763.4L301.6 760.6L304.9 757.4L307.7 754.8L311.2 751.9L314.3 749.6L318.1 746.9L321.4 744.8L325.5 742.4L329.8 740.1L334.2 737.9L338 736.2L342.7 734.3L347.6 732.5L352.6 730.8L359.6 728.7L366.8 726.8L374.3 725.1L382.1 723.6L390.1 722.2L398.3 721L406.8 720L416.6 719L424.4 718.4L433.5 717.8L442.8 717.3L453.4 716.8L463.1 716.5L474.2 716.3L515.7 715.7L538.4 715.1L548.8 714.8L559 714.4L572.3 713.7L584.2 713L596 712.1L606.5 711.3L616.9 710.2L627.1 709L636.3 707.8L645.4 706.3L654.4 704.7L662.5 703.1L672.4 700.8L681.4 698.4L686.4 697L691.3 695.5L700.2 692.6L709.1 689.4L718 685.9L726.9 682L734.7 678.3L743.6 673.8L752.5 668.9L761.3 663.7L769.3 658.8L778.2 652.9L786.1 647.3L795.2 640.6L800.2 636.7L803.1 634.4L803.7 633.6L803.9 633L804 632.4L803.9 631.5L803.6 630.9L803.3 630.4L760.7 577.6L760.1 577L759.4 576.7L758.6 576.5L758.1 576.5L757.3 576.7L756.6 577L749.5 582.7L742 588.2L735.6 592.9L728.4 597.7L722.2 601.6L716 605.3L709.9 608.8L703.9 612L697.9 614.9L691.1 618L684.4 620.8L677.7 623.4L670.9 625.7L664.1 627.9L657.1 629.8L650.1 631.6L644.5 632.9L638.8 634.1L633 635.2L626.3 636.3L620.3 637.2L613.3 638.2L606.9 639L599.5 639.8L588.1 640.8L575.2 641.8L564.8 642.5L529.2 644.8L516.1 645.7L503.7 646.7L490.8 647.8L478.9 648.9L467.1 650.2L456.6 651.5L446.3 652.9L436.1 654.5L425.9 656.2L416 658.1L406.1 660.1L397.7 662L388.1 664.4L379.9 666.7L371.8 669.1L365 671.3L358.3 673.6L351.7 676L345.2 678.6L338.8 681.3L332.6 684.2L326.5 687.2L320.5 690.4L314.7 693.7L309 697.3L304.4 700.3L299 704.2L294.7 707.6L289.6 711.8L285.5 715.4L280.8 720L277 723.9L273.4 728.1L269.9 732.3L266.6 736.7L263.5 741.2L260.5 745.9L257.7 750.7L255.1 755.6L252.6 760.7L250.8 764.9L248.6 770.2L246.7 775.6L244.6 782.3L242.7 789.2L241.4 795.3L241.2 795.5L241 795.5L240.8 795.5L240.6 795.3L240.7 794.5L241.5 789.6L242.7 783.2L244 776.9L245.4 770.7L247 764.7L248.7 758.9L250.4 753.1L252.8 746.2L254.8 740.8L257 735.6L259.2 730.5L262.1 724.3L264.6 719.5L267.8 713.6L270.4 709.1L273.9 703.6L276.7 699.4L280.4 694.2L283.4 690.2L287.4 685.4L290.6 681.6L294.7 677.1L298.9 672.7L303.3 668.5L306.9 665.2L311.4 661.2L316.1 657.3L320.9 653.6L325.9 650L330.9 646.5L336 643.1L341.3 639.9L345.5 637.4L349.9 634.9L354.3 632.5L358.8 630.2L363.3 628L367.9 625.8L377.3 621.6L387 617.6L391.9 615.7L398.1 613.4L409.6 609.4L421.3 605.6L430.6 602.9L441.4 599.8L452.4 597L465 593.9L474.9 591.5L486.4 589L498.1 586.5L519.1 582.1L535.5 578.6L545.6 576.2L554.1 574.1L570.8 569.9L581.6 567L592.1 564L602.5 561L612.7 557.8L622.6 554.6L631.2 551.7L639.7 548.7L648 545.6L657.4 541.9L665.5 538.6L673.5 535.1L681.3 531.6L689.1 527.9L696.8 524L704.3 520L711.8 515.9L719.2 511.6L726.5 507.1L733.7 502.4L740.8 497.6L747.9 492.6L754.9 487.5L760.8 482.9L767.6 477.4L772.5 473.3L777.3 469.2L782.1 464.9L787.8 459.7L792.5 455.2L797.2 450.6L801.9 445.9L807.5 440.2L812.1 435.2L817.6 429.2L823.2 422.9L828.7 416.6L836 407.8L843.3 398.8L843.7 398.1L843.9 397.4L843.9 396.6L843.7 395.8L843.4 395.1L842.8 394.6L785.2 349.4L784.7 349.1L784.1 348.9L783.2 348.8L782.6 348.9L782 349.1L781.5 349.4L781.1 349.8L772.3 360.8L764.4 370.3L756.5 379.3L752.6 383.5L747.9 388.5L741.7 394.9L734.7 401.8L727.7 408.3L720.7 414.5L713.7 420.4L705.8 426.6L698.6 431.9L690.6 437.5L683.2 442.3L674.8 447.4L666.2 452.3L657.4 457L650.2 460.6L641.8 464.5L634.2 467.9L625.3 471.6L617.2 474.7L607.9 478.2L599.2 481.3L589.2 484.6L581.2 487.1L571.8 490L563.3 492.5L553.4 495.3L527.1 502.4L483.9 513.7L473.1 516.6L463.8 519.3L450.1 523.5L438 527.4L424.6 532.1L412.7 536.5L405.4 539.3L398.2 542.3L391 545.4L385.3 547.9L378.2 551.2L372.6 553.9L365.7 557.3L360.2 560.2L353.4 563.8L348.1 566.8L341.5 570.7L336.3 573.9L329.8 578L324.8 581.4L319.8 584.9L314.8 588.4L308.8 593L304 596.8L298.2 601.6L293.6 605.5L288 610.6L283.6 614.8L278.3 620.1L274.1 624.5L269 630.2L265.1 634.8L260.3 640.7L256.6 645.5L252.1 651.7L248.6 656.8L245.3 662L242 667.3L238.1 674L235.2 679.5L232.3 685.1L229.6 690.9L226.9 696.7L224.4 702.6L222.1 708.7L219.8 714.8L217.7 721.1L215.7 727.4L213.9 733.9L212.6 738.9L210.5 747.2L208.7 755.7L207.1 764.4L205.5 774L205.4 774.2L205.1 774.3L204.9 774.2L204.7 774L205.6 766.2L206.8 757.1L208 748.2L209.4 739.5L210.9 730.9L212.6 722.6L214.3 714.4L216.6 704.4L218.5 696.6L220.6 689L222.8 681.5L225.6 672.5L227.9 665.4L230.4 658.5L232.9 651.7L236.2 643.5L238.9 637.1L242.4 629.4L245.3 623.3L249 616L252 610.2L255.9 603.3L259.1 597.9L263.3 591.3L266.6 586.2L270.9 579.9L275.3 573.9L279.8 568.1L283.5 563.5L288.2 558L292.9 552.6L297.8 547.4L301.8 543.3L305.8 539.4L309.9 535.5L315.1 530.8L319.3 527.1L323.6 523.5L328 520L333.5 515.7L338 512.3L343.7 508.2L348.4 505L354.3 501.1L359.1 498L365.2 494.2L370.1 491.3L376.4 487.7L386.6 482L397.2 476.6L407.9 471.3L420.4 465.5L430.3 461.1L441.9 456.1L452.2 451.9L470.8 444.5L484.9 438.7L498.6 432.9L512.2 427.1L529.8 419.2L545.6 411.8L561.1 404.4L574.9 397.4L583.1 393.2L589.8 389.7L603.1 382.4L609.6 378.7L616 374.9L622.4 371.1L628.8 367.2L635 363.2L641.2 359.2L647.4 355.1L652.2 351.7L658.3 347.4L664.2 343.1L670.1 338.6L674.7 335L681.6 329.5L687.3 324.7L692.9 319.9L698.4 315L703.9 309.9L709.2 304.8L714.5 299.5L719.8 294.1L724.9 288.6L730 283L735 277.3L739.9 271.4L744.7 265.4L749.4 259.3L754.1 253.1L757.7 248L763.1 240.2L767.5 233.5L771.9 226.8L776.1 219.9L780.3 212.8L784.4 205.6L788.3 198.3L792.3 190.8L797.6 180.1L802.8 169.1L807.1 159.5L814.1 143.2L814.3 142.2L814.3 141.4L814 140.5L813.3 139.8L812.9 139.4L812.3 139.2L811.4 139L721.8 139L721 139.1L720.3 139.4L719.7 139.9L719.2 140.6L716 147.3L713.4 152.3L710.2 158.5L707 164.6L702.4 172.7L696.9 181.8L691.4 190.4L685.7 198.8L679.9 206.8L676.9 210.7L673.2 215.5L667 222.9L663.9 226.5L659.9 231L656.7 234.5L652.6 238.8L649.3 242.1L645.1 246.3L641.7 249.5L637.3 253.5L633.8 256.7L629.3 260.6L621 267.4L612.5 274.1L604.6 279.8L596.6 285.5L588.3 291.1L578.7 297.2L569.9 302.6L559.6 308.5L550.3 313.8L539.5 319.6L529.5 324.7L519.4 329.8L509 334.9L498.3 340L488.7 344.5L476.1 350.3L425.5 373.2L417.4 376.9L409.5 380.8L396.9 387.1L386 392.8L379.9 396.2L373.8 399.6L363.3 405.8L355.9 410.3L350 414L342.8 418.7L337.1 422.6L330.1 427.6L324.6 431.6L317.7 436.8L312.3 441.1L305.7 446.5L300.5 450.9L295.4 455.5L290.3 460.1L285.3 464.8L280.4 469.6L275.6 474.5L270.9 479.5L264 487.2L257.3 495.1L250.8 503.3L244.6 511.7L241.5 515.9L238.5 520.3L235.6 524.6L232.7 529.1L229.9 533.6L227.1 538.2L224.4 542.8L221.8 547.5L219.2 552.2L216.7 557L214.3 561.9L211.9 566.8L209.5 571.8L207.3 576.9L203.6 585.4L201.5 590.7L199.4 596L195.5 606.7L192.5 615.9L189 627.1L186.3 636.7L183.3 648.4L180.6 660.5L178 672.8L176.1 683.3L174 696.1L172.2 709.3L170.5 722.7L169.3 734.2L168.1 748.3L167.1 762.7L166.3 777.5L165.7 792.6L165.3 808.1L165 824Z"/></svg>`;
const OK = '<svg viewBox="0 0 16 16"><path d="M3.5 8.4l3 3 6-6.6"/></svg>';
const NO = '<svg viewBox="0 0 16 16"><path d="M8 3.6v5M8 12.2v.1"/></svg>';
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

/** The company's mark, or null when it has none of its own. */
export function companyMark(company: string): string | null {
  const kind = CONNECTOR_CATALOG.find((e) => e.label === company)?.kind.replace(/-hosted$/, '') ?? company.toLowerCase().replace(/\s+/g, '');
  return /^[a-z0-9-]+$/.test(kind) ? bytes(`marks/${kind}.svg`) : null;
}

export function arrivalHtml(a: Arrival): string {
  const us = `<div class="tile us">${LOBSTACK}</div>`;
  const mark = a.company ? companyMark(a.company) : null;
  const them = a.company ? `<div class="tile">${mark ? `<img src="data:image/svg+xml;base64,${mark}" alt="">` : esc(a.company.charAt(0).toUpperCase())}</div><div class="join"><span>${a.ok ? OK : NO}</span></div>` : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(a.title)}</title><style>${style()}</style></head>
<body><main><div class="pair ${a.ok ? 'ok' : 'no'}" aria-hidden="true">${them}${us}</div><h1>${esc(a.title)}</h1><p>${esc(a.message)}</p></main></body></html>`;
}
