import { describe, expect, it } from 'vitest';
import { CODE_EXTENSIONS, FORMATS, blobTypeFor, codeLanguageFor, previewKindFor, resolveFormat } from './formats.js';

/*
 * "Lobstack previews 20+ file formats" is a sentence people will repeat, so
 * it is counted here rather than asserted in a README.
 */
describe('the format table', () => {
  it('previews more than twenty file formats', () => {
    expect(FORMATS.length).toBeGreaterThanOrEqual(20);
    /* Honest counting: collapse every raster image, every audio format and
       every video format into one entry each, and it is still twenty-plus. */
    const families = new Set(
      FORMATS.map((f) => (f.kind === 'image' || f.kind === 'audio' || f.kind === 'video' ? f.kind : f.id)),
    );
    expect(families.size).toBeGreaterThanOrEqual(20);
    /* And more than fifteen distinct renderers behind them. */
    expect(new Set(FORMATS.map((f) => f.kind)).size).toBeGreaterThanOrEqual(15);
  });

  it('lists every format a bot is expected to hand over', () => {
    const ids = FORMATS.map((f) => f.id);
    for (const id of [
      'pdf', 'docx', 'xlsx', 'pptx', 'markdown', 'html', 'ipynb', 'text', 'log', 'csv', 'tsv', 'json', 'jsonl',
      'yaml', 'toml', 'xml', 'ini', 'env', 'ics', 'diff', 'png', 'jpeg', 'gif', 'webp', 'svg', 'mermaid',
      'mp3', 'wav', 'mp4', 'webm', 'zip',
    ]) {
      expect(ids, id).toContain(id);
    }
  });

  it('resolves every listed extension to its own row', () => {
    for (const f of FORMATS) {
      for (const ext of f.extensions) {
        expect(previewKindFor('application/octet-stream', `file.${ext}`), ext).toBe(f.kind);
        expect(resolveFormat('', `DIR/Upper.${ext.toUpperCase()}`)?.format?.id, ext).toBe(f.id);
      }
    }
  });

  it('resolves every listed media type when the name says nothing', () => {
    for (const f of FORMATS) {
      for (const t of f.mediaTypes) {
        const kind = previewKindFor(`${t}; charset=utf-8`, 'noextension');
        /* A few media types are shared (audio/webm is a WebM video row). */
        expect(kind, t).not.toBeNull();
      }
    }
  });

  it('resolves every source-file extension to code with a language', () => {
    for (const [ext, lang] of Object.entries(CODE_EXTENSIONS)) {
      const r = resolveFormat('text/plain', `main.${ext}`);
      expect(r?.kind, ext).toBe('code');
      expect(r?.language, ext).toBe(lang);
    }
    expect(codeLanguageFor('Dockerfile')).toBe('dockerfile');
    expect(codeLanguageFor('Makefile')).toBe('makefile');
    expect(resolveFormat('', 'Dockerfile')?.kind).toBe('code');
    expect(resolveFormat('', '.env')?.format?.id).toBe('env');
  });

  it('lets the name win over a guessed media type', () => {
    /* A notebook arrives as JSON, a Mermaid file as text, a CSV as octet-stream. */
    expect(previewKindFor('application/json', 'analysis.ipynb')).toBe('notebook');
    expect(previewKindFor('text/plain', 'flow.mmd')).toBe('mermaid');
    expect(previewKindFor('application/octet-stream', 'rows.csv')).toBe('csv');
    expect(previewKindFor('text/plain', 'app.tsx')).toBe('code');
  });

  it('types blobs only for things a browser plays or paints, never documents', () => {
    expect(blobTypeFor('audio/mpeg', 'a.mp3')).toBe('audio/mpeg');
    expect(blobTypeFor('application/octet-stream', 'a.mp3')).toBe('audio/mpeg');
    expect(blobTypeFor('video/webm', 'a.webm')).toBe('video/webm');
    expect(blobTypeFor('image/png', 'a.png')).toBe('image/png');
    for (const [t, n] of [
      ['text/html', 'a.html'],
      ['image/svg+xml', 'a.svg'],
      ['application/xhtml+xml', 'a.xhtml'],
      ['text/xml', 'a.xml'],
      ['application/pdf', 'a.pdf'],
      /* A lying name cannot talk a document type into a blob. */
      ['text/html', 'a.png'],
    ] as const) {
      const out = blobTypeFor(t, n);
      expect(out, `${t} ${n}`).not.toMatch(/html|svg|xml/);
    }
  });
});
