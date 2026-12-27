import { useEffect, useState } from 'react';
import { useActions } from '../../../state/app.js';
import { renderMarkdown } from '../../../lib/markdown.js';
import { openPdf, type PdfDoc } from '../../../lib/preview/pdf.js';
import { isDisk, type DiskFile, type KeptFile } from '../../openFile.js';
import { G, p } from '../../p.js';
import { SlideArt } from './art.js';
import { readFile } from './bytes.js';
import { ICON_OF, kindOfFile } from './look.js';
import { readInside, type Inside } from './read.js';

/** The top of a file's details: what is really in it, small. */
const LOOK = 24 * 1024 * 1024;

export function Preview({ file }: { file: DiskFile | KeptFile }): JSX.Element {
  const actions = useActions();
  const kind = kindOfFile(file.name, isDisk(file) ? '' : file.mediaType);
  const key = isDisk(file) ? `${file.path}\0${file.modifiedAt}` : file.sha256;
  const [got, setGot] = useState<{ key: string; it: Inside; pdf?: string } | null>(null);
  useEffect(() => {
    if (kind === 'odd' || kind === 'program' || kind === 'zip' || kind === 'audio' || kind === 'mail') return undefined;
    let live = true;
    let url: string | null = null;
    const start = setTimeout(async () => {
      try {
        const { bytes } = await readFile(actions, file, { most: LOOK, live: () => live });
        if (!live) return;
        const it = await readInside(kind, file.name, bytes, isDisk(file) ? '' : file.mediaType);
        if (it.t === 'url') url = it.url;
        const pdf = it.t === 'pdf' ? await firstPage(it.bytes) : undefined;
        if (live) setGot({ key, it, ...(pdf ? { pdf } : {}) });
        else if (url) URL.revokeObjectURL(url);
      } catch {
        // Too big, locked or gone: its picture says enough here. Opening it says why.
      }
    }, 90);
    return () => {
      live = false;
      clearTimeout(start);
      if (url) URL.revokeObjectURL(url);
    };
    // The file is its path and its date.
  }, [actions, key, kind]);

  const it = got?.key === key ? got.it : null;
  const page = (html: string): JSX.Element => (
    <div className={p('fp-pg')}>
      <div className={p('fp-z')}>
        <div className={p('vp-page vp-md')} dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
  const picture = (el: JSX.Element): JSX.Element => <div className={p('fthumb fp-im')}>{el}</div>;
  if (it?.t === 'url' && kind === 'img') return picture(<img src={it.url} alt="" />);
  if (it?.t === 'url')
    return picture(
      <>
        <video src={`${it.url}#t=1`} preload="metadata" muted playsInline />
        <i className={p('fp-play')}>
          <G d="M8 5v14l11-7z" s={20} />
        </i>
      </>,
    );
  if (got?.key === key && got.pdf) return picture(<img src={got.pdf} alt="" />);
  if (it?.t === 'sheets' && it.sheets[0]) {
    const rows = it.sheets[0].rows.slice(0, 7);
    const n = Math.min(3, it.sheets[0].width);
    return (
      <div className={p('fsheet')}>
        {rows.map((r, i) => (
          <div key={i} className={p(i === 0 && 'h')} style={{ gridTemplateColumns: `repeat(${n},minmax(0,1fr))` }}>
            {Array.from({ length: n }, (_, c) => (
              <span key={c} className={p('clip')}>
                {r[c]?.text ?? ''}
              </span>
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (it?.t === 'deck' && it.deck.slides[0]) return picture(<SlideArt deck={it.deck} at={0} />);
  if (it?.t === 'html') return page(it.html);
  if (it?.t === 'text') return kind === 'txt' ? page(renderMarkdown(it.text.slice(0, 1500))) : (
    <div className={p('fp-pg')}>
      <div className={p('fp-z')}>
        <div className={p('vp-page vp-md')}>
          <pre>{it.text.slice(0, 1200)}</pre>
        </div>
      </div>
    </div>
  );
  return (
    <div className={p('fthumb')}>
      <G i={ICON_OF[kind]} s={44} w={1.2} c="var(--t3)" />
    </div>
  );
}

async function firstPage(bytes: Uint8Array): Promise<string | undefined> {
  let doc: PdfDoc | null = null;
  try {
    doc = await openPdf(bytes);
    const { drawPage } = await import('../../../lib/preview/pdf.js');
    const canvas = document.createElement('canvas');
    const w = (await doc.getPage(1)).getViewport({ scale: 1 }).width;
    await drawPage(doc, 1, canvas, 560 / w / Math.min(globalThis.devicePixelRatio || 1, 2));
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    return undefined;
  } finally {
    void doc?.loadingTask.destroy();
  }
}
