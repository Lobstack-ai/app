import type { GrepHit } from '@harness/core';

/*
 * The Code tab's list, without a DOM: paths into folders, a filter, and
 * search hits by file. CodeTab.tsx draws them; codeTree.test.ts holds them.
 */

export type TreeNode =
  | { kind: 'dir'; name: string; path: string; children: TreeNode[]; /** Files under it, at any depth. */ files: number; changed: number }
  | { kind: 'file'; name: string; path: string };

interface Building {
  dirs: Map<string, Building>;
  files: string[];
  path: string;
}

/**
 * Slash-separated paths as a tree: folders first, then files, each by name
 * the way a person reads a list (`README.md` beside `readme.txt`, not before
 * every lowercase name). A folder holding a single folder stays two rows; the
 * tree is the repository's shape, not a compressed one.
 */
export function buildTree(paths: readonly string[], changed: ReadonlySet<string> = new Set()): TreeNode[] {
  const top: Building = { dirs: new Map(), files: [], path: '' };
  for (const p of paths) {
    const parts = p.split('/');
    let at = top;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i]!;
      let next = at.dirs.get(name);
      if (!next) {
        next = { dirs: new Map(), files: [], path: at.path ? `${at.path}/${name}` : name };
        at.dirs.set(name, next);
      }
      at = next;
    }
    at.files.push(p);
  }
  const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  const finish = (b: Building): { nodes: TreeNode[]; files: number; changed: number } => {
    const nodes: TreeNode[] = [];
    let files = 0;
    let dirty = 0;
    for (const name of [...b.dirs.keys()].sort(byName)) {
      const sub = finish(b.dirs.get(name)!);
      files += sub.files;
      dirty += sub.changed;
      nodes.push({ kind: 'dir', name, path: b.dirs.get(name)!.path, children: sub.nodes, files: sub.files, changed: sub.changed });
    }
    const own = [...b.files].sort((x, y) => byName(x.slice(x.lastIndexOf('/') + 1), y.slice(y.lastIndexOf('/') + 1)));
    for (const p of own) {
      nodes.push({ kind: 'file', name: p.slice(p.lastIndexOf('/') + 1), path: p });
      files += 1;
      if (changed.has(p)) dirty += 1;
    }
    return { nodes, files, changed: dirty };
  };
  return finish(top).nodes;
}

/** Every folder above these paths: the ones to open so each is in view. */
export function openFolders(paths: readonly string[]): string[] {
  const out = new Set<string>();
  for (const p of paths) {
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i++) out.add(parts.slice(0, i).join('/'));
  }
  return [...out];
}

/**
 * The filter box: each word must appear in the path, in any order and any
 * case, so "routes health" finds `src/routes/health.ts`. Names that contain
 * the whole query come first, then the rest, each by path. Capped, because a
 * one-letter filter over twenty thousand files is a list nobody reads.
 */
export function filterFiles(paths: readonly string[], query: string, cap = 400): string[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...paths].slice(0, cap);
  const whole = query.trim().toLowerCase();
  const hit = paths.filter((p) => {
    const l = p.toLowerCase();
    return words.every((w) => l.includes(w));
  });
  const baseHas = (p: string): boolean => p.slice(p.lastIndexOf('/') + 1).toLowerCase().includes(whole);
  return [...hit.filter(baseHas), ...hit.filter((p) => !baseHas(p))].slice(0, cap);
}

/** Search hits, one group per file, in the order git found them. */
export function groupHits(hits: readonly GrepHit[]): Array<{ path: string; hits: GrepHit[] }> {
  const out: Array<{ path: string; hits: GrepHit[] }> = [];
  const at = new Map<string, number>();
  for (const h of hits) {
    let i = at.get(h.path);
    if (i === undefined) {
      i = out.length;
      at.set(h.path, i);
      out.push({ path: h.path, hits: [] });
    }
    out[i]!.hits.push(h);
  }
  return out;
}
