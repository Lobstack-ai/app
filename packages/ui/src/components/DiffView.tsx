import './diff.css';

/*
 * A unified diff, drawn.
 *
 * Shared by the approval card (a bot's proposed edit, one file) and the
 * changes panel (a thread's whole branch, from `git diff`). The second brings
 * git's bookkeeping lines with it -- `diff --git`, `index 3f2a..`, `new file
 * mode` -- which are drawn faint rather than dropped, because "new file" and
 * "deleted file" are worth seeing.
 */

const META = /^(diff --git |index |new file mode|deleted file mode|old mode|new mode|similarity index|rename from|rename to|Binary files|\\ No newline)/;

export function DiffView({
  detail,
  full = false,
  label = 'Proposed change',
  tone = 'default',
}: {
  detail: string;
  /**
   * `quiet` draws a removed line struck through and faint instead of red: for
   * a skill's history, where taking words out is as often the fix as adding them.
   */
  tone?: 'default' | 'quiet';
  /** Fill the space it is given instead of scrolling inside a 320px box. */
  full?: boolean;
  label?: string;
}): JSX.Element {
  // A unified diff ends with a newline, which would otherwise render as a
  // blank row of context tacked onto the end of the hunk.
  const lines = detail.replace(/\n+$/, '').split('\n');
  return (
    <div className={`diff${full ? ' diff--full' : ''}${tone === 'quiet' ? ' diff--quiet' : ''}`} role="group" aria-label={label}>
      {lines.map((line, i) => {
        /* Where one file ends and the next begins: drawn as the path, since
           "diff --git a/x b/x" says the same thing twice in git's words. */
        if (line.startsWith('diff --git ')) {
          const path = /^diff --git a\/(.+?) b\/(.+)$/.exec(line)?.[2] ?? line.slice(11);
          return (
            // eslint-disable-next-line react/no-array-index-key
            <div key={i} className="diff__line diff__head">
              <code>{path}</code>
            </div>
          );
        }
        const isMeta = META.test(line);
        const isFile = !isMeta && (line.startsWith('+++') || line.startsWith('---'));
        const isHunk = line.startsWith('@@');
        const isAdd = !isFile && !isMeta && line.startsWith('+');
        const isDel = !isFile && !isMeta && line.startsWith('-');
        const cls = isMeta
          ? 'diff__meta'
          : isFile
            ? 'diff__file'
            : isHunk
              ? 'diff__hunk'
              : isAdd
                ? 'diff__add'
                : isDel
                  ? 'diff__del'
                  : 'diff__ctx';
        // The marker moves into the gutter so the code itself stays aligned --
        // a context line's marker is a space, and leaving it in pushed every
        // unchanged line one column right of the lines around it.
        const isCtx = cls === 'diff__ctx' && line.startsWith(' ');
        const body = isAdd || isDel || isCtx ? line.slice(1) : line;
        return (
          // eslint-disable-next-line react/no-array-index-key
          <div key={i} className={`diff__line ${cls}`}>
            <span className="diff__gutter" aria-hidden="true">
              {isAdd ? '+' : isDel ? '−' : ''}
            </span>
            <code>{body || ' '}</code>
          </div>
        );
      })}
    </div>
  );
}

/**
 * `git diff` output, one piece per file, keyed by the path on the `+++` side
 * (or `---` for a deletion). The changes panel shows one file at a time.
 */
export function splitDiff(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const chunks = text.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '));
  for (const chunk of chunks) {
    const plus = /^\+\+\+ b\/(.+)$/m.exec(chunk)?.[1];
    const minus = /^--- a\/(.+)$/m.exec(chunk)?.[1];
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    const path = plus ?? minus ?? header?.[2];
    if (path) out.set(path.trim(), chunk);
  }
  return out;
}
