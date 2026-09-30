/**
 * What kind of file this is, and so how the app shows it.
 *
 * ONE TABLE, NOT A CHAIN OF IFS. "Lobstack previews 20+ formats" is a claim
 * somebody will repeat, so it is a list a test can count (formats.test.ts),
 * not a sentence in a README. Each row is a real file format a bot can hand
 * you; `kind` is the renderer that draws it.
 *
 * THE NAME USUALLY WINS OVER THE MEDIA TYPE. The stored type is whatever a
 * browser or a tool guessed -- a notebook arrives as `application/json`, a
 * Mermaid file as `text/plain`, and plenty of things as
 * `application/octet-stream`. The extension is what the bot actually called
 * it, and for a notebook or a diagram it is the only thing that says so. The
 * media type decides only when the name says nothing.
 *
 * AND NOTHING HERE MAKES THE APP'S ORIGIN RENDER A DOCUMENT. HTML goes into a
 * sandboxed frame with no same-origin (components/preview/HtmlFrame.tsx), SVG
 * into an <img> from a sanitised blob (SvgView.tsx), and every other kind is
 * parsed into markup this app builds itself. The rule the server's
 * octet-stream route exists for -- a stored file never chooses how this
 * origin treats it -- still holds.
 */

export type PreviewKind =
  | 'image'
  | 'svg'
  | 'markdown'
  | 'text'
  | 'code'
  | 'json'
  | 'csv'
  | 'html'
  | 'pdf'
  | 'xlsx'
  | 'docx'
  | 'pptx'
  | 'notebook'
  | 'mermaid'
  | 'audio'
  | 'video'
  | 'zip'
  | 'ics';

export interface FileFormat {
  /** Stable id, for tests and for a person reading this table. */
  id: string;
  /** What a person calls it. */
  label: string;
  kind: PreviewKind;
  /** Lower-case, no dot. */
  extensions: string[];
  /** Lower-case media types, without parameters. */
  mediaTypes: string[];
  /** For `kind: 'code'` rows that are data formats: the highlighter language. */
  language?: string;
}

