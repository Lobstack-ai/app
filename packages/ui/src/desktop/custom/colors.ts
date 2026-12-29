/**
 * An accent from one hue, in the lightness the design's own five have. Gold
 * says "you approved this" everywhere in LobstackOS, so those hues are not
 * offered: the wheel closes over them.
 */
const GOLD = [58, 112] as const;
const OPEN = 360 - (GOLD[1] - GOLD[0]);
/** 0 to 1 along the wheel, as a hue. */
export const hueAt = (share: number): number => {
  const h = Math.round(Math.max(0, Math.min(1, share)) * (OPEN - 1));
  return h < GOLD[0] ? h : h + (GOLD[1] - GOLD[0]);
};
export const shareOf = (hue: number): number => (hue < GOLD[0] ? hue : Math.max(GOLD[0], hue - (GOLD[1] - GOLD[0]))) / (OPEN - 1);

export type Rgb = readonly [number, number, number];
const linear = (l: number, c: number, h: number): Rgb => {
  const [a, b] = [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
};
/** OKLCH as a screen can show it: less colour, never a different one, when there is too much. */
export function rgbOf(l: number, c: number, h: number): Rgb {
  let k = c;
  let out = linear(l, k, h);
  while (k > 0.002 && out.some((v) => v < -0.0005 || v > 1.0005)) out = linear(l, (k -= 0.004), h);
  const [r, g, b] = out.map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))));
  return [r!, g!, b!];
}
const css = (c: Rgb): string => `rgb(${c.join(' ')})`;

/** The variables an accent sets, as the design's own are written in tokens.css. */
export function accentOf(hue: number, dark: boolean): Record<string, string> {
  const main = dark ? rgbOf(0.76, 0.105, hue) : rgbOf(0.49, 0.13, hue);
  return {
    '--blue': css(main),
    '--blue3': main.join(' '),
    '--blueink': dark ? css(rgbOf(0.2, 0.04, hue)) : 'white',
    '--pri': css(dark ? rgbOf(0.85, 0.06, hue) : rgbOf(0.44, 0.12, hue)),
    '--pri2': css(dark ? rgbOf(0.89, 0.045, hue) : rgbOf(0.38, 0.11, hue)),
    '--sel': `rgb(${main.join(' ')} / 0.15)`,
    '--bubble': css(dark ? rgbOf(0.38, 0.06, hue) : rgbOf(0.93, 0.03, hue)),
  };
}
/** What a round swatch of it shows. */
export const swatch = (hue: number, dark: boolean): string => css(dark ? rgbOf(0.76, 0.105, hue) : rgbOf(0.49, 0.13, hue));
