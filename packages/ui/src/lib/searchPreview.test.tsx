import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HIT_CLOSE, HIT_OPEN } from '@harness/core';
import { previewText, searchPreview, stripMarkdown } from './searchPreview.js';
import { messageEntries } from '../components/CommandPalette.js';
import { Actions } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';

const hit = (w: string): string => `${HIT_OPEN}${w}${HIT_CLOSE}`;

describe('search previews are words only (UX 17)', () => {
  it('strips Markdown: emphasis, headings, lists, links, images, quotes and tables', () => {
    expect(stripMarkdown('## Plan\n- **Send** the [summary](https://x.example) to _Priya_')).toBe('Plan Send the summary to Priya');
    expect(stripMarkdown('![chart](a.png) | Q3 | $1.84 |')).toBe('chart Q3 $1.84');
    expect(stripMarkdown('> quoted line')).toBe('quoted line');
  });

  it('strips code: fences with their language, and inline backticks', () => {
    expect(stripMarkdown('run `npm test` then ```ts\nconst a = 1;\n```')).toBe('run npm test then const a = 1;');
  });

  it('strips math, but keeps a price', () => {
    expect(stripMarkdown('the rate is $\\frac{3}{4}$ and = 112\\%$. It cost $5')).toBe('the rate is 34 and = 112%. It cost $5');
  });

  it('strips mermaid: the fence, the diagram kind, arrows and node shapes, keeping the labels', () => {
    const out = stripMarkdown('```mermaid flowchart LR L[Ledger export] --> R{Reconciled?}');
    expect(out).toBe('Ledger export Reconciled?');
    expect(stripMarkdown('```mermaid flowchart LR L[Ledger export] --> R{Reconciled?} R -- yes --> B[Board pack] R -- no --> F[F')).toBe(
      'Ledger export Reconciled? yes Board pack no',
    );
    // Outside a diagram, "timeline" is a word and reply.status() is code, not a node.
    expect(stripMarkdown('the timeline for reply.status()')).toBe('the timeline for reply.status()');
  });

  it('strips callouts', () => {
    expect(stripMarkdown('> [!WARNING] Payouts are late')).toBe('Payouts are late');
  });
});

describe('the match is in view and bold (UX 17)', () => {
  it('starts a few words before the first match, with "…" where words were cut', () => {
    const long = `${'word '.repeat(30)}then ${hit('Ledger')} reconciles the payouts`;
    const parts = searchPreview(long);
    expect(parts[0]).toEqual({ text: '…', hit: false });
    const before = previewText(parts).indexOf('Ledger');
    expect(before).toBeGreaterThan(0);
    expect(before).toBeLessThan(40);
    expect(parts.find((p) => p.hit)).toEqual({ text: 'Ledger', hit: true });
  });

  it('keeps the match marked through syntax around it', () => {
    const parts = searchPreview(`**${hit('Ledger')}** export --> done`);
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['Ledger']);
    expect(previewText(parts)).not.toMatch(/\*|-->/);
  });

  it('a message’s own markup is text, never HTML, in the palette row', async () => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    const [entry] = messageEntries(store.getSnapshot(), actions, [
      {
        threadId: 'th_1',
        threadTitle: 'Payouts',
        channelId: 'ch_1',
        botId: 'bot_ledger',
        messageId: 'm_1',
        authorKind: 'human',
        authorId: 'me',
        snippet: `see <img src=x onerror="alert(1)"> and ${hit('<b>ledger</b>')} & "quotes"`,
        at: '2026-11-04T10:00:00.000Z',
        decided: false,
        rank: 1,
      },
    ]);
    const html = renderToStaticMarkup(<span>{entry!.parts!.map((p, k) => (p.hit ? <strong key={k}>{p.text}</strong> : <span key={k}>{p.text}</span>))}</span>);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>');
    expect(html).toContain('<strong>');
    expect(html).toContain('&amp;');
    // And whatever survives as text is escaped, not parsed: "a < b" stays that.
    const lt = searchPreview(`if a <${hit('b')} then <script`);
    const out = renderToStaticMarkup(<span>{lt.map((p, k) => (p.hit ? <strong key={k}>{p.text}</strong> : <span key={k}>{p.text}</span>))}</span>);
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;');
  });
});
