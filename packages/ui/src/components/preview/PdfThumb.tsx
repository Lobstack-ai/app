import { useEffect, useRef } from 'react';
import { usePdf } from './usePdf.js';

/** The first page, small, for the thread. */
export function PdfThumb({ bytes }: { bytes: Uint8Array | null }): JSX.Element {
  const pdf = usePdf(bytes);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pdf || 'error' in pdf || !canvas.current || !box.current) return undefined;
    let live = true;
    const width = box.current.clientWidth || 360;
    void import('../../lib/preview/pdf.js').then(({ drawPage }) =>
      live && canvas.current ? drawPage(pdf.doc, 1, canvas.current, width / (pdf.sizes[0]?.w ?? 612)) : undefined,
    ).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [pdf]);
  if (pdf && 'error' in pdf) return <div className="pdf-thumb is-failed">{pdf.error}</div>;
  return (
    <div className="pdf-thumb" ref={box}>
      <canvas ref={canvas} />
      {pdf ? (
        <span className="pdf-thumb__badge">
          {pdf.doc.numPages} {pdf.doc.numPages === 1 ? 'page' : 'pages'}
        </span>
      ) : null}
    </div>
  );
}
