import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CodeStatus } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { CodeApp } from '../os/CodeApp.js';
import { TerminalApp } from '../os/TerminalApp.js';
import { autoMessage, branchName, closest, closeness, outline } from './find.js';
import { GitSide, nextStep, type GitDoes } from './GitSide.js';
import { CodeSession } from './session.js';

/** Monaco needs a real browser. What the session asks of it is a text with a count of its changes. */
vi.mock('./monaco.js', () => {
  class Model {
    listeners: Array<() => void> = [];
    version = 1;
    gone = false;
    constructor(public text: string) {}
    getValue = (): string => this.text;
    getAlternativeVersionId = (): number => this.version;
    onDidChangeContent = (f: () => void): number => this.listeners.push(f);
    type(text: string): void {
      this.text = text;
      this.version += 1;
      this.listeners.forEach((f) => f());
    }
    detectIndentation(): void {}
    updateOptions(): void {}
    pushStackElement(): void {}
    getFullModelRange = (): null => null;
    pushEditOperations = (_: unknown, [e]: Array<{ text: string }>): void => this.type(e!.text);
    dispose(): void {
      this.gone = true;
    }
    isDisposed = (): boolean => this.gone;
  }
  return {
    languageOf: () => 'plaintext',
    languageName: () => 'Plain Text',
    monaco: { Uri: { from: (x: unknown) => x }, editor: { onDidChangeMarkers: () => undefined, getModel: () => null, createModel: (t: string) => new Model(t), getModelMarkers: () => [] } },
  };
});
const typed = (s: CodeSession, path: string, text: string): void => (s.docs.get(path)!.model as unknown as { type: (t: string) => void }).type(text);

const status = (files: CodeStatus['files'] = []): CodeStatus => ({ branch: 'main', head: 'a', upstream: 'origin/main', ahead: 0, behind: 0, remote: 'GitHub', remotePath: 'github.com/a/b', merging: false, files, truncated: false, checkedAt: null });

/** A disk with one file, and an agent that can change it. */
function project(first = 'one'): { s: CodeSession; disk: Map<string, string>; toasts: string[] } {
  const disk = new Map([['a.txt', first]]);
  const toasts: string[] = [];
  const request = async (method: string, p: { path: string; text: string; hash: string | null; over?: boolean; files: Array<{ path: string; hash: string }> }): Promise<unknown> => {
    switch (method) {
      case 'code.open':
        return { root: '/x', sep: '/', name: 'x', copy: false, agent: false };
      case 'code.list':
        return { entries: [], truncated: false };
      case 'code.read':
        if (!disk.has(p.path)) throw new Error('gone');
        return { path: p.path, text: disk.get(p.path), why: null, size: 1, hash: disk.get(p.path), bom: false };
      case 'code.save': {
        const now = disk.get(p.path) ?? null;
        if (!p.over && now !== p.hash) return { ok: false, why: now === null ? 'gone' : 'changed' };
        disk.set(p.path, p.text);
        return { ok: true, hash: p.text };
      }
      case 'code.stale':
        return { stale: p.files.filter((f) => disk.get(f.path) !== f.hash).map((f) => ({ path: f.path, gone: !disk.has(f.path) })) };
      default:
        return status();
    }
  };
  const actions = { transport: { request }, store: { toast: (_: string, words: string) => toasts.push(words) } } as unknown as Actions;
  return { s: new CodeSession({ repoId: 'r' }, actions), disk, toasts };
}

describe('a file open in Lobstack Code', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('knows when it has work that isn’t saved, and saves it', async () => {
    const { s, disk } = project();
    await s.start();
    await s.openFile('a.txt');
    expect(s.dirty()).toEqual([]);
    typed(s, 'a.txt', 'two');
    expect(s.dirty().map((d) => d.path)).toEqual(['a.txt']);
    expect(await s.save('a.txt')).toBe(true);
    expect(disk.get('a.txt')).toBe('two');
    expect(s.dirty()).toEqual([]);
  });

  it('follows the disk when nothing here would be lost', async () => {
    const { s, disk } = project();
    await s.start();
    await s.openFile('a.txt');
    disk.set('a.txt', 'an agent wrote this');
    await s.look();
    expect(s.docs.get('a.txt')!.model!.getValue()).toBe('an agent wrote this');
    expect(s.dirty()).toEqual([]);
  });

  it('never writes over a file that changed on disk, until the person says so', async () => {
    const { s, disk } = project();
    await s.start();
    await s.openFile('a.txt');
    typed(s, 'a.txt', 'mine');
    disk.set('a.txt', 'theirs');
    // Saved before anything noticed: refused by the save itself.
    expect(await s.save('a.txt')).toBe(false);
    expect(disk.get('a.txt')).toBe('theirs');
    expect(s.docs.get('a.txt')).toMatchObject({ stale: 'changed', dirty: true });
    expect(s.docs.get('a.txt')!.model!.getValue()).toBe('mine');
    expect(await s.save('a.txt', true)).toBe(true);
    expect(disk.get('a.txt')).toBe('mine');
    expect(s.docs.get('a.txt')!.stale).toBeNull();
  });

  it('keeps the work of a file that was deleted on disk', async () => {
    const { s, disk } = project();
    await s.start();
    await s.openFile('a.txt');
    typed(s, 'a.txt', 'mine');
    disk.delete('a.txt');
    await s.look();
    expect(s.docs.get('a.txt')).toMatchObject({ stale: 'gone', dirty: true });
  });

  it('does not close a tab with work in it unless told to lose it', async () => {
    const { s } = project();
    await s.start();
    await s.openFile('a.txt');
    typed(s, 'a.txt', 'mine');
    expect(s.close({ kind: 'file', path: 'a.txt' })).toBe(false);
    expect(s.docs.has('a.txt')).toBe(true);
    expect(s.close({ kind: 'file', path: 'a.txt' }, true)).toBe(true);
    expect(s.docs.has('a.txt')).toBe(false);
  });

  it('carries work over to the file’s new name', async () => {
    const { s } = project();
    await s.start();
    await s.openFile('a.txt');
    typed(s, 'a.txt', 'mine');
    s.moved('a.txt', 'b.txt');
    expect(s.docs.get('b.txt')).toMatchObject({ dirty: true });
    expect(s.docs.get('b.txt')!.model!.getValue()).toBe('mine');
    expect(s.at).toEqual({ kind: 'file', path: 'b.txt' });
  });
});

