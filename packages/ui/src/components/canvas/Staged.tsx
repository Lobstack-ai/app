import { useEffect, useState } from 'react';
import { Spinner } from '../Icon.js';
import { useMediaUrl, useThemeKey } from '../preview/hooks.js';
import { Stage, type StageApi } from './Stage.js';
import type { Size } from './zoom.js';

/*
 * Pictures on the stage: a raster image, an SVG (sanitised into an <img>,
 * as the viewer does) and a Mermaid diagram. Each is measured at its own
 * size first and told to the file tab, which fits the stage to it.
 */

const waiting = (
  <p className="artv__waiting">
    <Spinner /> Loading…
  </p>
);

function useNatural(url: string | null, onNatural: (s: Size) => void): void {
  useEffect(() => {
    if (!url) return undefined;
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (!live) return;
      /* An SVG with only a viewBox reports no size of its own: give it a working one. */
      const w = img.naturalWidth || 800;
      const h = img.naturalHeight || Math.round(w * 0.75);
      onNatural({ w, h });
    };
    img.src = url;
    return () => {
      live = false;
    };
    // The callback is the tab's setter; the picture is the identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
}

export function ImageStage({
  sha256,
  mediaType,
  name,
  stage,
  natural,
  onNatural,
}: {
  sha256: string;
  mediaType: string;
  name: string;
  stage: StageApi;
  natural: Size | null;
  onNatural: (s: Size) => void;
}): JSX.Element {
  const { value: url, error } = useMediaUrl(sha256, mediaType, name);
  useNatural(url, onNatural);
  if (error) return <p className="hint err">{error}</p>;
  if (!url || !natural) return waiting;
  return (
    <Stage api={stage} kind="picture" drag label={name}>
      <img className="zstage__img" src={url} alt={name} draggable={false} />
    </Stage>
  );
}

export function SvgStage({
  text,
  name,
  stage,
  natural,
  onNatural,
}: {
  text: string;
  name: string;
  stage: StageApi;
  natural: Size | null;
  onNatural: (s: Size) => void;
}): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setUrl(null);
    setFailed(false);
    void import('../../lib/preview/svg.js')
      .then(({ svgImageUrl }) => svgImageUrl(text))
      .then(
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
  useNatural(url, onNatural);
  if (failed) return <p className="hint err">This SVG could not be drawn.</p>;
  if (!url || !natural) return waiting;
  return (
    <Stage api={stage} kind="picture" drag label={name}>
      <img className="zstage__img zstage__img--paper" src={url} alt={name} draggable={false} />
    </Stage>
  );
}

/** A diagram's own size, from its viewBox. */
export function svgSize(svg: string): Size | null {
  const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(svg);
  if (!vb) return null;
  const w = Number(vb[1]);
  const h = Number(vb[2]);
  return w > 0 && h > 0 ? { w, h } : null;
}

export function MermaidStage({
  text,
  name,
  stage,
  natural,
  onNatural,
}: {
  text: string;
  name: string;
  stage: StageApi;
  natural: Size | null;
  onNatural: (s: Size) => void;
}): JSX.Element {
  const theme = useThemeKey();
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    import('../../lib/preview/mermaid.js')
      .then(({ renderMermaid }) => renderMermaid(text))
      .then(
        (out) => {
          if (!live) return;
          setSvg(out);
          onNatural(svgSize(out) ?? { w: 800, h: 600 });
        },
        (err: unknown) => live && setError(err instanceof Error ? err.message : 'This diagram could not be drawn.'),
      );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, theme]);
  if (error) return <p className="hint err">This diagram could not be drawn: {error.split('\n')[0]}</p>;
  if (!svg || !natural) return waiting;
  /* Mermaid's output, sanitised again in lib/preview/mermaid.ts. */
  return (
    <Stage api={stage} kind="picture" drag label={name}>
      <div className="zstage__diagram" dangerouslySetInnerHTML={{ __html: svg }} />
    </Stage>
  );
}
