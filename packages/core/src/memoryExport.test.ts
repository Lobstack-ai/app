import { describe, expect, it } from 'vitest';
import {
  buildMemoryExport,
  headingText,
  isStarterKnowledgeLine,
  memoryBucket,
  memoryDisplay,
  memoryText,
  shortenAtBoundary,
  stripStarterKnowledge,
  tidyBlankLines,
  tidyEpisodeText,
  type MemoryExportFile,
} from './memoryExport.js';
import type { MemoryItem } from './memory.js';

/*
 * A small workspace with every kind of thing the old export got wrong: the
 * starter guidance in the knowledge, a past job cut mid-word, an
 * "[unverified]" marker, a pinned line, a heading, a forgotten item.
 */

let n = 0;
function item(over: Partial<MemoryItem> & Pick<MemoryItem, 'scope' | 'scopeId' | 'text'>): MemoryItem {
  n += 1;
  return {
    id: `mem_${String(n).padStart(2, '0')}`,
    kind: 'fact',
    pinned: /\[pin\]/i.test(over.text),
    source: 'edit',
    sourceRef: null,
    ord: n,
    createdBy: { kind: 'person', id: 'owner' },
    createdAt: '2026-10-15T15:00:00.000Z',
    updatedAt: '2026-10-15T15:00:00.000Z',
    expiresAt: null,
    forgottenAt: null,
    lastUsedAt: null,
    useCount: 0,
    ...over,
  };
}

/* What builds before 0.11.29 stored: the summary cut at exactly 400 characters, wherever that fell. */
const CUT_EPISODE = (
  'Asked for a rebuild of the brochure using the studio’s real branding and the new entity name. Built v3 (12 pages, PDF) in the strict ' +
  'black-and-white theme with no accent colour, updated the entity name on the cover, team and closing pages, reworded the headings and the ' +
  'body text from the website, checked every page against the brand sheet, and saved the entire set to the shared folder for review by the team.'
).slice(0, 400);

function fixture(): MemoryItem[] {
  n = 0;
  return [
    item({ scope: 'user', scopeId: 'me', kind: 'preference', text: 'Prefers short answers with the decision first', pinned: true }),
    item({ scope: 'user', scopeId: 'me', kind: 'preference', text: 'Based in Lisbon' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: '# Workspace knowledge' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: 'Anything written here is read by every bot on every task. Use it for the facts' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: 'Keep it short. This text is prepended to every request, so it is the one piece of' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: 'context you pay for continuously.' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: '## Customers' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: '- [pin] Northwind Studio Ltd. is the legal entity; use it on invoices.' }),
    item({ scope: 'workspace', scopeId: 'ws_1', text: '- Clients are small architecture firms in Portugal and Spain.', useCount: 3 }),
    item({ scope: 'bot', scopeId: 'bot_writer', kind: 'lesson', text: '- Lead with the number, then the reason.', useCount: 12 }),
    item({ scope: 'bot', scopeId: 'bot_writer', kind: 'preference', text: '- [pin] Brochures are black and white, no accent colour.' }),
    item({ scope: 'bot', scopeId: 'bot_writer', kind: 'episode', text: CUT_EPISODE, createdAt: '2026-11-17T10:00:00.000Z', createdBy: { kind: 'bot', id: 'bot_writer' } }),
    item({
      scope: 'bot',
      scopeId: 'bot_writer',
      kind: 'episode',
      text: '[unverified] Asked for three short posts explaining what the studio does. Drafted them from the site and posted them as a document.',
      createdAt: '2026-11-20T10:00:00.000Z',
      createdBy: { kind: 'bot', id: 'bot_writer' },
    }),
    item({ scope: 'bot', scopeId: 'bot_books', kind: 'decision', text: '- We decided to invoice on the 1st of each month', useCount: 1 }),
    item({ scope: 'bot', scopeId: 'bot_books', text: '- An old note', forgottenAt: '2026-11-01T00:00:00.000Z' }),
    item({ scope: 'client', scopeId: 'casa-azul', kind: 'preference', text: 'Casa Azul wants every quote in euros, VAT shown separately.' }),
  ];
}

const names: Record<string, string> = { bot_writer: 'Writer', bot_books: 'Bookkeeper' };

function exportOf(items = fixture()) {
  return buildMemoryExport({
    workspaceName: 'Northwind Studio',
    exportedAt: '2026-12-09T09:30:00.000Z',
    items,
    botName: (id) => names[id],
  });
}

