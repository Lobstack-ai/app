import type { CodeEntry, CodePlace, CodeRoot, CodeStatus, MethodName, MethodParams, MethodResults } from '@harness/core';
import type { Actions } from '../../state/app.js';
import type * as Editor from './monaco.js';

type Monaco = Editor.Monaco;

/**
 * One project, open in Lobstack Code: its folders, its open files and what git
 * says about it. It outlives the window, so closing Lobstack Code with work
 * not saved loses nothing: it is there when the window opens again, and a copy
 * waits on this computer in case the app itself goes.
 */

type Model = ReturnType<Monaco['editor']['createModel']>;
type ViewState = ReturnType<ReturnType<Monaco['editor']['create']>['saveViewState']>;

export interface Doc {
  path: string;
  /** What the file on disk was when it was read or saved. Null for one that was never on disk. */
  hash: string | null;
  bom: boolean;
  model: Model | null;
  /** The model's own count at the last save: it is dirty when the count has moved on. */
  clean: number;
  dirty: boolean;
  /** Why it can't be edited here. */
  why: 'binary' | 'big' | 'encoding' | null;
  size: number;
  /** The file on disk is not what was read, and there is work here that isn't saved. */
  stale: 'changed' | 'gone' | null;
  view: ViewState;
  saving: boolean;
}
export type Tab = { kind: 'file'; path: string } | { kind: 'diff'; path: string } | { kind: 'welcome' };
export const tabKey = (t: Tab): string => (t.kind === 'welcome' ? 'welcome' : `${t.kind}:${t.path}`);
export interface Problem {
  path: string;
  line: number;
  col: number;
  text: string;
  bad: boolean;
}