describe('finding things', () => {
  const files = ['src/server.ts', 'src/routes/orders.ts', 'test/server.test.ts', 'README.md'];
  it('puts a file’s own name ahead of its folders', () => {
    expect(closest('server', files, (f) => f, 9)[0]).toBe('src/server.ts');
    expect(closest('orts', files, (f) => f, 9)[0]).toBe('src/routes/orders.ts');
    expect(closeness('zzz', 'src/server.ts')).toBeNull();
    expect(closest('', files, (f) => f, 2)).toEqual(files.slice(0, 2));
  });
  it('reads an outline from the words that start things', () => {
    expect(outline('export class A {\n  function b() {}\n}\nconst c = () => 1;\nconst d = 2;').map((o) => [o.name, o.line, o.deep])).toEqual([['A', 1, false], ['b', 2, true], ['c', 4, false]]);
    expect(outline('# One\ntext\n## Two').map((o) => o.name)).toEqual(['One', 'Two']);
    expect(outline('def go(x):\n    pass')[0]!.name).toBe('go');
  });
  it('names a commit from what is in it', () => {
    expect(autoMessage([{ path: 'a/x.ts', mark: 'M' }, { path: 'y.md', mark: 'U' }])).toBe('Update x.ts and y.md');
    expect(autoMessage([{ path: 'x.ts', mark: 'U' }])).toBe('Add x.ts');
    expect(autoMessage(['1', '2', '3', '4'].map((path) => ({ path, mark: 'D' })))).toBe('Remove 1, 2 and 2 more');
  });
  it('makes a branch name git takes', () => {
    expect(branchName(' New Price page! ')).toBe('New-Price-page');
    expect(branchName('--force')).toBe('force');
    expect(branchName('a..b/')).toBe('a.b');
  });
});

describe('the window', () => {
  const no = (): void => undefined;
  const git: GitDoes = { busy: null, github: true, pr: null, branches: no, check: no, sync: no, commit: no, discard: no, undoCommit: no, stopMerge: no, track: no, put: no, connect: no, openPr: no, mergePr: no, toMain: no };
  const draw = async (what: JSX.Element): Promise<string> => {
    const store = new Store();
    const transport = new FixtureTransport();
    const actions = new Actions(store, transport);
    await actions.boot();
    return renderToStaticMarkup(
      <RuntimeProvider runtime={{ store, actions, transport }}>
        {what}
      </RuntimeProvider>,
    );
  };
  it('draws before the project has answered', async () => {
    const html = await draw(<CodeApp front />);
    expect(html).toContain('p-vsc');
    expect(html).toContain('Explorer');
  });
  it('lists what changed, with a letter and its meaning', async () => {
    const { s } = project();
    s.status = status([
      { path: 'src/a.ts', from: null, staged: null, unstaged: 'M' },
      { path: 'new.ts', from: null, staged: 'A', unstaged: null },
    ]);
    const html = await draw(<GitSide session={s} git={git} active={null} />);
    expect(html).toContain('title="Changed"');
    expect(html).toContain('title="New file"');
    expect(html).toContain('Undo changes to src/a.ts');
  });
  it('says plainly when git can’t be read', async () => {
    const { s } = project();
    s.statusProblem = 'This folder isn’t a git project';
    expect(await draw(<GitSide session={s} git={git} active={null} />)).toContain('This folder isn’t a git project');
  });
  it('always offers the next step, and only one', () => {
    const { s } = project();
    const step = (over: Partial<CodeStatus>, how: Partial<GitDoes> = {}): string => {
      s.status = { ...status(), ...over };
      return nextStep(s, { ...git, ...how }).label;
    };
    const changed = { files: [{ path: 'a.ts', from: null, staged: null, unstaged: 'M' as const }] };
    expect(step(changed)).toBe('Commit to main');
    expect(step({ files: [{ path: 'a.ts', from: null, staged: null, unstaged: '!' as const }], merging: true })).toBe('Settle the Files Below First');
    expect(step({ ahead: 2 })).toBe('Sync Changes');
    expect(step({ branch: 'fix', upstream: null })).toBe('Publish Branch');
    expect(step({ branch: 'fix', upstream: 'origin/fix' })).toBe('Open a Pull Request');
    expect(step({ branch: 'fix', upstream: 'origin/fix' }, { github: false })).toBe('Nothing to Commit');
    expect(step({})).toBe('Nothing to Commit');
  });
  it('is drawn whole in the design’s own markup, in both windows', async () => {
    const terminal = await draw(<TerminalApp front />);
    expect(terminal).toContain('Lobstack Shell');
    expect(terminal).toContain('northwind ›');
    for (const html of [terminal, await draw(<CodeApp front />)]) expect(html).not.toContain('os-old');
  });
});
