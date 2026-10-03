import { useEffect, useMemo, useRef, useState } from 'react';
import { escapeHtml } from '../../lib/markdown.js';
import { highlightToHtml, languageLabel, useHighlighterVersion } from '../../lib/preview/highlight.js';
import { copyText } from '../../lib/clipboard.js';

/**
 * A source file: highlighted, numbered, copyable.
 *
 * The numbers are a column of their own rather than part of each line, so a
 * selection copies code and not "12  const x", and so one highlighted block
 * -- where a comment may span lines -- never has to be cut into pieces.
 */
export function CodeView({
  text,
  language,
  maxLines,
  compact = false,
  fill = false,
  focusLine = null,
  focusKey,
}: {
  text: string;
  language: string | null;
  /** Show only the first N lines (the thread's inline preview). */
  maxLines?: number;
  compact?: boolean;
  /** Fill the pane it is in and scroll inside it (the canvas's Code tab). */
  fill?: boolean;
  /** A line to bring into view and mark: a search hit opened at its line. */
  focusLine?: number | null;
  /** Changes when the same line is asked for again, so it is scrolled to again. */
  focusKey?: number;
}): JSX.Element {
  const ready = useHighlighterVersion(Boolean(language));
  const shown = useMemo(() => {
    if (!maxLines) return text.replace(/\n$/, '');
    return text.split('\n').slice(0, maxLines).join('\n');
  }, [text, maxLines]);
  const html = useMemo(
    () => (language ? highlightToHtml(shown, language) : null) ?? escapeHtml(shown),
    // `ready` is the highlighter arriving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, language, ready],
  );
  const lines = shown.split('\n').length;
  const total = text.replace(/\n$/, '').split('\n').length;
  const [copied, setCopied] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const gutter = useRef<HTMLPreElement>(null);
  const [lineHeight, setLineHeight] = useState(0);
  const mark = focusLine && focusLine >= 1 && focusLine <= lines ? focusLine : null;

  /* The line in view, a third of the way down, where the eye lands. */
  useEffect(() => {
    if (!mark || !scroller.current || !gutter.current) return;
    const style = globalThis.getComputedStyle(gutter.current);
    const lh = Number.parseFloat(style.lineHeight) || 0;
    setLineHeight(lh);
    const top = Number.parseFloat(style.paddingTop) + (mark - 1) * lh;
    const el = scroller.current;
    el.scrollTop = Math.max(0, top - el.clientHeight / 3);
  }, [mark, focusKey, html]);

  return (
    <div className={`codeview${compact ? ' codeview--compact' : ''}${fill ? ' codeview--fill' : ''}`}>
      {compact ? null : (
        <div className="codeview__bar">
          <span className="codeview__lang">{language ? languageLabel(language) : 'Text'}</span>
          <span className="codeview__count">
            {total.toLocaleString()} {total === 1 ? 'line' : 'lines'}
          </span>
          <button
            type="button"
            className="codeview__copy"
            onClick={() => {
              void copyText(text).then((ok) => {
                setCopied(ok);
                if (ok) window.setTimeout(() => setCopied(false), 1400);
              });
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
      <div className="codeview__scroll" ref={scroller}>
        {mark && lineHeight ? (
          <div
            className="codeview__mark"
            aria-hidden="true"
            style={{ top: `calc(var(--s-3) + ${(mark - 1) * lineHeight}px)`, height: lineHeight }}
          />
        ) : null}
        <pre className="codeview__gutter" aria-hidden="true" ref={gutter}>
          {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
        </pre>
        {/* Escaped source plus highlight.js spans only -- see isSafeHighlight. */}
        <pre className="codeview__code">
          <code dangerouslySetInnerHTML={{ __html: html }} />
        </pre>
      </div>
      {compact && total > lines ? (
        <div className="codeview__more">{(total - lines).toLocaleString()} more lines</div>
      ) : null}
    </div>
  );
}
