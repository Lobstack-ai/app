import { memo, useEffect, useMemo, useRef } from 'react';
import { parseHistoryLink } from '@harness/core';
import { useActions, useFileResolver, type Actions } from '../../state/app.js';
import { followLink } from '../../components/Canvas.js';
import { copyText } from '../../lib/clipboard.js';
import { linkAction } from '../../lib/links.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { browserFor } from '../../lib/openUrl.js';
import { enhance, needsEnhance } from '../../lib/preview/enhance.js';
import { useHighlighterVersion } from '../../lib/preview/highlight.js';
import { composeRevealed, splitRevealed } from '../../lib/streamReveal.js';
import { useReveal } from '../../lib/useReveal.js';
import { p } from '../p.js';

/** A link in what an agent wrote: an earlier conversation, a file that's already here, or a page in Browser. */
export function openWritten(e: React.MouseEvent, actions: Actions): void {
  if (e.defaultPrevented || e.button !== 0) return;
  const a = (e.target as HTMLElement).closest('a');
  if (!a) return;
  const href = a.getAttribute('href') ?? '';
  const history = parseHistoryLink(href);
  if (history) {
    e.preventDefault();
    void actions.openThreadAt(history.threadId, history.messageId);
    return;
  }
  const act = linkAction(href, actions.store.findArtifactBySource);
  if (!act) return;
  e.preventDefault();
  followLink(act, (text) => actions.store.toast('error', text), browserFor(e));
}

/** What an agent wrote, as it writes it: words come at an even pace, and code, maths and pictures are drawn once they are whole. */
export const Words = memo(function Words({ text, writing = false }: { text: string; writing?: boolean }): JSX.Element {
  const actions = useActions();
  const resolveImage = useFileResolver();
  const hv = useHighlighterVersion(text.includes('```'));
  const shown = useReveal(text, writing);
  const split = shown.length < text.length ? splitRevealed(shown) : null;
  const head = split ? split.head : text;
  const parsed = useMemo(() => renderMarkdown(head, { resolveImage }), [head, resolveImage, hv]);
  const html = split ? composeRevealed(split.head, parsed, split.tail) : parsed;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!needsEnhance(html)) return undefined;
    let drawn: ReturnType<typeof enhance> | null = null;
    const timer = setTimeout(() => (drawn = enhance(box.current)), 220);
    return () => {
      clearTimeout(timer);
      drawn?.cleanup();
    };
  }, [html]);
  return (
    <div
      className={p('lvt')}
      ref={box}
      onClick={(e) => {
        const copy = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-copy]');
        if (!copy) return openWritten(e, actions);
        const code = copy.closest('.code-block')?.querySelector('code')?.textContent ?? '';
        void copyText(code).then((ok) => {
          copy.textContent = ok ? 'Copied' : 'Couldn’t copy';
          setTimeout(() => (copy.textContent = 'Copy'), 1400);
        });
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
