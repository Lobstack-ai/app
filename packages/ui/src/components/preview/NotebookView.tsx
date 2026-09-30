import { useEffect, useMemo, useRef } from 'react';
import { parseNotebook } from '../../lib/preview/notebook.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { enhance } from '../../lib/preview/enhance.js';
import { CodeView } from './CodeView.js';

/**
 * A Jupyter notebook, read top to bottom: Markdown typeset, code highlighted
 * with its execution count, outputs underneath (text, pictures, errors).
 */
export function NotebookView({ text }: { text: string }): JSX.Element {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, nb: parseNotebook(text) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Not a notebook.' };
    }
  }, [text]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const e = enhance(root.current);
    return e.cleanup;
  }, [parsed]);

  if (!parsed.ok) return <p className="hint err">{parsed.error}</p>;
  const { nb } = parsed;
  return (
    <div className="nb" ref={root}>
      {nb.cells.map((c, i) => (
        <section key={i} className={`nb__cell nb__cell--${c.type}`}>
          {c.type === 'markdown' ? (
            <div className="prose nb__md" dangerouslySetInnerHTML={{ __html: renderMarkdown(c.source) }} />
          ) : c.type === 'raw' ? (
            <pre className="nb__raw">{c.source}</pre>
          ) : (
            <>
              <div className="nb__in">
                <span className="nb__count">[{c.count ?? ' '}]</span>
                <CodeView text={c.source} language={nb.language} compact />
              </div>
              {c.outputs.length ? (
                <div className="nb__out">
                  {c.outputs.map((o, j) =>
                    o.kind === 'image' ? (
                      <img key={j} className="nb__img" src={o.src} alt={`Output of cell ${c.count ?? i + 1}`} />
                    ) : o.kind === 'error' ? (
                      <pre key={j} className="nb__err">
                        {o.traceback || `${o.name}: ${o.value}`}
                      </pre>
                    ) : (
                      <pre key={j} className={`nb__text${o.stream === 'stderr' ? ' is-stderr' : ''}`}>
                        {o.text}
                      </pre>
                    ),
                  )}
                </div>
              ) : null}
            </>
          )}
        </section>
      ))}
    </div>
  );
}
