import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PdfDoc } from '../../lib/preview/pdf.js';
import { MAX_PAGES, usePdf } from './usePdf.js';
import { Spinner } from '../Icon.js';
import { useSeen } from './hooks.js';

const ZOOMS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 3];

/** One page: a placeholder of the right size until it scrolls near, then drawn. */
function Page({ doc, number, width, height, scale }: { doc: PdfDoc; number: number; width: number; height: number; scale: number }): JSX.Element {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const seen = useSeen(holder, '800px');
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (!seen || !canvas.current) return undefined;
    let live = true;
    void import('../../lib/preview/pdf.js').then(({ drawPage }) =>
      live && canvas.current ? drawPage(doc, number, canvas.current, scale).then(() => live && setDrawn(true)) : undefined,
    ).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [seen, doc, number, scale]);
  return (
    <div
      ref={holder}
      className={`pdf-view__page${drawn ? ' is-drawn' : ''}`}
      style={{ width: Math.floor(width * scale), height: Math.floor(height * scale) }}
      aria-label={`Page ${number}`}
    >
      <canvas ref={canvas} />
    </div>
  );
}

export function PdfView({ bytes }: { bytes: Uint8Array | null }): JSX.Element {
  const pdf = usePdf(bytes);
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [fit, setFit] = useState(1);

  useLayoutEffect(() => {
    if (!pdf || 'error' in pdf || !scroller.current) return undefined;
    const el = scroller.current;
    const first = pdf.sizes[0]?.w ?? 612;
    const measure = (): void => setFit(Math.max(0.3, Math.min(2.5, (el.clientWidth - 48) / first)));
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pdf]);

  if (!pdf) {
    return (
      <p className="artv__waiting">
        <Spinner /> Opening the PDF…
      </p>
    );
  }
  if ('error' in pdf) return <p className="hint err">{pdf.error}</p>;

  const scale = zoom === 'fit' ? fit : zoom;
  const step = (dir: 1 | -1): void => {
    const now = scale;
    const next = dir > 0 ? ZOOMS.find((z) => z > now + 0.01) : [...ZOOMS].reverse().find((z) => z < now - 0.01);
    if (next) setZoom(next);
  };
  const total = pdf.doc.numPages;

  return (
    <div className="pdf-view">
      <div className="pdf-view__bar">
        <span className="pdf-view__count">
          {total.toLocaleString()} {total === 1 ? 'page' : 'pages'}
          {total > MAX_PAGES ? ` · showing the first ${MAX_PAGES}` : ''}
        </span>
        <span className="pdf-view__zoom">
          <button type="button" className="pdf-view__btn" onClick={() => step(-1)} aria-label="Zoom out" title="Zoom out">
            −
          </button>
          <span className="pdf-view__pct">{Math.round(scale * 100)}%</span>
          <button type="button" className="pdf-view__btn" onClick={() => step(1)} aria-label="Zoom in" title="Zoom in">
            +
          </button>
          <button
            type="button"
            className={`pdf-view__fit${zoom === 'fit' ? ' is-on' : ''}`}
            onClick={() => setZoom('fit')}
          >
            Fit width
          </button>
        </span>
      </div>
      <div className="pdf-view__pages" ref={scroller}>
        {pdf.sizes.map((s, i) => (
          <Page key={i} doc={pdf.doc} number={i + 1} width={s.w} height={s.h} scale={scale} />
        ))}
      </div>
    </div>
  );
}