export const FORMATS: FileFormat[] = [
  /* --- documents ------------------------------------------------------- */
  { id: 'pdf', label: 'PDF', kind: 'pdf', extensions: ['pdf'], mediaTypes: ['application/pdf'] },
  {
    id: 'docx',
    label: 'Word document',
    kind: 'docx',
    extensions: ['docx'],
    mediaTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  },
  {
    id: 'xlsx',
    label: 'Excel spreadsheet',
    kind: 'xlsx',
    extensions: ['xlsx', 'xlsm'],
    mediaTypes: [
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel.sheet.macroenabled.12',
    ],
  },
  {
    id: 'pptx',
    label: 'PowerPoint deck',
    kind: 'pptx',
    extensions: ['pptx'],
    mediaTypes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  },
  { id: 'markdown', label: 'Markdown', kind: 'markdown', extensions: ['md', 'markdown', 'mdx'], mediaTypes: ['text/markdown', 'text/x-markdown'] },
  { id: 'html', label: 'Web page', kind: 'html', extensions: ['html', 'htm', 'xhtml'], mediaTypes: ['text/html', 'application/xhtml+xml'] },
  { id: 'ipynb', label: 'Jupyter notebook', kind: 'notebook', extensions: ['ipynb'], mediaTypes: ['application/x-ipynb+json'] },
  { id: 'text', label: 'Plain text', kind: 'text', extensions: ['txt', 'text'], mediaTypes: ['text/plain'] },
  { id: 'log', label: 'Log file', kind: 'text', extensions: ['log', 'out'], mediaTypes: [] },

  /* --- data ------------------------------------------------------------- */
  { id: 'csv', label: 'CSV', kind: 'csv', extensions: ['csv'], mediaTypes: ['text/csv', 'application/csv'] },
  { id: 'tsv', label: 'TSV', kind: 'csv', extensions: ['tsv', 'tab'], mediaTypes: ['text/tab-separated-values'] },
  { id: 'json', label: 'JSON', kind: 'json', extensions: ['json', 'geojson', 'webmanifest'], mediaTypes: ['application/json', 'text/json', 'application/geo+json'] },
  { id: 'jsonl', label: 'JSON Lines', kind: 'code', language: 'json', extensions: ['jsonl', 'ndjson'], mediaTypes: ['application/x-ndjson', 'application/jsonl'] },
  { id: 'yaml', label: 'YAML', kind: 'code', language: 'yaml', extensions: ['yaml', 'yml'], mediaTypes: ['application/yaml', 'application/x-yaml', 'text/yaml', 'text/x-yaml'] },
  { id: 'toml', label: 'TOML', kind: 'code', language: 'ini', extensions: ['toml'], mediaTypes: ['application/toml'] },
  { id: 'xml', label: 'XML', kind: 'code', language: 'xml', extensions: ['xml', 'plist', 'rss', 'atom', 'xsd', 'xsl'], mediaTypes: ['application/xml', 'text/xml', 'application/rss+xml', 'application/atom+xml'] },
  { id: 'ini', label: 'INI / config', kind: 'code', language: 'ini', extensions: ['ini', 'cfg', 'conf', 'properties', 'editorconfig'], mediaTypes: [] },
  { id: 'env', label: '.env file', kind: 'code', language: 'bash', extensions: ['env'], mediaTypes: [] },
  { id: 'ics', label: 'Calendar (ICS)', kind: 'ics', extensions: ['ics', 'ical', 'ifb'], mediaTypes: ['text/calendar'] },
  { id: 'diff', label: 'Diff / patch', kind: 'code', language: 'diff', extensions: ['diff', 'patch'], mediaTypes: ['text/x-diff', 'text/x-patch'] },

  /* --- images ------------------------------------------------------------ */
  { id: 'png', label: 'PNG image', kind: 'image', extensions: ['png'], mediaTypes: ['image/png'] },
  { id: 'jpeg', label: 'JPEG image', kind: 'image', extensions: ['jpg', 'jpeg'], mediaTypes: ['image/jpeg'] },
  { id: 'gif', label: 'GIF', kind: 'image', extensions: ['gif'], mediaTypes: ['image/gif'] },
  { id: 'webp', label: 'WebP image', kind: 'image', extensions: ['webp'], mediaTypes: ['image/webp'] },
  { id: 'avif', label: 'AVIF image', kind: 'image', extensions: ['avif'], mediaTypes: ['image/avif'] },
  { id: 'bmp', label: 'Bitmap', kind: 'image', extensions: ['bmp'], mediaTypes: ['image/bmp'] },
  { id: 'svg', label: 'SVG', kind: 'svg', extensions: ['svg'], mediaTypes: ['image/svg+xml'] },

  /* --- diagrams -------------------------------------------------------------- */
  { id: 'mermaid', label: 'Mermaid diagram', kind: 'mermaid', extensions: ['mmd', 'mermaid'], mediaTypes: ['text/vnd.mermaid', 'text/x-mermaid'] },

  /* --- audio and video ------------------------------------------------------- */
  { id: 'mp3', label: 'MP3 audio', kind: 'audio', extensions: ['mp3'], mediaTypes: ['audio/mpeg', 'audio/mp3'] },
  { id: 'wav', label: 'WAV audio', kind: 'audio', extensions: ['wav'], mediaTypes: ['audio/wav', 'audio/x-wav', 'audio/wave'] },
  { id: 'ogg', label: 'Ogg audio', kind: 'audio', extensions: ['ogg', 'oga', 'opus'], mediaTypes: ['audio/ogg', 'audio/opus'] },
  { id: 'm4a', label: 'AAC / M4A audio', kind: 'audio', extensions: ['m4a', 'aac'], mediaTypes: ['audio/mp4', 'audio/aac', 'audio/x-m4a'] },
  { id: 'flac', label: 'FLAC audio', kind: 'audio', extensions: ['flac'], mediaTypes: ['audio/flac', 'audio/x-flac'] },
  { id: 'mp4', label: 'MP4 video', kind: 'video', extensions: ['mp4', 'm4v'], mediaTypes: ['video/mp4'] },
  { id: 'webm', label: 'WebM video', kind: 'video', extensions: ['webm'], mediaTypes: ['video/webm', 'audio/webm'] },
  { id: 'mov', label: 'QuickTime video', kind: 'video', extensions: ['mov'], mediaTypes: ['video/quicktime'] },

  /* --- archives -------------------------------------------------------------- */
  { id: 'zip', label: 'ZIP archive', kind: 'zip', extensions: ['zip'], mediaTypes: ['application/zip', 'application/x-zip-compressed'] },
];

