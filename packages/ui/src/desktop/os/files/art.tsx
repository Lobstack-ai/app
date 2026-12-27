import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Deck, SlideBox } from '../../../lib/preview/ooxml.js';
import { defaultSize } from '../../../lib/preview/officeNames.js';
import type { PdfDoc } from '../../../lib/preview/pdf.js';
import { p } from '../../p.js';

/** The pieces a file is drawn with, in the Viewer and in Files' own details. */

const EMU_PT = 12700;
/** One slide, every box where the file puts it, sized to whatever holds it. A deck's colours are its own. */
export function SlideArt({ deck, at }: { deck: Deck; at: number }): JSX.Element {
  const s = deck.slides[at]!;
  return (
    <div className="fv-slide" style={{ aspectRatio: `${deck.width} / ${deck.height}`, ...(s.background ? { background: s.background } : {}) }}>
      {s.boxes.map((b, i) => (
        <Box key={i} box={b} w={deck.width} h={deck.height} />
      ))}
    </div>
  );
}
function Box({ box, w, h }: { box: SlideBox; w: number; h: number }): JSX.Element {
  const pct = (v: number, of: number): string => `${((v / of) * 100).toFixed(3)}%`;
  const place: CSSProperties = { left: pct(box.x, w), top: pct(box.y, h), width: pct(box.w, w), height: pct(box.h, h) };
  const size = (pt: number): string => `${((pt * EMU_PT) / w) * 100}cqw`;
  if (box.kind === 'image') return <img style={place} src={box.src} alt="" />;
  if (box.kind === 'table')
    return (
      <div style={{ ...place, fontSize: size(12) }}>
        <table>
          <tbody>
            {(box.rows ?? []).map((row, i) => (
              <tr key={i}>{row.map((c, j) => (i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>))}</tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  const title = box.role === 'title' || box.role === 'ctrTitle';
  return (
    <div data-anchor={box.anchor} style={{ ...place, ...(box.fill ? { background: box.fill } : {}), ...(box.line ? { outline: `1px solid ${box.line}` } : {}) }}>
      {box.paragraphs.map((q, i) => (
        <p key={i} data-bullet={q.bullet || undefined} style={{ textAlign: q.align, fontSize: size(q.runs.find((r) => r.size)?.size ?? defaultSize(box.role)), ...(q.level ? { paddingLeft: `${q.level * 1.2}em` } : {}) }}>
          {q.runs.length === 0 ? ' ' : null}
          {q.runs.map((r, j) =>
            r.text === '\n' ? (
              <br key={j} />
            ) : (
              <span key={j} style={{ ...(r.bold || title ? { fontWeight: 600 } : {}), ...(r.italic ? { fontStyle: 'italic' } : {}), ...(r.size ? { fontSize: size(r.size) } : {}), ...(r.colour ? { color: r.colour } : {}) }}>
                {r.text}
              </span>
            ),
          )}
        </p>
      ))}
    </div>
  );
}

/** One page of a PDF, drawn when it is near the screen, `width` pixels wide before it is stretched to its place. */
export function PdfPage({ doc, n, ratio, width, className, onDrawn }: { doc: PdfDoc; n: number; /** Height over width. */ ratio: number; width: number; className?: string; onDrawn?: () => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'wait' | 'near' | 'drawn' | 'bad'>('wait');
  useEffect(() => {
    const io = new IntersectionObserver((l) => l.some((e) => e.isIntersecting) && setState((s) => (s === 'wait' ? 'near' : s)), { rootMargin: '900px 0px' });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (state === 'wait' || state === 'bad') return undefined;
    let live = true;
    const canvas = document.createElement('canvas');
    void (async () => {
      try {
        const { drawPage } = await import('../../../lib/preview/pdf.js');
        const page = await doc.getPage(n);
        await drawPage(doc, n, canvas, width / page.getViewport({ scale: 1 }).width);
        if (!live) return;
        canvas.style.cssText = 'display:block;width:100%;height:auto';
        box.current?.replaceChildren(canvas);
        setState('drawn');
        onDrawn?.();
      } catch {
        if (live) setState('bad');
      }
    })();
    return () => {
      live = false;
    };
    // Coming near starts it; drawing again is for another width.
  }, [doc, n, width, state === 'wait']);
  return (
    <>
      <div ref={box} className={className} style={{ aspectRatio: String(1 / ratio) }} aria-label={`Page ${n}`} hidden={state === 'bad'} />
      {state === 'bad' ? <p className={p('muted')}>This page couldn’t be drawn</p> : null}
    </>
  );
}
