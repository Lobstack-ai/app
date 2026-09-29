import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ThreadChanges } from '@harness/core';
import { Actions, RuntimeProvider } from '../state/app.js';
import { Store } from '../state/store.js';
import { FixtureTransport } from '../client/fixtures.js';
import { ChangesPanel, changesSummary } from './ChangesPanel.js';
import { DiffView, splitDiff } from './DiffView.js';

async function render(edit?: (c: ThreadChanges) => ThreadChanges): Promise<string> {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  let changes = (await transport.request('repo.changes', { threadId: 'th_fastify' }))!;
  if (edit) changes = edit(changes);
  return renderToStaticMarkup(
    <RuntimeProvider runtime={{ store, actions, transport }}>
      <ChangesPanel threadId="th_fastify" threadTitle="Bump Fastify" changes={changes} onChanged={() => undefined} onClose={() => undefined} />
    </RuntimeProvider>,
  );
}

describe('the changes panel', () => {
  it('lists every file and draws the diff', async () => {
    const html = await render();
    expect(html).toContain('src/routes/');
    expect(html).toContain('health.ts');
    expect(html).toContain('lob/th_fastify');
    expect(html).toContain('diff__add');
  });

  /*
   * The order is the point: nothing can be pushed until it is committed, and
   * a pull request needs a push. With edits outstanding, commit is the only
   * live button.
   */
  it('asks for a commit before anything can be pushed', async () => {
    const html = await render();
    expect(html).toContain('Commit all');
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(<[^>]+>)*Push branch/);
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(<[^>]+>)*(<svg[\s\S]*?<\/svg>)?Push and open pull request/);
  });

  it('offers the pull request once the branch is committed', async () => {
    const html = await render((c) => ({ ...c, uncommitted: false }));
    expect(html).not.toContain('Commit all');
    expect(html).toMatch(/<button[^>]*class="btn btn--sm"[^>]*>Push branch/);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>(<svg[\s\S]*?<\/svg>)?Push and open pull request/);
  });

  it('says so plainly when a folder has nowhere to push', async () => {
    const html = await render((c) => ({ ...c, kind: 'local', remote: null, uncommitted: false }));
    expect(html).toContain('has no remote called origin');
    expect(html).not.toContain('Open a pull request');
  });

  it('summarises for the header chip, and stays quiet for an untouched branch', async () => {
    const transport = new FixtureTransport();
    const c = (await transport.request('repo.changes', { threadId: 'th_fastify' }))!;
    expect(changesSummary(c)).toBe('3 files +10 −4');
    expect(changesSummary({ ...c, files: [], commits: [] })).toBeNull();
    expect(changesSummary(null)).toBeNull();
  });
});

describe('splitDiff', () => {
  it('cuts git diff output into one piece per file, new files included', async () => {
    const transport = new FixtureTransport();
    const c = (await transport.request('repo.changes', { threadId: 'th_fastify' }))!;
    const pieces = splitDiff(c.diff);
    expect([...pieces.keys()]).toEqual(['package.json', 'src/server.ts', 'src/routes/health.ts']);
    expect(pieces.get('src/routes/health.ts')).toContain('new file mode');
  });
});

describe('DiffView', () => {
  /*
   * The marker column is the gutter, for every kind of line. A context line
   * kept its leading space, so `## License` sat one column right of the
   * `## Competitor brief` added above it -- in the one card a person reads
   * most closely.
   */
  it('keeps unchanged lines in the same column as added and removed ones', () => {
    const html = renderToStaticMarkup(
      <DiffView detail={['--- a/R.md', '+++ b/R.md', '@@ -1,2 +1,3 @@', ' ## A', '+## B', '-## C', ' ', ''].join('\n')} />,
    );
    expect(html).toContain('<code>## A</code>');
    expect(html).toContain('<code>## B</code>');
    expect(html).toContain('<code>## C</code>');
    // The headers are not context and keep their text.
    expect(html).toContain('<code>--- a/R.md</code>');
    expect(html).toContain('aria-label="Proposed change"');
  });
});
