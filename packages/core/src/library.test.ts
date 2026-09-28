import { describe, expect, it } from 'vitest';
import type { Artifact } from './domain.js';
import { groupVersions } from './library.js';

const art = (id: string, name: string, createdAt: string): Artifact =>
  ({ id, name, createdAt, runId: 'r', messageId: null, kind: 'file', title: '', uri: '', mediaType: 'text/markdown', bytes: 1, sha256: id, metaJson: '{}' }) as Artifact;

describe('groupVersions', () => {
  it('folds the same name from the same bot into one entry, newest first', () => {
    const rows = [
      { artifact: art('a3', 'weekly.md', '3'), botId: 'b1', threadId: 't3', threadTitle: 'Week 3' },
      { artifact: art('x1', 'notes.md', '2'), botId: 'b1', threadId: 't2', threadTitle: '' },
      { artifact: art('a2', 'Weekly.md', '2'), botId: 'b1', threadId: 't2', threadTitle: 'Week 2' },
      { artifact: art('a1', 'weekly.md', '1'), botId: 'b1', threadId: 't1', threadTitle: 'Week 1' },
    ];
    const out = groupVersions(rows);
    expect(out.map((e) => e.artifact.id)).toEqual(['a3', 'x1']);
    expect(out[0]!.versions.map((v) => v.id)).toEqual(['a2', 'a1']);
  });

  it('keeps two bots’ files of the same name apart, and never merges nameless ones', () => {
    const out = groupVersions([
      { artifact: art('a', 'notes.md', '2'), botId: 'b1', threadId: 't', threadTitle: '' },
      { artifact: art('b', 'notes.md', '1'), botId: 'b2', threadId: 't', threadTitle: '' },
      { artifact: art('c', '', '1'), botId: 'b1', threadId: 't', threadTitle: '' },
      { artifact: art('d', '', '0'), botId: 'b1', threadId: 't', threadTitle: '' },
    ]);
    expect(out).toHaveLength(4);
  });

  /*
   * post_document writes the page and a Word copy in the same run. Listed as
   * two documents, the library doubles; folded, the Word file is a button on
   * the page's row. A .docx from a different run is its own document.
   */
  it('folds a Word copy made by the same run into the page it copies', () => {
    const withRun = (a: Artifact, runId: string): Artifact => ({ ...a, runId });
    const out = groupVersions([
      { artifact: withRun(art('md2', 'plan.md', '4'), 'r2'), botId: 'b1', threadId: 't', threadTitle: '' },
      { artifact: withRun(art('dx2', 'plan.docx', '4'), 'r2'), botId: 'b1', threadId: 't', threadTitle: '' },
      { artifact: withRun(art('md1', 'plan.md', '2'), 'r1'), botId: 'b1', threadId: 't', threadTitle: '' },
      { artifact: withRun(art('dx1', 'plan.docx', '2'), 'r1'), botId: 'b1', threadId: 't', threadTitle: '' },
      { artifact: withRun(art('other', 'memo.docx', '1'), 'r0'), botId: 'b1', threadId: 't', threadTitle: '' },
    ]);
    expect(out.map((e) => e.artifact.id)).toEqual(['md2', 'other']);
    expect(out[0]!.exports.map((a) => a.id)).toEqual(['dx2']);
    expect(out[0]!.versions.map((a) => a.id)).toEqual(['md1']);
  });
});
