/** Finding a file or a command by a few of its letters. */

export interface Match<T> {
  item: T;
  /** Higher is closer. */
  score: number;
}

/**
 * How well `text` answers `ask`, or null when it doesn't: every letter, in
 * order. Letters together count for more, as do ones that start a word, and a
 * file's own name counts for more than the folders it is in.
 */
export function closeness(ask: string, text: string): number | null {
  const q = ask.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  const low = text.toLowerCase();
  const name = low.lastIndexOf('/') + 1;
  const whole = low.indexOf(q, name);
  if (whole >= 0) return 1_000 - (whole - name) * 4 - (low.length - name - q.length) - name * 0.1;
  let at = 0;
  let run = 0;
  let score = 0;
  for (const ch of q) {
    const i = low.indexOf(ch, at);
    if (i < 0) return null;
    run = i === at && at > 0 ? run + 1 : 0;
    const starts = i === 0 || /[/\s_.-]/.test(low[i - 1]!) || (/[A-Z]/.test(text[i]!) && /[a-z]/.test(text[i - 1]!));
    score += 1 + run * 3 + (starts ? 6 : 0) + (i >= name ? 2 : 0);
    at = i + 1;
  }
  return score - low.length * 0.02;
}

export function closest<T>(ask: string, items: readonly T[], text: (item: T) => string, n: number): T[] {
  const out: Match<T>[] = [];
  for (const item of items) {
    const score = closeness(ask, text(item));
    if (score !== null) out.push({ item, score });
  }
  return (ask.trim() ? out.sort((a, b) => b.score - a.score) : out).slice(0, n).map((m) => m.item);
}

/** What a file declares, for the outline: functions, classes and types by the words that start them. */
export function outline(text: string): Array<{ name: string; line: number; deep: boolean }> {
  const out: Array<{ name: string; line: number; deep: boolean }> = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length && out.length < 400; i += 1) {
    const l = lines[i]!;
    const m =
      /^(\s*)(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:abstract\s+)?(?:async\s+)?(?:def|fn|func|function\*?|class|interface|enum|struct|trait|impl|type|agent|module|namespace)\s+(?:\([^)]*\)\s*)?([A-Za-z_$][\w$]*)/.exec(l) ??
      /^(\s*)(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/.exec(l) ??
      /^()(#{1,4}\s+.+?)\s*#*$/.exec(l);
    if (m) out.push({ name: m[2]!.replace(/^#+\s+/, ''), line: i + 1, deep: m[1]!.length > 0 || /^#{2,}/.test(m[2]!) });
  }
  return out;
}

/** "Update app.ts and README.md", from what is in the commit, when the person didn't write one. */
export function autoMessage(files: ReadonlyArray<{ path: string; mark: string }>): string {
  const names = files.map((f) => f.path.slice(f.path.lastIndexOf('/') + 1));
  const verb = files.every((f) => f.mark === 'A' || f.mark === 'U') ? 'Add' : files.every((f) => f.mark === 'D') ? 'Remove' : 'Update';
  return `${verb} ${names.slice(0, 2).join(names.length > 2 ? ', ' : ' and ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`;
}

/** What somebody typed, as a branch name git takes. */
export const branchName = (raw: string): string =>
  raw
    .trim()
    .replace(/[^\w./-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[-./]+|[-./]+$/g, '')
    .slice(0, 80);
