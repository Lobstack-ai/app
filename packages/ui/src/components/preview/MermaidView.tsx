import { useEffect, useState } from 'react';
import { Spinner } from '../Icon.js';
import { CodeView } from './CodeView.js';
import { useThemeKey } from './hooks.js';

/** A `.mmd` file drawn as its diagram, redrawn when the theme changes. */
export function MermaidView({ text, source, compact = false }: { text: string; source: boolean; compact?: boolean }): JSX.Element {
  const theme = useThemeKey();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (source) return undefined;
    let live = true;
    setError(null);
    import('../../lib/preview/mermaid.js')
      .then(({ renderMermaid }) => renderMermaid(text))
      .then(
        (out) => live && setSvg(out),
        (err: unknown) => live && setError(err instanceof Error ? err.message : 'This diagram could not be drawn.'),
      );
    return () => {
      live = false;
    };
  }, [text, source, theme]);

  if (source) return <CodeView text={text} language="plaintext" />;
  if (error) {
    return (
      <>
        <p className="hint err">This diagram could not be drawn: {error.split('\n')[0]}</p>
        <CodeView text={text} language="plaintext" />
      </>
    );
  }
  if (!svg) {
    return (
      <p className="artv__waiting">
        <Spinner /> Drawing…
      </p>
    );
  }
  /* Mermaid's output, sanitised again in lib/preview/mermaid.ts. */
  return <div className={`diagram-view${compact ? ' diagram-view--compact' : ''}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}
