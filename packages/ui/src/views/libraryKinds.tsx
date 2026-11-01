import type { Artifact } from '@harness/core';
import { previewKindFor } from '../lib/preview/formats.js';
import { AppGlyph, CodeGlyph, Film, Folder, Grid, ImageGlyph, Mic, Notebook, Page, SlidesGlyph, WebGlyph, Clock } from '../components/Icon.js';

/**
 * What a file is, in a word a person would use.
 *
 * The Library used to caption its tile with the extension ("MMD", "Page",
 * "PNG") and repeat that word in a chip beside the name, so a design with two
 * pictures said "Image Image" over its own title. One word per row now, from
 * the format table rather than the extension, and never the extension itself:
 * nobody asked an agent for "an MMD". The raw file name is still there in
 * Advanced, for the people who want it.
 */

export type FileKind =
  | 'document'
  | 'pdf'
  | 'image'
  | 'spreadsheet'
  | 'slides'
  | 'webpage'
  | 'app'
  | 'diagram'
  | 'notebook'
  | 'video'
  | 'audio'
  | 'archive'
  | 'calendar'
  | 'code'
  | 'file';

const WORD: Record<FileKind, string> = {
  document: 'Document',
  pdf: 'PDF',
  image: 'Image',
  spreadsheet: 'Spreadsheet',
  slides: 'Slides',
  webpage: 'Web page',
  app: 'App',
  diagram: 'Diagram',
  notebook: 'Notebook',
  video: 'Video',
  audio: 'Audio',
  archive: 'Archive',
  calendar: 'Calendar event',
  code: 'Code',
  file: 'File',
};

export function fileKind(a: Pick<Artifact, 'kind' | 'mediaType' | 'name'>): FileKind {
  if (a.kind === 'app') return 'app';
  switch (previewKindFor(a.mediaType, a.name)) {
    case 'markdown':
    case 'docx':
    case 'text':
      return 'document';
    case 'pdf':
      return 'pdf';
    case 'image':
    case 'svg':
      return 'image';
    case 'csv':
    case 'xlsx':
      return 'spreadsheet';
    case 'pptx':
      return 'slides';
    case 'html':
      return 'webpage';
    case 'mermaid':
      return 'diagram';
    case 'notebook':
      return 'notebook';
    case 'video':
      return 'video';
    case 'audio':
      return 'audio';
    case 'zip':
      return 'archive';
    case 'ics':
      return 'calendar';
    case 'code':
    case 'json':
      return 'code';
    default:
      return 'file';
  }
}

export function kindWord(kind: FileKind): string {
  return WORD[kind];
}

/**
 * The same deliverable in another format, named by format: "Word" beside a
 * page, "PDF", "Image". Where one name would repeat -- a design's two
 * pictures -- they are numbered rather than shown twice.
 */
export function exportLabels(exports: Array<Pick<Artifact, 'kind' | 'mediaType' | 'name'>>): string[] {
  const words = exports.map((x) => {
    if (/wordprocessingml/.test(x.mediaType) || /\.docx$/i.test(x.name)) return 'Word';
    return kindWord(fileKind(x));
  });
  const total = new Map<string, number>();
  for (const w of words) total.set(w, (total.get(w) ?? 0) + 1);
  const seen = new Map<string, number>();
  return words.map((w) => {
    if ((total.get(w) ?? 0) < 2) return w;
    const n = (seen.get(w) ?? 0) + 1;
    seen.set(w, n);
    return `${w} ${n}`;
  });
}

/**
 * A name for a file that has no title: `nex-learned-router-architecture.mmd`
 * reads as "Nex learned router architecture".
 */
export function plainName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base ? base.charAt(0).toLocaleUpperCase() + base.slice(1) : name;
}

/** A diagram: three nodes and the lines between them. Icon.tsx has none. */
function DiagramGlyph({ size = 16 }: { size?: number }): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true" focusable="false">
      <rect x="5.5" y="1.75" width="5" height="3.5" rx="1" />
      <rect x="1.75" y="10.75" width="5" height="3.5" rx="1" />
      <rect x="9.25" y="10.75" width="5" height="3.5" rx="1" />
      <path d="M8 5.25V8M4.25 10.75V8h7.5v2.75" strokeLinejoin="round" />
    </svg>
  );
}

/** A PDF: a page with its corner turned and a solid band. */
function PdfGlyph({ size = 16 }: { size?: number }): JSX.Element {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true" focusable="false">
      <path d="M3.25 1.75h6l3.5 3.5v9h-9.5z" strokeLinejoin="round" />
      <path d="M9.25 1.75v3.5h3.5" strokeLinejoin="round" />
      <rect x="1.75" y="8" width="8.5" height="4" rx="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function KindGlyph({ kind, size = 18 }: { kind: FileKind; size?: number }): JSX.Element {
  switch (kind) {
    case 'pdf':
      return <PdfGlyph size={size} />;
    case 'image':
      return <ImageGlyph size={size} />;
    case 'spreadsheet':
      return <Grid size={size} />;
    case 'slides':
      return <SlidesGlyph size={size} />;
    case 'webpage':
      return <WebGlyph size={size} />;
    case 'app':
      return <AppGlyph size={size} />;
    case 'diagram':
      return <DiagramGlyph size={size} />;
    case 'notebook':
      return <Notebook size={size} />;
    case 'video':
      return <Film size={size} />;
    case 'audio':
      return <Mic size={size} />;
    case 'archive':
      return <Folder size={size} />;
    case 'calendar':
      return <Clock size={size} />;
    case 'code':
      return <CodeGlyph size={size} />;
    default:
      return <Page size={size} />;
  }
}
