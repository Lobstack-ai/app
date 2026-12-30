import { useEffect, useState } from 'react';
import { svgImageUrl } from '../../lib/preview/svg.js';
import { Spinner } from '../Icon.js';

/**
 * An SVG as a picture: sanitised, into an <img> from a blob. Never inline
 * markup -- see lib/preview/svg.ts for why, and svg.test for the proof.
 */
export function SvgView({ text, alt, compact = false }: { text: string; alt: string; compact?: boolean }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setUrl(null);
    setFailed(false);
    svgImageUrl(text).then(
      (u) => {
        if (!live) return URL.revokeObjectURL(u);
        made = u;
        setUrl(u);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [text]);
  if (failed) return <p className="hint err">This SVG could not be drawn.</p>;
  if (!url) {
    return (
      <p className="artv__waiting">
        <Spinner /> Loading…
      </p>
    );
  }
  return (
    <div className={`svg-view${compact ? ' svg-view--compact' : ''}`}>
      <img src={url} alt={alt} />
    </div>
  );
}