const DRAFTS = 'lobstack.code.drafts.';
const DRAFT_MAX = 400_000;
interface Draft {
  text: string;
  hash: string | null;
  bom: boolean;
}

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const dirName = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export class CodeSession {
  root: CodeRoot | null = null;
  problem: string | null = null;
  readonly folders = new Map<string, CodeEntry[]>();
  readonly open = new Set<string>(['']);
  readonly docs = new Map<string, Doc>();
  tabs: Tab[] = [{ kind: 'welcome' }];
  at: Tab = { kind: 'welcome' };
  status: CodeStatus | null = null;
  statusProblem: string | null = null;
  problems: Problem[] = [];
  /** Where to put the cursor when the file in front is next drawn. */
  reveal: { path: string; line: number; col: number; length: number; seq: number } | null = null;
  files: string[] | null = null;
  rev = 0;

  private readonly subs = new Set<() => void>();
  private monaco: Monaco | null = null;
  private loading: Promise<Monaco> | null = null;
  private languageOf: typeof Editor.languageOf = () => 'plaintext';
  languageName: typeof Editor.languageName = () => 'Plain Text';
  private drafting: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;
  private looking = false;

  constructor(
    readonly place: CodePlace,
    private readonly actions: Actions,
  ) {}

  subscribe = (f: () => void): (() => void) => {
    this.subs.add(f);
    return () => this.subs.delete(f);
  };
  snapshot = (): number => this.rev;
  changed(): void {
    this.rev += 1;
    for (const f of this.subs) f();
  }

  ask<M extends MethodName>(method: M, params: Omit<MethodParams[M] & object, 'repoId' | 'threadId'>): Promise<MethodResults[M]> {
    return this.actions.transport.request(method, { ...this.place, ...params } as MethodParams[M]);
  }
  say(err: unknown): void {
    this.actions.store.toast('warn', err instanceof Error ? err.message : String(err));
  }

  note(words: string, then?: { label: string; run: () => void }): void {
    this.actions.store.toast('info', words, then);
  }

  /* ---------------------------- opening ---------------------------- */

  editor(): Promise<Monaco> {
    this.loading ??= import('./monaco.js').then((mod) => {
      const { monaco } = mod;
      this.monaco = monaco;
      this.languageOf = mod.languageOf;
      this.languageName = mod.languageName;
      monaco.editor.onDidChangeMarkers(() => this.readProblems());
      return monaco;
    });
    // One failed load must not be the answer for good.
    this.loading.catch(() => (this.loading = null));
    return this.loading;
  }

  async start(): Promise<void> {
    try {
      this.root = await this.ask('code.open', {});
      this.problem = null;
      await this.list('');
      this.changed();
      void this.look();
      if (!this.docs.size) await this.restoreDrafts();
    } catch (err) {
      this.problem = err instanceof Error ? err.message : String(err);
      this.changed();
    }
  }

  async list(folder: string): Promise<void> {
    const { entries } = await this.ask('code.list', folder ? { path: folder } : {});
    this.folders.set(folder, entries);
  }
  async toggle(folder: string, on = !this.open.has(folder)): Promise<void> {
    if (on) {
      this.open.add(folder);
      this.changed();
      await this.list(folder).catch((err: unknown) => {
        this.open.delete(folder);
        this.say(err);
      });
    } else this.open.delete(folder);
    this.changed();
  }
  /** Open every folder on the way to a file, so the tree shows it. */
  async show(path: string): Promise<void> {
    const steps = path.split('/').slice(0, -1);
    for (let i = 1; i <= steps.length; i += 1) {
      const dir = steps.slice(0, i).join('/');
      if (!this.open.has(dir) || !this.folders.has(dir)) {
        this.open.add(dir);
        await this.list(dir).catch(() => this.open.delete(dir));
      }
    }
    this.changed();
  }
  async refresh(): Promise<void> {
    this.files = null;
    await Promise.all([...this.open].map((f) => this.list(f).catch(() => (f ? this.open.delete(f) : false))));
    this.changed();
    await this.look();
  }
  async allFiles(): Promise<string[]> {
    this.files ??= (await this.ask('code.files', {})).files;
    return this.files;
  }

  /* ---------------------------- tabs and files ---------------------------- */

  go(tab: Tab): void {
    if (!this.tabs.some((t) => tabKey(t) === tabKey(tab))) {
      const i = this.tabs.findIndex((t) => tabKey(t) === tabKey(this.at));
      this.tabs.splice(i + 1, 0, tab);
    }
    this.at = tab;
    this.changed();
  }

  async openFile(path: string, spot?: { line: number; col?: number; length?: number }): Promise<void> {
    if (spot) this.reveal = { path, line: spot.line, col: spot.col ?? 1, length: spot.length ?? 0, seq: (this.seq += 1) };
    try {
      await this.load(path);
    } catch (err) {
      return this.say(err);
    }
    this.go({ kind: 'file', path });
    void this.show(path);
  }

  /** Read a file, once. */
  async load(path: string): Promise<void> {
    if (this.docs.has(path)) return;
    const [monaco, f] = await Promise.all([this.editor(), this.ask('code.read', { path })]);
    if (!this.docs.has(path)) this.add(monaco, { path: f.path, text: f.text, hash: f.hash, bom: f.bom, why: f.why, size: f.size });
  }

  private add(monaco: Monaco, f: { path: string; text: string | null; hash: string | null; bom: boolean; why: Doc['why']; size: number }): Doc {
    let model: Model | null = null;
    if (f.text !== null) {
      const uri = monaco.Uri.from({ scheme: 'file', path: `/${this.place.repoId}${this.place.threadId ? `~${this.place.threadId}` : ''}/${f.path}` });
      monaco.editor.getModel(uri)?.dispose();
      model = monaco.editor.createModel(f.text, this.languageOf(f.path), uri);
      model.detectIndentation(true, 2);
      // Monaco colors nested brackets with colors of its own, which are not the design's.
      model.updateOptions({ bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false } });
    }
    const doc: Doc = { path: f.path, hash: f.hash, bom: f.bom, model, clean: model?.getAlternativeVersionId() ?? 0, dirty: false, why: f.why, size: f.size, stale: null, view: null, saving: false };
    this.docs.set(f.path, doc);
    model?.onDidChangeContent(() => {
      const dirty = model.getAlternativeVersionId() !== doc.clean;
      if (dirty !== doc.dirty) {
        doc.dirty = dirty;
        this.changed();
      }
      this.draftSoon();
    });
    return doc;
  }

  dirty(): Doc[] {
    return [...this.docs.values()].filter((d) => d.dirty);
  }

  /** Close a tab. False when there is work in it that isn't saved: ask first, or pass `lose`. */
  close(tab: Tab, lose = false): boolean {
    const key = tabKey(tab);
    if (tab.kind === 'file') {
      const doc = this.docs.get(tab.path);
      if (doc?.dirty && !lose) return false;
      doc?.model?.dispose();
      this.docs.delete(tab.path);
      this.tabs = this.tabs.filter((t) => !(t.kind === 'diff' && t.path === tab.path));
      this.draftSoon();
    }
    const i = this.tabs.findIndex((t) => tabKey(t) === key);
    this.tabs = this.tabs.filter((t) => tabKey(t) !== key);
    // Read only to compare it, and nothing was typed: let it go with its tab.
    if (tab.kind === 'diff' && !this.tabs.some((t) => t.kind === 'file' && t.path === tab.path)) {
      const doc = this.docs.get(tab.path);
      if (doc?.dirty) this.tabs.splice(Math.max(i, 0), 0, { kind: 'file', path: tab.path });
      else {
        doc?.model?.dispose();
        this.docs.delete(tab.path);
      }
    }
    if (!this.tabs.length) this.tabs = [{ kind: 'welcome' }];
    if (!this.tabs.some((t) => tabKey(t) === tabKey(this.at))) this.at = this.tabs[Math.min(Math.max(i, 0), this.tabs.length - 1)]!;
    this.changed();
    return true;
  }

  /* ---------------------------- saving ---------------------------- */

  /** Save a file. It never goes over a file on disk that isn't the one that was read: then it says so, and waits for the person. */
  async save(path: string, over = false): Promise<boolean> {
    const doc = this.docs.get(path);
    if (!doc?.model || doc.saving) return false;
    if (!doc.dirty && !over && doc.hash !== null) return true;
    const version = doc.model.getAlternativeVersionId();
    doc.saving = true;
    try {
      const out = await this.ask('code.save', { path, text: doc.model.getValue(), hash: doc.hash, bom: doc.bom, ...(over ? { over: true } : {}) });
      if (!out.ok) {
        doc.stale = out.why === 'gone' ? 'gone' : 'changed';
        return false;
      }
      doc.hash = out.hash;
      doc.stale = null;
      doc.clean = version;
      doc.dirty = doc.model.getAlternativeVersionId() !== version;
      this.draftSoon();
      void this.look();
      return true;
    } catch (err) {
      this.say(err);
      return false;
    } finally {
      doc.saving = false;
      this.changed();
    }
  }
  async saveAll(): Promise<boolean> {
    let all = true;
    for (const d of this.dirty()) all = (await this.save(d.path)) && all;
    return all;
  }

  /** Take the file as it is on disk. The work here goes into the editor's undo, so it is one Ctrl Z away. */
  async take(path: string): Promise<void> {
    const doc = this.docs.get(path);
    if (!doc) return;
    try {
      const f = await this.ask('code.read', { path });
      if (f.text === null || !doc.model) {
        doc.model?.dispose();
        Object.assign(doc, { model: null, why: f.why });
      } else if (f.text !== doc.model.getValue()) {
        doc.model.pushStackElement();
        doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text: f.text }], () => null);
        doc.model.pushStackElement();
      }
      Object.assign(doc, { hash: f.hash, bom: f.bom, size: f.size, stale: null, dirty: false, clean: doc.model?.getAlternativeVersionId() ?? 0 });
    } catch {
      doc.stale = 'gone';
    }
    this.draftSoon();
    this.changed();
  }

  /* ---------------------------- keeping up ---------------------------- */

  /** What changed on disk, and in git, since last time. An agent may be at work in the same folder. */
  async look(): Promise<void> {
    if (this.looking || !this.root) return;
    this.looking = true;
    try {
      const files = [...this.docs.values()].filter((d) => d.hash !== null && !d.saving).map((d) => ({ path: d.path, hash: d.hash! }));
      const [stale, status] = await Promise.all([
        files.length ? this.ask('code.stale', { files }) : Promise.resolve({ stale: [] }),
        this.ask('code.status', {}).catch((err: unknown) => {
          this.statusProblem = err instanceof Error ? err.message : String(err);
          return null;
        }),
      ]);
      let moved = false;
      const now = new Map(stale.stale.map((s) => [s.path, s.gone]));
      for (const f of files) {
        const doc = this.docs.get(f.path);
        if (!doc || doc.hash !== f.hash || doc.saving) continue;
        const isGone = now.get(f.path);
        if (isGone === undefined) {
          if (doc.stale) moved = true;
          doc.stale = null;
        } else if (isGone || doc.dirty) {
          const next = isGone ? 'gone' : 'changed';
          if (doc.stale !== next) moved = true;
          doc.stale = next;
        } else await this.take(f.path);
      }
      if (status) moved = this.took(status) || moved;
      if (moved) this.changed();
    } catch {
      // The daemon is away for a moment. The next look says how things are.
    } finally {
      this.looking = false;
    }
  }

  /** A newer word from git. When what changed is different, so may the folders be. */
  took(status: CodeStatus): boolean {
    this.statusProblem = null;
    const sig = (s: CodeStatus | null): string => (s ? JSON.stringify([s.branch, s.head, s.ahead, s.behind, s.merging, s.files, s.remote, s.checkedAt]) : '');
    if (sig(status) === sig(this.status)) return false;
    this.status = status;
    this.files = null;
    void Promise.all([...this.open].map((f) => this.list(f).catch(() => (f ? this.open.delete(f) : false)))).then(() => this.changed());
    this.changed();
    return true;
  }

  /** After a file was renamed or moved, or put in the Trash. */
  moved(from: string, to: string | null): void {
    const inside = (p: string): boolean => p === from || p.startsWith(`${from}/`);
    for (const doc of [...this.docs.values()].filter((d) => inside(d.path))) {
      if (to === null) {
        if (doc.dirty) doc.stale = 'gone';
        else this.close({ kind: 'file', path: doc.path }, true);
        continue;
      }
      const path = to + doc.path.slice(from.length);
      const [text, dirty] = [doc.model?.getValue() ?? null, doc.dirty];
      this.docs.delete(doc.path);
      doc.model?.dispose();
      if (this.monaco) {
        const next = this.add(this.monaco, { path, text, hash: doc.hash, bom: doc.bom, why: doc.why, size: doc.size });
        if (dirty) Object.assign(next, { dirty: true, clean: -1 });
      }
      this.tabs = this.tabs.map((t) => (t.kind !== 'welcome' && t.path === doc.path ? { ...t, path } : t));
      if (this.at.kind !== 'welcome' && this.at.path === doc.path) this.at = { ...this.at, path };
    }
    this.draftSoon();
  }

  private readProblems(): void {
    const { monaco } = this;
    if (!monaco) return;
    const next: Problem[] = [];
    for (const doc of this.docs.values()) {
      if (!doc.model) continue;
      for (const m of monaco.editor.getModelMarkers({ resource: doc.model.uri })) {
        if (m.severity < monaco.MarkerSeverity.Warning) continue;
        next.push({ path: doc.path, line: m.startLineNumber, col: m.startColumn, text: m.message, bad: m.severity === monaco.MarkerSeverity.Error });
      }
    }
    if (JSON.stringify(next) === JSON.stringify(this.problems)) return;
    this.problems = next;
    this.changed();
  }

  /* ---------------------------- work that isn't saved ---------------------------- */

  private get draftKey(): string {
    return `${DRAFTS}${this.place.repoId}${this.place.threadId ? `.${this.place.threadId}` : ''}`;
  }
  private draftSoon(): void {
    if (this.drafting) clearTimeout(this.drafting);
    this.drafting = setTimeout(() => this.keepDrafts(), 600);
  }
  keepDrafts(): void {
    if (this.drafting) clearTimeout(this.drafting);
    this.drafting = null;
    const drafts: Record<string, Draft> = {};
    for (const d of this.dirty()) {
      const text = d.model?.getValue() ?? '';
      if (text.length <= DRAFT_MAX) drafts[d.path] = { text, hash: d.hash, bom: d.bom };
    }
    try {
      if (Object.keys(drafts).length) globalThis.localStorage?.setItem(this.draftKey, JSON.stringify(drafts));
      else globalThis.localStorage?.removeItem(this.draftKey);
    } catch {
      // No room for it. The work is still in the window.
    }
  }
  private async restoreDrafts(): Promise<void> {
    let drafts: Record<string, Draft> = {};
    try {
      drafts = JSON.parse(globalThis.localStorage?.getItem(this.draftKey) ?? '{}') as Record<string, Draft>;
    } catch {
      return;
    }
    const paths = Object.keys(drafts);
    if (!paths.length) return;
    const monaco = await this.editor();
    for (const path of paths) {
      const d = drafts[path]!;
      const doc = this.add(monaco, { path, text: d.text, hash: d.hash, bom: d.bom, why: null, size: d.text.length });
      Object.assign(doc, { dirty: true, clean: -1 });
      this.tabs.push({ kind: 'file', path });
    }
    this.at = this.tabs[this.tabs.length - 1]!;
    this.changed();
    this.actions.store.toast('info', paths.length === 1 ? `${baseName(paths[0]!)} still had work you didn’t save. It’s back` : `${paths.length} files still had work you didn’t save. They’re back`);
    await this.look();
  }
}

const sessions = new Map<string, CodeSession>();
export function sessionFor(place: CodePlace, actions: Actions): CodeSession {
  const key = `${place.repoId}~${place.threadId ?? ''}`;
  let s = sessions.get(key);
  if (!s) {
    s = new CodeSession(place, actions);
    sessions.set(key, s);
  }
  return s;
}
/** Every file with work that isn't saved, in every project. */
export const unsaved = (): number => [...sessions.values()].reduce((n, s) => n + s.dirty().length, 0);
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => sessions.forEach((s) => s.keepDrafts()));