describe('the memory export', () => {
  it('reads as a document: title, date, how to read it, a section per bucket and per agent', async () => {
    await expect(exportOf().markdown).toMatchFileSnapshot('./__fixtures__/memory-export.md');
  });

  it('never exports the starter guidance, internal markers or a word cut in half', () => {
    const md = exportOf().markdown;
    expect(md).not.toMatch(/Anything written here|Keep it short|prepended to every request/);
    expect(md).not.toContain('[unverified]');
    expect(md).not.toContain('[pin]');
    expect(md).not.toMatch(/review b\b/); // the word the old cap split
    expect(md).toContain('not yet confirmed');
    expect(md).not.toContain('An old note'); // forgotten
    expect(md).toContain('### Customers'); // the person's own heading, one level down
  });

  it('says what it holds when there is nothing', () => {
    const out = exportOf([]);
    expect(out.count).toBe(0);
    expect(out.markdown).toContain('Nothing remembered yet.');
  });

  it('writes a .json backup with every listed item, markers kept, agents by name', () => {
    const out = exportOf();
    const file = JSON.parse(out.json) as MemoryExportFile;
    expect(file).toMatchObject({ format: 'lobstack-memory', version: 1, workspace: 'Northwind Studio' });
    expect(file.items).toHaveLength(out.count);
    expect(out.count).toBe(10); // 16 less 4 starter lines, 1 heading of the person's, 1 forgotten
    expect(file.items.find((i) => i.text.includes('accent colour'))).toMatchObject({ scope: 'bot', bot: 'Writer', pinned: true, kind: 'preference' });
    expect(file.items.find((i) => i.scope === 'client')).toMatchObject({ client: 'casa-azul' });
    expect(file.items.some((i) => i.text.startsWith('[unverified]'))).toBe(true);
    expect(file.items.some((i) => isStarterKnowledgeLine(i.text))).toBe(false);
  });
});

describe('an item in words', () => {
  it('drops bullets and markers in either order', () => {
    expect(memoryText('- [pin] [unverified] Ships on Thursdays')).toEqual({ text: 'Ships on Thursdays', pinned: true, unverified: true });
    expect(memoryText('[unverified] Seen on a page')).toEqual({ text: 'Seen on a page', pinned: false, unverified: true });
  });

  it('tidies a past job an earlier build cut mid-word, and leaves a whole one alone', () => {
    expect(tidyEpisodeText(CUT_EPISODE)).not.toMatch(/review b$/);
    expect(tidyEpisodeText(CUT_EPISODE)).toMatch(/(\.|…)$/);
    expect(tidyEpisodeText('Wrote the report.')).toBe('Wrote the report.');
    expect(tidyEpisodeText('Wrote the report')).toBe('Wrote the report'); // short: not a cut
    expect(memoryDisplay({ text: CUT_EPISODE, kind: 'fact', pinned: false }).text).toBe(CUT_EPISODE); // only past jobs
  });

  it('shortens at a sentence, or at a word with an ellipsis, never inside a word', () => {
    expect(shortenAtBoundary('One. Two three four.', 100)).toBe('One. Two three four.');
    expect(shortenAtBoundary('First sentence here. Second sentence that runs on', 30)).toBe('First sentence here.');
    const cut = shortenAtBoundary('a'.repeat(5) + ' word '.repeat(20), 40);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(41);
    expect(cut).not.toMatch(/\bwor…$/);
  });

  it('puts each item in one plain bucket', () => {
    expect(memoryBucket({ scope: 'bot', kind: 'episode' })).toBe('done');
    expect(memoryBucket({ scope: 'bot', kind: 'lesson' })).toBe('knows');
    expect(memoryBucket({ scope: 'workspace', kind: 'fact' })).toBe('business');
    expect(memoryBucket({ scope: 'user', kind: 'preference' })).toBe('you');
  });
});

describe('the old starter guidance in the knowledge', () => {
  const starter = [
    '# Workspace knowledge',
    '',
    'Anything written here is read by every agent on every task. Use it for the facts',
    'you would otherwise repeat in each conversation: what the company does, who the',
    'customers are, which systems matter, how you like work reported back.',
    '',
    'Keep it short. This text is prepended to every request, so it is the one piece of',
    'context you pay for continuously.',
  ].join('\n');

  it('comes out, leaving the person’s own lines exactly as written', () => {
    expect(stripStarterKnowledge(`${starter}\n- We invoice monthly.\n- VAT is 23%.`)).toBe('- We invoice monthly.\n- VAT is 23%.');
    expect(stripStarterKnowledge(starter)).toBe('');
    expect(stripStarterKnowledge(starter.replace('every agent', 'every bot'))).toBe('');
  });

  it('is left alone when it is not the starter text', () => {
    const own = '# Workspace knowledge\n- We invoice monthly.';
    expect(stripStarterKnowledge(own)).toBe(own);
    expect(stripStarterKnowledge('')).toBe('');
  });
});

describe('whitespace, without slow regexes', () => {
  it('tidies blank lines and reads headings', () => {
    expect(tidyBlankLines('\n  \nA\n\n\n\nB  \n \n')).toBe('A\n\nB');
    expect(headingText('  ## Customers ')).toBe('Customers');
    expect(headingText('#nope')).toBeNull();
    expect(headingText('####### seven')).toBeNull();
    expect(headingText('- a bullet')).toBeNull();
  });

  it('stays fast on 100k spaces', () => {
    const spaces = ' '.repeat(100_000);
    const nasty = [spaces, `${spaces}\n${spaces}x`, `#${spaces}`, `${spaces}#`, `word${spaces}`, `\n${spaces}\n`.repeat(3)];
    const start = performance.now();
    for (const t of nasty) {
      tidyBlankLines(t);
      headingText(t);
      stripStarterKnowledge(t);
      shortenAtBoundary(t, 400);
      tidyEpisodeText(t);
      memoryText(t);
    }
    const md = buildMemoryExport({
      workspaceName: 'W',
      exportedAt: '2026-12-09T00:00:00.000Z',
      items: nasty.map((text, i) => item({ scope: 'workspace', scopeId: 'ws', text, ord: i })),
      botName: () => undefined,
    }).markdown;
    expect(md.length).toBeGreaterThan(0);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
