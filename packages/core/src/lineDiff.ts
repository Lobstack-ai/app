/**
 * A unified diff of two texts, line by line, for the approval card.
 *
 * `edit_file` and `write_file` show a person what a file will become before
 * anything is written, and the card draws that with `DiffView` -- the same
 * component that draws `git diff` in the changes panel. So this produces what
 * git would: `---`/`+++` headers, `@@` hunks with three lines of context, and
 * git's `\ No newline at end of file` marker when the last line has none.
 *
 * WRITTEN HERE RATHER THAN DEPENDED ON. The workspace has no diff library, and
 * the whole job is a Myers shortest edit script over a few hundred lines. The
 * trace Myers keeps grows with (lines x edits), so the common prefix and suffix
 * are trimmed first -- a typical edit leaves a handful of lines in between --
 * and a middle that is still too large to search is shown as one replacement.
 * That diff is correct, just not minimal, and it can only happen on a change
 * that rewrites most of a big file, where a minimal diff would not be readable
 * either.
 *
 * Lines are compared WITH their terminator, so a file that gains or loses its
 * final newline shows as a changed last line, which is what it is.
 */

type Op = { op: ' ' | '-' | '+'; line: string };

/** Beyond this many lines between the common prefix and suffix, do not search. */
const MAX_SEARCH_LINES = 4000;

/** Split keeping each line's `\n`; the last line may have none. */
export function splitLines(text: string): string[] {
  if (text === '') return [];
  const out: string[] = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) out.push(text.slice(start));
      return out;
    }
    out.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
}

/** The shortest edit script from `a` to `b` (Myers, 1986), as ops in order. */
function myers(a: readonly string[], b: readonly string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  if (max === 0) return [];
  const offset = max;
  let v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];

  let found = false;
  for (let d = 0; d <= max && !found; d += 1) {
    trace.push(v.slice());
    const next = v.slice();
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!);
      let x = down ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      next[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
    v = next;
  }

  // Walk the trace backwards from (n, m) to recover the path.
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d -= 1) {
    const vd = trace[d]!;
    const k = x - y;
    const down = k === -d || (k !== d && vd[offset + k - 1]! < vd[offset + k + 1]!);
    const prevK = down ? k + 1 : k - 1;
    const prevX = vd[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      ops.push({ op: ' ', line: a[x]! });
    }
    if (d === 0) break;
    if (down) {
      y -= 1;
      ops.push({ op: '+', line: b[y]! });
    } else {
      x -= 1;
      ops.push({ op: '-', line: a[x]! });
    }
  }
  return ops.reverse();
}

/** Every line of `a` and `b` as an edit script, prefix and suffix trimmed first. */
export function diffLines(a: readonly string[], b: readonly string[]): Op[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  ) {
    suf += 1;
  }
  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  const middle: Op[] =
    midA.length + midB.length > MAX_SEARCH_LINES
      ? [
          ...midA.map((line) => ({ op: '-' as const, line })),
          ...midB.map((line) => ({ op: '+' as const, line })),
        ]
      : myers(midA, midB);
  return [
    ...a.slice(0, pre).map((line) => ({ op: ' ' as const, line })),
    ...middle,
    ...a.slice(a.length - suf).map((line) => ({ op: ' ' as const, line })),
  ];
}

/** `@@ -1,3 +1,4 @@`, with git's convention for an empty side. */
function range(start: number, count: number): string {
  // An empty side names the line BEFORE where it would be, which is 0 for a new file.
  return `${count === 0 ? start - 1 : start},${count}`;
}

/**
 * A unified diff from `before` to `after`, or '' when they are the same.
 *
 * `before` null means the file does not exist yet, which git writes as
 * `--- /dev/null`. `path` is repo-relative with forward slashes.
 */
export function unifiedDiff(input: {
  path: string;
  before: string | null;
  after: string;
  context?: number;
}): string {
  const context = input.context ?? 3;
  const ops = diffLines(splitLines(input.before ?? ''), splitLines(input.after));
  const changed = ops.map((o, i) => (o.op === ' ' ? -1 : i)).filter((i) => i >= 0);
  if (changed.length === 0) return '';

  // Group changes whose context would touch or overlap into one hunk.
  const groups: Array<[number, number]> = [];
  for (const i of changed) {
    const last = groups[groups.length - 1];
    if (last && i - last[1] <= 2 * context + 1) last[1] = i;
    else groups.push([i, i]);
  }

  const out: string[] = [
    input.before === null ? '--- /dev/null' : `--- a/${input.path}`,
    `+++ b/${input.path}`,
  ];

  // Line numbers before each op, on both sides.
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let o = 1;
  let nn = 1;
  for (const op of ops) {
    oldAt.push(o);
    newAt.push(nn);
    if (op.op !== '+') o += 1;
    if (op.op !== '-') nn += 1;
  }

  for (const [first, last] of groups) {
    const from = Math.max(0, first - context);
    const to = Math.min(ops.length, last + context + 1);
    const slice = ops.slice(from, to);
    const oldCount = slice.filter((s) => s.op !== '+').length;
    const newCount = slice.filter((s) => s.op !== '-').length;
    out.push(`@@ -${range(oldAt[from]!, oldCount)} +${range(newAt[from]!, newCount)} @@`);
    for (const s of slice) {
      const bare = s.line.endsWith('\n') ? s.line.slice(0, -1) : s.line;
      out.push(`${s.op}${bare}`);
      if (!s.line.endsWith('\n')) out.push('\\ No newline at end of file');
    }
  }
  return `${out.join('\n')}\n`;
}
