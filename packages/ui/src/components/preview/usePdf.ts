import { useEffect, useState } from 'react';
import type { PdfDoc } from '../../lib/preview/pdf.js';

/** Pages drawn at most; a 900-page manual is still openable with Open. */
export const MAX_PAGES = 300;

async function open(bytes: Uint8Array): Promise<{ doc: PdfDoc; sizes: Array<{ w: number; h: number }> }> {
  const { openPdf } = await import('../../lib/preview/pdf.js');
  const doc = await openPdf(bytes);
  const sizes: Array<{ w: number; h: number }> = [];
  for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i += 1) {
    const vp = (await doc.getPage(i)).getViewport({ scale: 1 });
    sizes.push({ w: vp.width, h: vp.height });
  }
  return { doc, sizes };
}

export function usePdf(bytes: Uint8Array | null): { doc: PdfDoc; sizes: Array<{ w: number; h: number }> } | { error: string } | null {
  const [state, setState] = useState<{ doc: PdfDoc; sizes: Array<{ w: number; h: number }> } | { error: string } | null>(null);
  useEffect(() => {
    if (!bytes) return undefined;
    let live = true;
    let doc: PdfDoc | null = null;
    setState(null);
    open(bytes).then(
      (r) => {
        doc = r.doc;
        if (live) setState(r);
        else void r.doc.loadingTask.destroy();
      },
      (err: unknown) => live && setState({ error: err instanceof Error ? err.message : 'This PDF could not be opened.' }),
    );
    return () => {
      live = false;
      if (doc) void doc.loadingTask.destroy();
    };
  }, [bytes]);
  return state;
}

