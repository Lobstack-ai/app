import { attachmentBytes, loadAttachmentUrl } from '../attachmentUrl.js';

/**
 * Draw what `renderMarkdown` left as placeholders: maths, Mermaid diagrams
 * and pictures that are files in this thread.
 *
 * Every source is read from an element's `textContent` -- the browser's
 * decoding of the escaped text the renderer wrote -- and every result is
 * built by a library into an element this function owns. Idempotent: an
 * element that has been drawn is marked and skipped, so calling this after
 * every render of a streaming message costs a query and nothing else.
 *
 * Returns a cleanup that revokes the object URLs it made.
 */
export function enhance(root: HTMLElement | null): { done: Promise<void>; cleanup: () => void } {
  const urls: string[] = [];
  let live = true;
  const work: Array<Promise<void>> = [];
  if (!root) return { done: Promise.resolve(), cleanup: () => undefined };

  const maths = root.querySelectorAll<HTMLElement>('.md-math:not([data-state])');
  if (maths.length) {
    work.push(
      import('./math.js').then(async ({ renderMath }) => {
        for (const el of maths) {
          if (!live || el.dataset.state) continue;
          el.dataset.state = 'drawn';
          try {
            await renderMath(el);
          } catch {
            el.dataset.state = 'failed';
          }
        }
      }),
    );
  }

  const diagrams = root.querySelectorAll<HTMLElement>('pre.md-mermaid:not([data-state])');
  if (diagrams.length) {
    work.push(
      import('./mermaid.js').then(async ({ renderMermaid }) => {
        for (const pre of diagrams) {
          if (!live || pre.dataset.state) continue;
          pre.dataset.state = 'drawing';
          const holder = pre.closest('.md-diagram');
          try {
            const svg = await renderMermaid(pre.textContent ?? '');
            if (!live) return;
            const figure = document.createElement('div');
            figure.className = 'md-diagram__figure';
            figure.innerHTML = svg;
            holder?.prepend(figure);
            holder?.setAttribute('data-drawn', '');
            pre.dataset.state = 'drawn';
          } catch {
            /* Not valid Mermaid: the source stays, which is what the model wrote. */
            pre.dataset.state = 'failed';
            holder?.setAttribute('data-failed', '');
          }
        }
      }),
    );
  }

  for (const img of root.querySelectorAll<HTMLImageElement>('img.md-img[data-att]:not([data-state])')) {
    const sha = img.dataset.att ?? '';
    if (!/^[0-9a-f]{64}$/.test(sha)) continue;
    img.dataset.state = 'loading';
    const type = img.dataset.type ?? '';
    /* An SVG goes the one way SVG is ever shown here: sanitised, into an <img>. */
    const load =
      type === 'image/svg+xml'
        ? Promise.all([attachmentBytes(sha), import('./svg.js')]).then(([bytes, svg]) =>
            svg.svgImageUrl(new TextDecoder().decode(bytes)),
          )
        : loadAttachmentUrl(sha, type);
    work.push(
      load.then(
        (url) => {
          if (!live) {
            URL.revokeObjectURL(url);
            return;
          }
          urls.push(url);
          img.src = url;
          img.dataset.state = 'drawn';
        },
        () => {
          img.dataset.state = 'failed';
        },
      ),
    );
  }

  return {
    done: Promise.allSettled(work).then(() => undefined),
    cleanup: () => {
      live = false;
      for (const u of urls) URL.revokeObjectURL(u);
    },
  };
}

/** True when there is anything in `html` for `enhance` to do. */
export function needsEnhance(html: string): boolean {
  return html.includes('md-math') || html.includes('md-mermaid') || html.includes('data-att=');
}
