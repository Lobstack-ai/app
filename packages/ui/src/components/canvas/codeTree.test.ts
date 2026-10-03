import { describe, expect, it } from 'vitest';
import { buildTree, filterFiles, groupHits, openFolders, type TreeNode } from './codeTree.js';

/** The tree as indented lines, which is how a person checks one. */
function draw(nodes: TreeNode[], depth = 0): string[] {
  return nodes.flatMap((n) =>
    n.kind === 'dir'
      ? [`${'  '.repeat(depth)}${n.name}/ (${n.files}${n.changed ? `, ${n.changed} changed` : ''})`, ...draw(n.children, depth + 1)]
      : [`${'  '.repeat(depth)}${n.name}`],
  );
}

describe('the Code tab’s tree', () => {
  it('puts folders first, then files, each in the order a person reads them', () => {
    const tree = buildTree(
      ['src/server.ts', 'README.md', 'src/routes/health.ts', 'package.json', 'src/index.ts', 'readme.txt', 'docs/a.md', 'src/routes/b10.ts', 'src/routes/b9.ts'],
      new Set(['src/routes/health.ts', 'package.json']),
    );
    expect(draw(tree)).toEqual([
      'docs/ (1)',
      '  a.md',
      'src/ (5, 1 changed)',
      '  routes/ (3, 1 changed)',
      '    b9.ts',
      '    b10.ts',
      '    health.ts',
      '  index.ts',
      '  server.ts',
      'package.json',
      'README.md',
      'readme.txt',
    ]);
  });

  it('opens every folder above the files asked for', () => {
    expect(openFolders(['a/b/c.ts', 'a/d.ts', 'top.md']).sort()).toEqual(['a', 'a/b']);
  });

  it('filters by every word, names that match first', () => {
    const paths = ['src/routes/health.ts', 'src/health/index.ts', 'test/health.test.ts', 'src/server.ts'];
    expect(filterFiles(paths, 'health')).toEqual(['src/routes/health.ts', 'test/health.test.ts', 'src/health/index.ts']);
    expect(filterFiles(paths, 'ROUTES health')).toEqual(['src/routes/health.ts']);
    expect(filterFiles(paths, '  ')).toEqual(paths);
    expect(filterFiles(paths, 's', 2)).toHaveLength(2);
  });

  it('groups search hits by file, in the order they came', () => {
    const g = groupHits([
      { path: 'b.ts', line: 3, text: 'x' },
      { path: 'a.ts', line: 1, text: 'x' },
      { path: 'b.ts', line: 9, text: 'x' },
    ]);
    expect(g.map((x) => [x.path, x.hits.map((h) => h.line)])).toEqual([
      ['b.ts', [3, 9]],
      ['a.ts', [1]],
    ]);
  });
});
