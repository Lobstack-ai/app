/*
 * The two small helpers the Office views need at render time, kept out of
 * ooxml.ts so importing them does not pull the ZIP reader into the first
 * window's bundle.
 */

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function colName(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** What size a run is drawn at when the file does not say. */
export function defaultSize(role: string): number {
  if (role === 'ctrTitle') return 40;
  if (role === 'title') return 32;
  if (role === 'subTitle') return 22;
  return 18;
}