/**
 * Source files, by extension, and the highlighter language each one uses.
 * Every value here is registered in `highlightLanguages.ts`; a test holds the
 * two together so an extension can never point at a language nobody loaded.
 */
export const CODE_EXTENSIONS: Record<string, string> = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  pyw: 'python',
  rb: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  cs: 'csharp',
  php: 'php',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  fish: 'bash',
  ps1: 'powershell',
  psm1: 'powershell',
  sql: 'sql',
  css: 'css',
  scss: 'scss',
  less: 'less',
  lua: 'lua',
  r: 'r',
  dart: 'dart',
  scala: 'scala',
  pl: 'perl',
  pm: 'perl',
  ex: 'elixir',
  exs: 'elixir',
  hs: 'haskell',
  graphql: 'graphql',
  gql: 'graphql',
  proto: 'protobuf',
  m: 'objectivec',
  mm: 'objectivec',
  vue: 'xml',
  svelte: 'xml',
};

/** Files known by their whole name rather than an extension. */
const CODE_FILENAMES: Record<string, string> = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  '.gitignore': 'bash',
  '.npmrc': 'ini',
};

export function extensionOf(name: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1) : dot === 0 ? base.slice(1) : '';
}

function baseType(mediaType: string): string {
  return (mediaType.split(';')[0] ?? '').trim().toLowerCase();
}

const BY_EXT = new Map<string, FileFormat>();
const BY_TYPE = new Map<string, FileFormat>();
for (const f of FORMATS) {
  for (const e of f.extensions) BY_EXT.set(e, f);
  for (const t of f.mediaTypes) if (!BY_TYPE.has(t)) BY_TYPE.set(t, f);
}

export interface Resolved {
  kind: PreviewKind;
  /** The format row, when one matched. Source files have none. */
  format?: FileFormat;
  /** The highlighter language, for `kind: 'code'`. */
  language?: string;
}

/**
 * Resolve a file to how it is shown. `null` means the app does not draw it
 * and Open hands it to the operating system.
 */
export function resolveFormat(mediaType: string, name = ''): Resolved | null {
  const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase();
  const ext = extensionOf(name);
  const byName = CODE_FILENAMES[base];
  if (byName) return { kind: 'code', language: byName };
  const byExt = ext ? BY_EXT.get(ext) : undefined;
  if (byExt) return { kind: byExt.kind, format: byExt, ...(byExt.language ? { language: byExt.language } : {}) };
  const lang = ext ? CODE_EXTENSIONS[ext] : undefined;
  if (lang) return { kind: 'code', language: lang };

  const type = baseType(mediaType);
  const byType = BY_TYPE.get(type);
  if (byType) return { kind: byType.kind, format: byType, ...(byType.language ? { language: byType.language } : {}) };
  /* Any other text/* is still text: showing it as text is always safe. */
  if (type.startsWith('text/')) return { kind: 'text' };
  if (/\+json$/.test(type)) return { kind: 'json' };
  if (/\+xml$/.test(type)) return { kind: 'code', language: 'xml' };
  return null;
}

/** The preview kind alone. */
export function previewKindFor(mediaType: string, name = ''): PreviewKind | null {
  return resolveFormat(mediaType, name)?.kind ?? null;
}

/** The highlighter language for a source file, or null. */
export function codeLanguageFor(name: string): string | null {
  const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase();
  return CODE_FILENAMES[base] ?? CODE_EXTENSIONS[extensionOf(name)] ?? null;
}

/**
 * The media type a blob gets, from the format table -- never from the file.
 * Only raster images, audio and video: kinds the browser plays or paints
 * without ever treating the bytes as a document. SVG is not in here; it is
 * sanitised and typed by SvgView on purpose, one place, with a reason.
 */
const PLAYABLE: Partial<Record<PreviewKind, true>> = { image: true, audio: true, video: true };

export function blobTypeFor(mediaType: string, name = ''): string {
  const r = resolveFormat(mediaType, name);
  if (!r || !PLAYABLE[r.kind] || !r.format) return 'application/octet-stream';
  const type = baseType(mediaType);
  return r.format.mediaTypes.includes(type) ? type : (r.format.mediaTypes[0] ?? 'application/octet-stream');
}
