import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ArtifactViewer } from '../components/ArtifactViewer.js';
import { Library, LibraryRows, entryTarget } from './Library.js';

async function setup() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const wrap = (el: JSX.Element): string =>
    renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
  return { transport, wrap };
}

describe('the library', () => {
  it('lists documents newest first, one row per name with its versions behind it', async () => {
    const { transport, wrap } = await setup();
    const docs = await transport.request('artifact.list', { kind: 'documents' });
    const html = wrap(<LibraryRows entries={docs} onOpen={() => undefined} />);
    expect(html.match(/>Morning inbox digest</g)?.length).toBe(1);
    expect(html).toContain('3 versions');
    // Newest first: the brief (47 min ago) before the digest (7 hours ago).
    expect(html.indexOf('Fastify 5 upgrade')).toBeLessThan(html.indexOf('Morning inbox digest'));
    // A CSV is a file, not a document.
    expect(html).not.toContain('unmatched-transfers.csv');
  });

  it('keeps other files apart from documents', async () => {
    const { transport } = await setup();
    const files = await transport.request('artifact.list', { kind: 'files' });
    // The board pack's two designs are web pages: files, not documents. The
    // launch card's three options are one series, so it is listed once.
    expect(files.map((e) => e.artifact.name)).toEqual([
      'launch-card.html',
      'q3-in-numbers.html',
      'revenue-by-region.png',
      'q3-review.pptx',
      'forecast-2027.xlsx',
      'release-flow.mmd',
      'unmatched-transfers.csv',
    ]);
  });

  it('opens a document with a menu of its earlier versions', async () => {
    const { transport, wrap } = await setup();
    const docs = await transport.request('artifact.list', { kind: 'documents' });
    const digest = docs.find((d) => d.artifact.name === 'morning-digest.md')!;
    const html = wrap(<ArtifactViewer target={entryTarget(digest)} onClose={() => undefined} />);
    expect(html).toContain('aria-label="Version"');
    expect(html).toContain('Latest');
    const single = docs.find((d) => d.versions.length === 0)!;
    expect(wrap(<ArtifactViewer target={entryTarget(single)} onClose={() => undefined} />)).not.toContain(
      'aria-label="Version"',
    );
  });

  it('renders its filters before anything loads', async () => {
    const { wrap } = await setup();
    const html = wrap(<Library />);
    expect(html).toContain('Documents');
    expect(html).toContain('Search the library');
  });

  it('names each file in a plain word, once, and never draws a chip over the title', async () => {
    const { transport, wrap } = await setup();
    for (const kind of ['documents', 'all'] as const) {
      const list = await transport.request('artifact.list', { kind });
      const html = wrap(<LibraryRows entries={list} onOpen={() => undefined} />);
      // The reconciliation's Word and PDF copies are its other formats, not rows.
      expect(html.match(/September payout reconciliation</g)?.length, kind).toBe(1);
      expect(html, kind).toContain('Also as');
      expect(html, kind).toContain('>Word<');
    }
    const all = await transport.request('artifact.list', { kind: 'all' });
    const html = wrap(<LibraryRows entries={all} onOpen={() => undefined} />);
    expect(html).toContain('>Diagram<');
    expect(html).toContain('>Spreadsheet<');
    expect(html).toContain('>Slides<');
    expect(html).not.toContain('>MMD<');
    expect(html).not.toContain('Image Image');
  });
});
