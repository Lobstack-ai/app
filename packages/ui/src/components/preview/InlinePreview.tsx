import { useRef, type ReactNode } from 'react';
import type { Artifact } from '@harness/core';
import { decodeText } from '../../lib/attachmentUrl.js';
import { resolveFormat, type PreviewKind } from '../../lib/preview/formats.js';
import { CodeView } from './CodeView.js';
import { CsvView } from './CsvView.js';
import { HtmlFrame } from './HtmlFrame.js';
import { MediaView } from './MediaView.js';
import { MermaidView } from './MermaidView.js';
import { PdfThumb } from './PdfThumb.js';
import { SvgView } from './SvgView.js';
import { useFileData, useSeen } from './hooks.js';

/**
 * A look at a file without opening it: the thread's inline preview.
 *
 * Only for kinds where a glance is worth something -- a picture, the first
 * page of a PDF, the top of a table or a file of code, a web page as a
 * thumbnail, something to press play on. Everything else stays a chip. The
 * bytes are fetched when the card scrolls near, not when the thread opens,
 * and each kind has a size above which the card is not worth the download.
 */
const INLINE_LIMIT: Partial<Record<PreviewKind, number>> = {
  image: 15_000_000,
  svg: 2_000_000,
  csv: 4_000_000,
  code: 1_000_000,
  json: 1_000_000,
  mermaid: 200_000,
  pdf: 25_000_000,
  html: 2_000_000,
  audio: 60_000_000,
  video: 60_000_000,
};

export function inlineKind(a: Pick<Artifact, 'mediaType' | 'name' | 'bytes'>): PreviewKind | null {
  const kind = resolveFormat(a.mediaType, a.name)?.kind ?? null;
  if (!kind) return null;
  const limit = INLINE_LIMIT[kind];
  return limit !== undefined && a.bytes <= limit ? kind : null;
}

/** Media players take clicks of their own; every other preview opens the viewer. */
export function isInteractive(kind: PreviewKind): boolean {
  return kind === 'audio' || kind === 'video';
}

export function InlinePreview({ artifact, kind }: { artifact: Artifact; kind: PreviewKind }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box);
  const textual = kind === 'svg' || kind === 'csv' || kind === 'code' || kind === 'json' || kind === 'mermaid' || kind === 'html';
  const text = useFileData(artifact.sha256, (b) => decodeText(b, kind === 'csv' ? 4_000_000 : 400_000), seen && textual);
  const pdf = useFileData(artifact.sha256, (b) => b, seen && kind === 'pdf');
  const language = resolveFormat(artifact.mediaType, artifact.name)?.language ?? (kind === 'json' ? 'json' : null);

  let inner: ReactNode = null;
  const t = text.value;
  if (text.error || pdf.error) inner = <span className="inline-prev__fail">Preview unavailable</span>;
  else if (kind === 'image' || kind === 'audio' || kind === 'video') {
    inner = (
      <MediaView sha256={artifact.sha256} mediaType={artifact.mediaType} name={artifact.name} kind={kind} enabled={seen} compact />
    );
  } else if (kind === 'pdf') inner = <PdfThumb bytes={pdf.value} />;
  else if (t === null) inner = <span className="inline-prev__wait" aria-hidden="true" />;
  else if (kind === 'svg') inner = <SvgView text={t} alt={artifact.title || artifact.name} compact />;
  else if (kind === 'csv') inner = <CsvView text={t} name={artifact.name} compact maxRows={6} />;
  else if (kind === 'html') inner = <HtmlFrame text={t} sha256={artifact.sha256} title={artifact.title || artifact.name} compact />;
  else if (kind === 'mermaid') inner = <MermaidView text={t} source={false} compact />;
  else inner = <CodeView text={t} language={language} maxLines={12} compact />;

  return (
    <div ref={box} className={`inline-prev inline-prev--${kind}`}>
      {inner}
    </div>
  );
}
