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
});
