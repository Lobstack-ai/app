/** Two versions of a file, line by line: what stayed, went and came. */
export interface DiffLine {
  mark: ' ' | '+' | '-';
  text: string;
}

/** Past this many different lines the exact answer costs more than it says: all of the old, then all of the new. */
const EXACT = 1_500;

export function diffLines(before: string, after: string): DiffLine[] {
  const split = (t: string): string[] => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
  const [a, b] = [split(before), split(after)];
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from += 1;
  let end = 0;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const [x, y] = [a.slice(from, a.length - end), b.slice(from, b.length - end)];
  const same = (lines: string[]): DiffLine[] => lines.map((text) => ({ mark: ' ', text }));
  const middle: DiffLine[] = [];
  if (x.length > EXACT || y.length > EXACT) middle.push(...x.map((text): DiffLine => ({ mark: '-', text })), ...y.map((text): DiffLine => ({ mark: '+', text })));
  else {
    const w = y.length + 1;
    const len = new Uint16Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) len[i * w + j] = x[i] === y[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push({ mark: ' ', text: x[i]! });
        i += 1;
        j += 1;
      } else if (i < x.length && (j >= y.length || len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) middle.push({ mark: '-', text: x[i++]! });
      else middle.push({ mark: '+', text: y[j++]! });
    }
  }
  return [...same(a.slice(0, from)), ...middle, ...same(end ? a.slice(a.length - end) : [])];
}

/** The lines that changed with a few around them. Null where some were left out. */
export function near(lines: readonly DiffLine[], around: number): Array<DiffLine | null> {
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (l.mark !== ' ') for (let k = Math.max(0, i - around); k <= Math.min(lines.length - 1, i + around); k += 1) keep.add(k);
  });
  const out: Array<DiffLine | null> = [];
  lines.forEach((l, i) => {
    if (keep.has(i)) out.push(l);
    else if (out.length ? out.at(-1) !== null : true) out.push(null);
  });
  return out;
}
/** How many separate places changed. */
export const places = (lines: readonly DiffLine[]): number => lines.filter((l, i) => l.mark !== ' ' && (i === 0 || lines[i - 1]!.mark === ' ')).length;
