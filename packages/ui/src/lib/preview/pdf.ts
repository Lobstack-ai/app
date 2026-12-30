/**
 * PDF, drawn by pdf.js (Apache-2.0) into canvases.
 *
 * The legacy build, because the desktop shell is whatever webview the
 * operating system ships -- an older macOS WebKit included -- and the modern
 * build assumes this year's engines. Its worker is bundled and loads from the
 * app's own origin (`worker-src` falls back to `'self'`). pdf.js 6 compiles
 * nothing with `eval` or `new Function` (checked: neither appears in the
 * build), so the CSP needs no `'unsafe-eval'`. Nothing is fetched from
 * anywhere but the bytes handed in.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let lib: Promise<PdfJs> | null = null;

function load(): Promise<PdfJs> {
  lib ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
    return pdfjs;
  });
  return lib;
}

export type PdfDoc = PDFDocumentProxy;

/** Refuses a locked one with pdf.js's own `PasswordException`, and a broken one with `InvalidPDFException`. */
export async function openPdf(bytes: Uint8Array, password?: string): Promise<PdfDoc> {
  const pdfjs = await load();
  /* pdf.js transfers the buffer to its worker; hand it a copy so the shared
     byte cache keeps its own. */
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    disableAutoFetch: true,
    useSystemFonts: true,
    ...(password ? { password } : {}),
  });
  return task.promise;
}

/**
 * Draw one page into `canvas` at `scale` CSS pixels per PDF point, sharp on
 * a high-density screen. Returns the CSS size drawn.
 */
export async function drawPage(
  doc: PdfDoc,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale: number,
): Promise<{ width: number; height: number }> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This window cannot draw.');
  await page.render({
    canvasContext: ctx,
    canvas,
    viewport,
    transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
  }).promise;
  return { width: viewport.width, height: viewport.height };
}

/** The width of page 1 in PDF points, for fitting it to a box. */
export async function pageWidth(doc: PdfDoc, pageNumber = 1): Promise<number> {
  const page = await doc.getPage(pageNumber);
  return page.getViewport({ scale: 1 }).width;
}
