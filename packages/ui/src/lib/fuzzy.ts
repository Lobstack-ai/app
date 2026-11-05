/**
 * How well a palette row matches what was typed (UX 23).
 *
 * The palette used to keep a row only when the whole query was a substring of
 * its name or its hint, and kept the rows in a fixed order. So "approve" found
 * Approvals only by luck, "theme" found nothing, and the first row was often
 * not the best one, although Enter runs the first row.
 *
 * Now every word typed has to match somewhere, and a row scores more when its
 * words do:
 *
 *   the whole name, exactly                     1000
 *   the name starts with the word                100
 *   a word of the name starts with it             80
 *   a word the row is also known by starts with it 70
 *   the name contains it                          50
 *   a word of the hint starts with it             30
 *   the hint contains it (three letters or more)  20
 *   its letters in order in the name, from the start of a word
 *     (three letters or more: a typo like "aprove")  10
 *
 * Zero means the row is left out. Case and accents do not count.
 */

const fold = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const words = (s: string): string[] => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** `t`'s letters in order inside `s`, the first at the start of one of its words. */
function inOrder(t: string, s: string): boolean {
  for (let start = 0; start < s.length; start++) {
    if (s[start] !== t[0] || (start > 0 && /[\p{L}\p{N}]/u.test(s[start - 1]!))) continue;
    let i = 1;
    for (let j = start + 1; j < s.length && i < t.length; j++) if (s[j] === t[i]) i++;
    if (i === t.length) return true;
  }
  return false;
}

function wordScore(t: string, label: string, labelWords: string[], hint: string, hintWords: string[], keys: string[]): number {
  if (label.startsWith(t)) return 100;
  if (labelWords.some((w) => w.startsWith(t))) return 80;
  if (keys.some((k) => words(k).some((w) => w.startsWith(t)))) return 70;
  if (label.includes(t)) return 50;
  if (hintWords.some((w) => w.startsWith(t))) return 30;
  if (t.length >= 3 && hint.includes(t)) return 20;
  if (t.length >= 3 && inOrder(t, label)) return 10;
  return 0;
}

export function fuzzyScore(query: string, label: string, hint = '', keywords: readonly string[] = []): number {
  const q = fold(query).trim().replace(/\s+/g, ' ');
  if (!q) return 1;
  const l = fold(label);
  const h = fold(hint);
  const lw = words(l);
  const hw = words(h);
  const keys = keywords.map(fold);
  let total = 0;
  for (const t of words(q)) {
    const s = wordScore(t, l, lw, h, hw, keys);
    if (s === 0) return 0;
    total += s;
  }
  return l === q ? total + 1000 : total;
}

/** The items that match, best first; ties keep their order. Everything, as it was, for an empty query. */
export function rankByQuery<T>(items: readonly T[], query: string, fields: (item: T) => { label: string; hint?: string; keywords?: readonly string[] }): Array<{ item: T; score: number }> {
  return items
    .map((item, i) => {
      const f = fields(item);
      return { item, i, score: fuzzyScore(query, f.label, f.hint, f.keywords) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ item, score }) => ({ item, score }));
}
