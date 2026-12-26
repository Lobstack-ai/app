import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CodeBranch, CodeChanged, CodeEntry, CodePlace, MethodName, TerminalInfo } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { formatBytes, formatRelative } from '../../lib/format.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { RequestError } from '../../client/transport.js';
import { Shell } from '../../components/TerminalPanel.js';
import { useShown } from '../web/useWeb.js';
import { Sheet } from '../web/WebSheets.js';
import { G, p } from '../p.js';
import { Btn, Nothing, Pop, WindowKeys, stage, type MenuRow } from '../parts.js';
import { ChatSide, type Attached } from './ChatSide.js';
import type { EditorHandle } from './Editor.js';
import { branchName, closest } from './find.js';
import { BAD, CARE, DOWN, FILE, FileMark, GIT, RIGHT, Spinning } from './parts.js';
import { baseName, dirName, sessionFor, tabKey, type CodeSession, type Tab } from './session.js';
import { Explorer, GitSide, SearchSide, type GitDoes, type Naming } from './Sides.js';

/**
 * Lobstack Code: the design's own layout, for real. The files are the ones on
 * this computer, the editor is Monaco, git is git, and the terminal is a shell
 * in the project. Nothing leaves this computer until Push.
 */

const CodeEditor = lazy(() => import('./Editor.js').then((m) => ({ default: m.CodeEditor })));
const CodeDiff = lazy(() => import('./Editor.js').then((m) => ({ default: m.CodeDiff })));

type View = 'files' | 'search' | 'git';
const VIEWS: ReadonlyArray<readonly [View, string, string, string]> = [
  ['files', 'Explorer', 'Shift E', FILE],
  ['search', 'Search', 'Shift F', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5'],
  ['git', 'Source Control', 'Shift G', GIT.branch],
];

type Asking =
  | { kind: 'close'; tab: Extract<Tab, { kind: 'file' }> }
  | { kind: 'discard'; files: CodeChanged[] }
  | { kind: 'delete'; entry: CodeEntry }
  | { kind: 'push'; got: number }
  | { kind: 'clash'; files: string[]; from: string }
  | { kind: 'stop' }
  | null;
type Quick = { kind: 'files' | 'commands' | 'branches'; text: string } | null;

const LAYOUT = 'lobstack.code.layout';
interface Layout {
  side: boolean;
  panel: boolean;
  chat: boolean;
  sideW: number;
  chatW: number;
  panelH: number;
}
const FIRST: Layout = { side: true, panel: false, chat: true, sideW: 252, chatW: 320, panelH: 220 };
/** The width where the design puts Chat away (os.css has the same number). */
const SMALL = 860;
function savedLayout(): Layout {
  try {
    return { ...FIRST, ...(JSON.parse(globalThis.localStorage?.getItem(LAYOUT) ?? '{}') as Partial<Layout>) };
  } catch {
    return FIRST;
  }
}

export interface IdeProps {
  place: CodePlace;
  front: boolean;
  /** The menu behind the project's name. */
  projects: MenuRow[];
  onAdd: () => void;
  onPlace: (place: CodePlace) => void;
  /** Asked for from a conversation: this file, at this line. */
  reveal?: { path: string; line: number | null; changes?: boolean | undefined } | null;
}

export function CodeIde({ place, front, projects, onAdd, onPlace, reveal }: IdeProps): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const mac = isMacPlatform();
  const s = useMemo(() => sessionFor(place, actions), [place.repoId, place.threadId, actions]);
  useSyncExternalStore(s.subscribe, s.snapshot, s.snapshot);
  const root = useRef<HTMLDivElement>(null);
  const shown = useShown(root);

  const [kept, setLayout] = useState(savedLayout);
  /* In a small window Chat lies over the code, so there it opens when asked for and that isn't kept. */
  const [small, setSmall] = useState(false);
  const [over, setOver] = useState(false);
  const layout = small ? { ...kept, chat: over } : kept;
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setSmall(el.offsetWidth > 0 && el.offsetWidth <= SMALL));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const lay = ({ chat, ...part }: Partial<Layout>): void => {
    if (chat !== undefined && small) setOver(chat);
    setLayout((was) => {
      const next = { ...was, ...part, ...(chat !== undefined && !small ? { chat } : {}) };
      try {
        globalThis.localStorage?.setItem(LAYOUT, JSON.stringify(next));
      } catch {
        // Kept for as long as the window.
      }
      return next;
    });
  };
  const [view, setView] = useState<View>('files');
  const [searchAsk, setSearchAsk] = useState(0);
  const [chatAsk, setChatAsk] = useState(0);
  const [pane, setPane] = useState<'problems' | 'terminal'>('terminal');
  const [max, setMax] = useState(false);
  const [quick, setQuick] = useState<Quick>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [naming, setNaming] = useState<Naming>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1, picked: 0 });
  const [busy, setBusy] = useState<GitDoes['busy']>(null);
  const editor = useRef<EditorHandle | null>(null);

  useEffect(() => {
    if (!s.root) void s.start();
  }, [s]);
  useEffect(() => {
    if (!reveal) return;
    if (reveal.changes) s.go({ kind: 'diff', path: reveal.path });
    else void s.openFile(reveal.path, reveal.line ? { line: reveal.line } : undefined);
  }, [reveal, s]);
  /* An agent may be writing in the same folder: look again every couple of seconds while this can be seen. */
  useEffect(() => {
    if (!shown || !s.root) return undefined;
    void s.look();
    const t = setInterval(() => void s.look(), 2_500);
    return () => clearInterval(t);
  }, [shown, s, s.root]);

  const file = s.at.kind === 'file' ? s.docs.get(s.at.path) : undefined;
  const path = s.at.kind === 'welcome' ? null : s.at.path;
  const st = s.status;
  const errors = s.problems.filter((x) => x.bad).length;

  /* ---------------------------- git ---------------------------- */

  const work = async (what: NonNullable<GitDoes['busy']>, run: () => Promise<void>): Promise<boolean> => {
    setBusy(what);
    try {
      await run();
      return true;
    } catch (err) {
      s.say(err);
      return false;
    } finally {
      setBusy(null);
      await s.look();
    }
  };
  const remote = st?.remote ?? 'the shared copy';
  const pull = (clash?: 'mine' | 'theirs' | 'hand'): Promise<boolean> =>
    work('sync', async () => {
      const { status, result } = await s.ask('code.pull', clash ? { clash } : {});
      s.took(status);
      if (result.did === 'clash') return setAsking({ kind: 'clash', files: result.files, from: result.from });
      if (result.did === 'settle') {
        setView('git');
        lay({ side: true });
        await s.openFile(result.files[0]!);
        return s.note(`Keep the lines you want in ${result.files.length === 1 ? baseName(result.files[0]!) : `${result.files.length} files`}, then commit`);
      }
      const got = result.did === 'pulled' ? result.commits : 0;
      if (status.ahead > 0) return setAsking({ kind: 'push', got });
      s.note(got ? `Got ${got} new ${got === 1 ? 'commit' : 'commits'} from ${remote}. You’re up to date` : 'Already up to date');
    });
  const sync = (): void => {
    if (s.dirty().length) return s.note('Save your files first, so nothing is left out');
    if (st && !st.upstream) return setAsking({ kind: 'push', got: 0 });
    void pull();
  };
  const git: GitDoes = {
    busy,
    branches: () => setQuick({ kind: 'branches', text: '' }),
    check: () =>
      void work('check', async () => {
        const status = await s.ask('code.fetch', {});
        s.took(status);
        s.note(status.behind ? `${status.behind} new ${status.behind === 1 ? 'commit' : 'commits'} on ${remote}` : `Nothing new on ${remote}`);
      }),
    sync,
    commit: async (message, all, then) => {
      if (s.dirty().length && !(await s.saveAll())) return false;
      const ok = await work('commit', async () => {
        s.took(await s.ask('code.commit', { message, ...(all ? { all } : {}) }));
      });
      if (ok && then) sync();
      return ok;
    },
    discard: (files) => setAsking({ kind: 'discard', files }),
    stopMerge: () => setAsking({ kind: 'stop' }),
  };

  /**
   * Put things in the Trash. Files has the Trash; where there isn't one yet,
   * nothing is deleted and the person is told, because the only other way
   * would lose the file for good.
   */
  const trash = async (paths: string[]): Promise<boolean> => {
    const at = s.root;
    if (!at) return false;
    for (const x of paths) {
      try {
        await actions.transport.request('files.trash' as MethodName, { path: at.root + at.sep + x.split('/').join(at.sep) } as never);
        s.moved(x, null);
      } catch (err) {
        const missing = err instanceof RequestError && /unknown method|has no/i.test(err.message);
        s.say(missing ? new Error('There is no Trash on this computer yet, so nothing was deleted') : err);
        await s.refresh();
        return false;
      }
    }
    await s.refresh();
    return true;
  };

  const discard = async (files: CodeChanged[]): Promise<void> => {
    const fresh = files.filter((f) => f.unstaged === 'U' || f.staged === 'A').map((f) => f.path);
    const back = files.filter((f) => !fresh.includes(f.path) && f.unstaged !== '!').map((f) => f.path);
    // What each file says now, so one press brings it back.
    const kept: Array<{ path: string; text: string; bom: boolean }> = [];
    try {
      for (const x of back) {
        const now = await s.ask('code.read', { path: x }).catch(() => null);
        if (now?.text !== null && now !== null) kept.push({ path: x, text: now.text!, bom: now.bom });
      }
      if (back.length) {
        const { status } = await s.ask('code.discard', { paths: back });
        s.took(status);
        for (const x of back) if (s.docs.has(x)) await s.take(x);
        s.note(back.length === 1 ? `${baseName(back[0]!)} is back to the last commit` : `${back.length} files are back to the last commit`, {
          label: 'Undo',
          run: () =>
            void (async () => {
              for (const k of kept) await s.ask('code.save', { path: k.path, text: k.text, hash: null, bom: k.bom, over: true }).catch((e: unknown) => s.say(e));
              await s.look();
            })(),
        });
      }
      if (fresh.length) await trash(fresh);
    } catch (err) {
      s.say(err);
    }
  };

  /* ---------------------------- tabs ---------------------------- */

  const close = (tab: Tab): void => {
    if (!s.close(tab) && tab.kind === 'file') setAsking({ kind: 'close', tab });
  };
  const about = (): Attached | null => {
    if (!path) return null;
    const e = editor.current;
    const pick = e?.getSelection();
    const m = e?.getModel();
    if (!pick || !m || pick.isEmpty() || s.at.kind !== 'file') return { path };
    // Picked down to the start of a line: that line isn't in it.
    const to = pick.endColumn === 1 && pick.endLineNumber > pick.startLineNumber ? pick.endLineNumber - 1 : pick.endLineNumber;
    return { path, from: pick.startLineNumber, to, text: m.getValueInRange(pick) };
  };
  const toView = (v: View): void => {
    if (layout.side && view === v && v !== 'search') return lay({ side: false });
    setView(v);
    lay({ side: true });
    if (v === 'search') setSearchAsk((n) => n + 1);
  };
  const toPane = (which: 'problems' | 'terminal'): void => {
    if (layout.panel && pane === which) return lay({ panel: false });
    setPane(which);
    lay({ panel: true });
  };
  const act = (id: string): void => {
    editor.current?.focus();
    void editor.current?.getAction(id)?.run();
  };

  const cmd = (k: string): string => (mac ? `⌘${k.replace('Shift ', '⇧')}` : `Ctrl ${k}`);
  const commands: Array<{ label: string; key?: string; run: () => void; off?: boolean }> = [
    { label: 'Save', key: cmd('S'), off: !file?.dirty, run: () => path && void s.save(path) },
    { label: 'Save All', key: cmd('Alt S'), off: !s.dirty().length, run: () => void s.saveAll() },
    { label: 'Go to File…', key: cmd('P'), run: () => setQuick({ kind: 'files', text: '' }) },
    { label: 'Go to Line…', key: 'Ctrl G', off: !file, run: () => setQuick({ kind: 'files', text: ':' }) },
    { label: 'Find in This File', key: cmd('F'), off: !file, run: () => act('actions.find') },
    { label: 'Replace in This File', key: mac ? '⌥⌘F' : 'Ctrl H', off: !file, run: () => act('editor.action.startFindReplaceAction') },
    { label: 'Find in Files', key: cmd('Shift F'), run: () => toView('search') },
    { label: 'Format Document', key: mac ? '⇧⌥F' : 'Shift Alt F', off: !editor.current?.getAction('editor.action.formatDocument')?.isSupported(), run: () => act('editor.action.formatDocument') },
    { label: 'See Changes in This File', off: !path || !st?.files.some((f) => f.path === path), run: () => path && s.go({ kind: 'diff', path }) },
    { label: 'Undo Changes in This File…', off: !path || !st?.files.some((f) => f.path === path), run: () => setAsking({ kind: 'discard', files: st!.files.filter((f) => f.path === path) }) },
    { label: 'New File…', run: () => (setView('files'), lay({ side: true }), setNaming({ kind: 'file', folder: path ? dirName(path) : '' })) },
    { label: 'New Folder…', run: () => (setView('files'), lay({ side: true }), setNaming({ kind: 'folder', folder: '' })) },
    { label: 'Switch Branch…', run: git.branches },
    { label: 'Sync Changes', off: !st?.remote, run: sync },
    { label: 'Pull', off: !st?.remote || !st.upstream, run: () => void pull() },
    { label: 'Push…', off: !st?.remote || !st.head, run: () => setAsking({ kind: 'push', got: 0 }) },
    { label: 'Show Explorer', key: cmd('Shift E'), run: () => toView('files') },
    { label: 'Show Source Control', key: cmd('Shift G'), run: () => toView('git') },
    { label: 'Show Problems', key: cmd('Shift M'), run: () => toPane('problems') },
    { label: 'Show Terminal', key: 'Ctrl `', run: () => toPane('terminal') },
    { label: 'Ask an Agent', key: mac ? '⌃⌘I' : 'Ctrl Alt I', run: () => (lay({ chat: true }), setChatAsk((n) => n + 1)) },
    { label: 'Toggle Side Bar', key: cmd('B'), run: () => lay({ side: !layout.side }) },
    { label: 'Close Tab', key: cmd('W'), run: () => close(s.at) },
    { label: 'Open Another Project…', run: onAdd },
    ...(file && editor.current
      ? editor.current
          .getSupportedActions()
          .filter((a) => a.label && !/^(vs\.|editor\.action\.(quickCommand|gotoLine|inspectTokens|startFindReplaceAction|formatDocument)|actions\.find$)/.test(a.id) && a.isSupported())
          .map((a) => ({ label: a.label, run: () => act(a.id) }))
      : []),
  ];

  /* Shortcuts, from anywhere in this window and ahead of the desktop's. */
  const onKeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  onKeyRef.current = (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const inShell = (e.target as Element | null)?.closest?.('.xterm') !== null && (e.target as Element | null)?.closest !== undefined;
    if (e.ctrlKey && (k === '`' || e.code === 'Backquote')) return toPane('terminal'), true;
    // A shell keeps its own keys: Ctrl P is the last command there. With Shift, or with ⌘, they are the window's.
    if ((inShell && !mac && !e.shiftKey) || !(mod || (e.ctrlKey && k === 'g'))) return false;
    if (e.altKey) {
      if (k === 's') return void s.saveAll(), true;
      if (k === 'i') return lay({ chat: true }), setChatAsk((n) => n + 1), true;
      return false;
    }
    if (e.shiftKey) {
      const run = { p: () => setQuick({ kind: 'commands', text: '' }), e: () => toView('files'), f: () => toView('search'), g: () => toView('git'), m: () => toPane('problems') }[k];
      return run ? (run(), true) : false;
    }
    const run = {
      s: () => (path && s.at.kind !== 'welcome' ? void s.save(path) : undefined),
      p: () => setQuick({ kind: 'files', text: '' }),
      g: () => file && setQuick({ kind: 'files', text: ':' }),
      b: () => lay({ side: !layout.side }),
      j: () => lay({ panel: !layout.panel }),
      w: () => close(s.at),
    }[k];
    return run ? (run(), true) : false;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const at = e.target as Element;
      const loose = front && (at.contains(root.current) || !at.closest?.('.p-win, input, textarea, [contenteditable], [role="dialog"]'));
      if (!(root.current?.contains(at) || loose) || at.closest?.('.p-st-sheet')) return;
      if (!onKeyRef.current(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [front]);

  const drag = (which: 'sideW' | 'chatW' | 'panelH') => (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    const el = e.currentTarget;
    const from = { x: e.clientX, y: e.clientY, was: layout[which] };
    el.setPointerCapture(e.pointerId);
    const [lo, hi] = which === 'panelH' ? [110, 520] : which === 'chatW' ? [260, 560] : [170, 480];
    const move = (ev: PointerEvent): void => {
      const by = which === 'panelH' ? from.y - ev.clientY : which === 'chatW' ? from.x - ev.clientX : ev.clientX - from.x;
      lay({ [which]: Math.min(hi, Math.max(lo, from.was + by)) });
    };
    const up = (): void => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const menuAt = (e: React.MouseEvent<HTMLElement>, rows: MenuRow[], up = false): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const box = stage().getBoundingClientRect();
    setMenu({ at: { x: r.left - box.left, y: (up ? r.top - rows.length * 30 - 14 : r.bottom + 6) - box.top }, rows });
  };

  /* The right-click menu in the editor, in the design's own menu. */
  const editorMenu = (x: number, y: number): void => {
    const box = stage().getBoundingClientRect();
    const e = editor.current;
    const none = !e?.getSelection() || e.getSelection()!.isEmpty();
    // These two read the file as code, and Monaco does that for these languages only.
    const reads = /^(typescript|javascript)$/.test(model?.getLanguageId() ?? '');
    setMenu({
      at: { x: x - box.left, y: y - box.top },
      rows: [
        { label: 'Cut', note: cmd('X'), disabled: none, run: () => act('editor.action.clipboardCutAction') },
        { label: 'Copy', note: cmd('C'), disabled: none, run: () => act('editor.action.clipboardCopyAction') },
        { label: 'Paste', note: cmd('V'), run: () => act('editor.action.clipboardPasteAction') },
        null,
        ...(reads
          ? [
              { label: 'Go to Definition', note: 'F12', run: () => act('editor.action.revealDefinition') },
              { label: 'Rename Symbol…', note: 'F2', run: () => act('editor.action.rename') },
            ]
          : []),
        { label: 'Change All Occurrences', note: cmd('F2'), run: () => act('editor.action.changeAll') },
        ...(e?.getAction('editor.action.formatDocument')?.isSupported() ? [{ label: 'Format Document', run: () => act('editor.action.formatDocument') }] : []),
        null,
        { label: none ? 'Ask an Agent About This File' : 'Ask an Agent About This', run: () => (lay({ chat: true }), setChatAsk((n) => n + 1)) },
        { label: 'Show All Commands', note: cmd('Shift P'), run: () => setQuick({ kind: 'commands', text: '' }) },
      ],
    });
  };

  const chatting = layout.chat;
  const toggle = (k: 'side' | 'panel' | 'chat', d: string, label: string): JSX.Element => (
    <button type="button" className={p('vtg', layout[k] && 'on')} title={label} aria-label={label} aria-pressed={layout[k]} onClick={() => lay({ [k]: !layout[k] })}>
      <G d={d} s={15} />
    </button>
  );
  const model = file?.model ?? null;

  return (
    <div className={p('wfull lobapp ide vsc')} ref={root} style={{ '--ide-fs': '13px', '--ide-lh': '21px', '--vside': `${layout.sideW}px`, '--vchat': `${layout.chatW}px`, '--vpanel': `${layout.panelH}px` } as React.CSSProperties}>
      <div className={p('vt')}>
        <div className={p('wcrow')}>
          <WindowKeys />
        </div>
        <button type="button" className={p('vcc')} aria-haspopup="menu" aria-label={`Project: ${s.root?.name ?? ''}. Choose another`} onClick={(e) => menuAt(e, projects)}>
          <G i="folder" s={13} />
          <span className={p('clip')}>
            {s.root?.name ?? 'Opening…'}
            {s.root?.agent ? ' · an agent’s copy' : ''}
          </span>
          <G d={DOWN} s={11} />
        </button>
        <span className={p('vt-r')}>
          {toggle('side', 'M4 4h16v16H4zM9 4v16', `Side Bar (${cmd('B')})`)}
          {toggle('panel', 'M4 4h16v16H4zM4 15h16', `Panel (${cmd('J')})`)}
          {toggle('chat', 'M4 4h16v16H4zM15 4v16', 'Chat')}
        </span>
      </div>

      {s.problem ? (
        <Nothing
          i="folder"
          title="This Project Can’t Open"
          action={
            <Btn kind="white" onClick={() => void s.start()}>
              Try Again
            </Btn>
          }
        >
          {s.problem}
        </Nothing>
      ) : (
        <div className={p('vb')}>
          <div className={p('iact')} role="toolbar" aria-label="Views">
            {VIEWS.map(([id, label, key, d]) => (
              <button key={id} type="button" className={p(layout.side && view === id && 'on')} title={`${label} (${cmd(key)})`} aria-label={label} aria-pressed={layout.side && view === id} onClick={() => toView(id)}>
                <G d={d} s={22} w={1.5} />
                {id === 'git' && st?.files.length ? <span className={p('iabadge')}>{st.files.length > 99 ? '99+' : st.files.length}</span> : null}
              </button>
            ))}
          </div>
          {layout.side ? (
            <>
              <div className={p('side lside iside vside')}>
                <div className={p('vsth')}>
                  <span className={p('grow')}>{VIEWS.find(([v]) => v === view)![1]}</span>
                </div>
                <div className={p('vsbody')}>
                  {view === 'files' ? (
                    <Explorer session={s} active={path} naming={naming} setNaming={setNaming} onDelete={(entry) => setAsking({ kind: 'delete', entry })} onTerminal={() => (setPane('terminal'), lay({ panel: true }))} />
                  ) : view === 'search' ? (
                    <SearchSide session={s} focus={searchAsk} />
                  ) : (
                    <GitSide session={s} git={git} active={path} />
                  )}
                </div>
              </div>
              <div className={p('vsash v')} onPointerDown={drag('sideW')} aria-hidden="true" />
            </>
          ) : null}

          <div className={p('lmain')}>
            <div className={p('mh vtabrow')}>
              <div className={p('ltbar vtabs')} role="tablist" aria-label="Open files">
                {s.tabs.map((t) => {
                  const key = tabKey(t);
                  const on = key === tabKey(s.at);
                  const label = t.kind === 'welcome' ? 'Welcome' : t.kind === 'diff' ? `${baseName(t.path)} (Changes)` : baseName(t.path);
                  const dirty = t.kind === 'file' && s.docs.get(t.path)?.dirty;
                  return (
                    <span key={key} className={p('ltb', on && 'on', dirty && 'dirty')} onAuxClick={(e) => e.button === 1 && close(t)}>
                      {t.kind === 'welcome' ? <span className={p('vfi wel')} /> : <FileMark path={t.path} />}
                      <button type="button" role="tab" aria-selected={on} title={t.kind === 'welcome' ? undefined : t.path} onClick={() => s.go(t)}>
                        {label}
                        {dirty ? <span className="sr-only">, not saved</span> : null}
                      </button>
                      <button type="button" className={p('ltx')} aria-label={`Close ${label}`} onClick={() => close(t)}>
                        <G i="x" s={12} />
                      </button>
                    </span>
                  );
                })}
              </div>
              {path ? (
                <div className={p('vea')}>
                  <Btn kind="ghost icon sm" title="More" aria-label="More actions" aria-haspopup="menu" onClick={(e) => menuAt(e, commands.slice(0, 10).map((c) => ({ label: c.label, note: c.key, ...(c.off ? { disabled: true } : {}), run: c.run })))}>
                    <G d="M5 12h.01M12 12h.01M19 12h.01" s={18} w={3} />
                  </Btn>
                </div>
              ) : null}
            </div>
            {path ? (
              <div className={p('icrumb')}>
                {path.split('/').map((step, i, all) => (
                  <span key={i} className={i === all.length - 1 ? undefined : p('muted')}>
                    {i > 0 ? <G d={RIGHT} s={11} /> : null}
                    {step}
                  </span>
                ))}
              </div>
            ) : null}
            {file?.stale ? <Stale session={s} path={file.path} gone={file.stale === 'gone'} dirty={file.dirty} /> : null}
            <Suspense fallback={<div className="os-monaco" aria-busy="true" />}>
              {s.at.kind === 'welcome' ? (
                <Welcome session={s} projects={projects} onNew={() => (setView('files'), lay({ side: true }), setNaming({ kind: 'file', folder: '' }))} onAdd={onAdd} onChat={() => (lay({ chat: true }), setChatAsk((n) => n + 1))} cmd={cmd} />
              ) : s.at.kind === 'diff' ? (
                <Diff key={s.at.path} session={s} path={s.at.path} onDiscard={() => setAsking({ kind: 'discard', files: st?.files.filter((f) => s.at.kind === 'diff' && f.path === s.at.path) ?? [] })} />
              ) : file?.model ? (
                <CodeEditor session={s} doc={file} onReady={(e) => (editor.current = e)} onCursor={setCursor} onMenu={editorMenu} />
              ) : file ? (
                <Nothing i="doc" title={file.why === 'big' ? 'Too Big to Edit Here' : file.why === 'binary' ? 'Not a Text File' : 'Not Safe to Edit Here'}>
                  {file.why === 'big'
                    ? `${baseName(file.path)} is ${formatBytes(file.size)}. Files up to 4 MB open here`
                    : file.why === 'binary'
                      ? `${baseName(file.path)} is ${formatBytes(file.size)} of data with no text to show`
                      : `${baseName(file.path)} isn’t written in UTF-8, so saving it from here could lose letters`}
                </Nothing>
              ) : (
                <div className="os-monaco" aria-busy="true" />
              )}
            </Suspense>
            {layout.panel ? (
              <div className={p('ibot', max && 'max')}>
                <div className={p('vsash h')} onPointerDown={drag('panelH')} aria-hidden="true" />
                <Bottom session={s} pane={pane} setPane={setPane} errors={s.problems.length} max={max} onMax={() => setMax(!max)} onClose={() => lay({ panel: false })} />
              </div>
            ) : null}
          </div>
          {chatting ? (
            <>
              <div className={p('vsash v')} onPointerDown={drag('chatW')} aria-hidden="true" />
              <ChatSide session={s} about={about} focus={chatAsk} onClose={() => lay({ chat: false })} onChanges={(threadId) => onPlace({ repoId: place.repoId, threadId })} />
            </>
          ) : null}
        </div>
      )}

      <div className={p('lstat vstat')}>
        <button type="button" className={p('ist-b vs-pc')} title={s.root?.root} onClick={() => s.root && s.note(s.root.root)}>
          <G i="desk" s={12} />
          This Computer
        </button>
        {st ? (
          <button type="button" className={p('ist-b')} title="Switch or Make a Branch" onClick={git.branches}>
            <G d={GIT.branch} s={13} />
            <span className={p('clip')} style={{ maxWidth: 160 }}>
              {st.branch ?? st.head?.slice(0, 7) ?? 'No commits'}
              {st.files.length ? '*' : ''}
            </span>
          </button>
        ) : null}
        {st?.remote && st.branch ? (
          <button type="button" className={p('ist-b')} title={st.upstream ? `Sync with ${st.remote}` : `Put this branch on ${st.remote}`} disabled={busy !== null} onClick={sync}>
            <Spinning on={busy === 'sync'} d={st.upstream ? GIT.sync : GIT.up} s={13} />
            {st.upstream ? [st.behind ? `${st.behind}↓` : '', st.ahead ? `${st.ahead}↑` : ''].filter(Boolean).join(' ') : 'Publish'}
          </button>
        ) : null}
        <button type="button" className={p('ist-b')} title="Problems" onClick={() => toPane('problems')}>
          <G d={BAD} s={12} />
          {errors}
          <G d={CARE} s={12} />
          {s.problems.length - errors}
        </button>
        <span className={p('grow')} />
        {model ? (
          <>
            <button type="button" className={p('ist-b')} title="Go to Line" onClick={() => setQuick({ kind: 'files', text: ':' })}>
              Ln {cursor.line}, Col {cursor.col}
              {cursor.picked ? ` (${cursor.picked} picked)` : ''}
            </button>
            <button
              type="button"
              className={`${p('ist-b')} os-wide`}
              title="How Far a Tab Goes"
              onClick={(e) =>
                menuAt(
                  e,
                  [
                    ...[2, 4, 8].map((n) => ({ label: `Spaces: ${n}`, on: model.getOptions().insertSpaces && model.getOptions().tabSize === n, run: () => (model.updateOptions({ insertSpaces: true, tabSize: n, indentSize: n }), s.changed()) })),
                    { label: 'Tabs', on: !model.getOptions().insertSpaces, run: () => (model.updateOptions({ insertSpaces: false }), s.changed()) },
                  ],
                  true,
                )
              }
            >
              {model.getOptions().insertSpaces ? `Spaces: ${model.getOptions().indentSize}` : 'Tabs'}
            </button>
            <button
              type="button"
              className={`${p('ist-b')} os-wide`}
              title="Line Endings"
              onClick={(e) => menuAt(e, (['\n', '\r\n'] as const).map((eol) => ({ label: eol === '\n' ? 'LF' : 'CRLF', on: model.getEOL() === eol, run: () => (model.pushEOL(eol === '\n' ? 0 : 1), s.changed()) })), true)}
            >
              {model.getEOL() === '\n' ? 'LF' : 'CRLF'}
            </button>
            <span className="os-wide">{s.languageName(model.getLanguageId())}</span>
          </>
        ) : null}
      </div>

      {quick?.kind === 'branches' ? <Branches session={s} onClose={() => setQuick(null)} onPlace={onPlace} /> : quick ? <Palette session={s} open={quick.kind === 'commands' ? '>' : quick.text} commands={commands} onClose={() => setQuick(null)} /> : null}
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
      {asking ? (
        <Ask
          asking={asking}
          session={s}
          remote={remote}
          onClose={() => setAsking(null)}
          does={{
            save: (tab) => void s.save(tab.path).then((ok) => ok && s.close(tab)),
            lose: (tab) => s.close(tab, true),
            discard: (files) => void discard(files),
            trash: (e) => void trash([e.path]).then((ok) => ok && s.note(`${e.name} is in the Trash`)),
            push: () =>
              void work('sync', async () => {
                const first = !st?.upstream;
                s.took(await s.ask('code.push', {}));
                s.note(first ? `${st?.branch} is on ${remote}` : `Your commits are on ${remote}`);
              }),
            clash: (how) => void pull(how),
            stop: () => void work('sync', async () => void s.took(await s.ask('code.stopMerge', {}))),
          }}
        />
      ) : null}
    </div>
  );
}

/* ================================================================ */

/** The file on disk moved on while there is work here. Nothing was written over; the person says which stays. */
function Stale({ session: s, path, gone, dirty }: { session: CodeSession; path: string; gone: boolean; dirty: boolean }): JSX.Element {
  return (
    <div className="os-stale" role="alert">
      <G d={CARE} s={15} />
      <span className={p('grow')}>
        {gone ? `${baseName(path)} is not on disk any more.` : `${baseName(path)} changed on disk while you were editing it.`} <span className={p('muted')}>{gone ? 'Save it to put it back' : 'Your work is here, and nothing was written over'}</span>
      </span>
      {gone ? null : (
        <Btn kind="ghost sm" onClick={() => void s.take(path)}>
          Use the One on Disk
        </Btn>
      )}
      {gone && !dirty ? (
        <Btn kind="ghost sm" onClick={() => s.close({ kind: 'file', path }, true)}>
          Close
        </Btn>
      ) : null}
      <Btn kind="sm" onClick={() => void s.save(path, true)}>
        {gone ? 'Save It Again' : 'Keep Mine'}
      </Btn>
    </div>
  );
}

function Diff({ session: s, path, onDiscard }: { session: CodeSession; path: string; onDiscard: () => void }): JSX.Element {
  const [before, setBefore] = useState<string | null | undefined>(undefined);
  const change = s.status?.files.find((f) => f.path === path);
  const gone = change?.unstaged === 'D' || change?.staged === 'D';
  useEffect(() => {
    let live = true;
    void (async () => {
      await s.editor();
      const was = await s.ask('code.before', { path: change?.from ?? path }).catch(() => ({ text: null }));
      if (!gone) await s.load(path).catch((e: unknown) => s.say(e));
      if (live) setBefore(was.text);
    })();
    return () => {
      live = false;
    };
  }, [path, s, s.status?.head, gone]);
  const doc = s.docs.get(path);
  return (
    <div className="os-diff">
      <div className={p('idh')}>
        <small className={p('muted grow')}>{!change ? 'Nothing has changed since the last commit' : gone ? 'Deleted since the last commit' : before === null ? 'New since the last commit' : 'What changed since the last commit'}</small>
        {change ? (
          <Btn kind="sm subtle" onClick={onDiscard}>
            Undo These Changes…
          </Btn>
        ) : null}
        {gone ? null : (
          <Btn kind="sm ghost" onClick={() => void s.openFile(path)}>
            Open the File
          </Btn>
        )}
      </div>
      {before === undefined || (!gone && !doc) ? (
        <div className="os-monaco" aria-busy="true" />
      ) : doc && !doc.model ? (
        <Nothing i="doc" title="No Changes to Show">
          {baseName(path)} isn’t text that can be compared here
        </Nothing>
      ) : (
        <CodeDiff session={s} path={path} before={before ?? ''} language={doc?.model?.getLanguageId() ?? 'plaintext'} />
      )}
    </div>
  );
}

function Bottom({ session: s, pane, setPane, errors, max, onMax, onClose }: { session: CodeSession; pane: 'problems' | 'terminal'; setPane: (p: 'problems' | 'terminal') => void; errors: number; max: boolean; onMax: () => void; onClose: () => void }): JSX.Element {
  const shell = pane === 'terminal';
  return (
    <>
      <div className={p('ibh')}>
        <button type="button" className={p(!shell && 'on')} aria-pressed={!shell} onClick={() => setPane('problems')}>
          Problems{errors ? <span className={p('ibadge')}>{errors}</span> : null}
        </button>
        <button type="button" className={p(shell && 'on')} aria-pressed={shell} onClick={() => setPane('terminal')}>
          Terminal
        </button>
        <span className={p('grow')} />
        <Btn kind="ghost icon sm" title={max ? 'Smaller' : 'Larger'} aria-label={max ? 'Make the panel smaller' : 'Make the panel larger'} onClick={onMax}>
          <G d={max ? DOWN : 'M6 15l6-6 6 6'} s={13} />
        </Btn>
        <Btn kind="ghost icon sm" title="Close" aria-label="Close the panel" onClick={onClose}>
          <G i="x" s={13} />
        </Btn>
      </div>
      <div className={p('ibb')}>
        {pane === 'problems' ? (
          s.problems.length ? (
            s.problems.map((x, i) => (
              <button key={i} type="button" className={p('iprob')} data-bad={x.bad || undefined} onClick={() => void s.openFile(x.path, { line: x.line, col: x.col })}>
                <G d={x.bad ? BAD : CARE} s={14} />
                <span className={p('grow')}>{x.text}</span>
                <small className={p('muted')}>
                  {x.path} · line {x.line}
                </small>
              </button>
            ))
          ) : (
            <div className={p('muted iempty')}>No problems in the files you have open. The writing is checked in JavaScript, TypeScript, JSON, CSS and HTML</div>
          )
        ) : null}
        <ProjectShell session={s} on={pane === 'terminal'} />
      </div>
    </>
  );
}

/** A shell in the project's folder: one of the Terminal's own, so it is there too. */
function ProjectShell({ session: s, on }: { session: CodeSession; on: boolean }): JSX.Element | null {
  const actions = useActions();
  const [info, setInfo] = useState<(TerminalInfo & { scrollback?: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const asked = useRef(-1);
  const at = s.root?.root;
  useEffect(() => {
    if (!on || !at || asked.current === again) return;
    asked.current = again;
    void (async () => {
      try {
        const list = await actions.transport.request('terminal.list', {});
        const had = list.terminals.find((t) => t.cwd === at && !t.exited);
        setInfo(had ?? (await actions.transport.request('terminal.open', { ...s.place, cols: 100, rows: 12 })));
        setProblem(null);
      } catch (err) {
        setProblem(err instanceof Error ? err.message : String(err));
      }
    })();
  }, [on, at, again, actions, s]);
  useEffect(() => {
    if (!info) return undefined;
    const offs = [
      actions.listen('terminal.closed', ({ terminalId }) => terminalId === info.terminalId && setInfo(null)),
      actions.listen('terminal.exit', ({ terminalId }) => terminalId === info.terminalId && setInfo({ ...info, exited: true })),
    ];
    return () => offs.forEach((off) => off());
  }, [info, actions]);
  if (problem) return on ? <div className={p('muted iempty')}>{problem}</div> : null;
  return (
    <>
      {info ? (
        <div className="os-old term__body os-codeterm" hidden={!on}>
          <Shell key={info.terminalId} info={info} visible={on} />
        </div>
      ) : null}
      {on && (!info || info.exited) && asked.current === again && at ? (
        <div className={p('iempty')}>
          <Btn kind="sm" onClick={() => (setInfo(null), setAgain((n) => n + 1))}>
            New Terminal
          </Btn>
        </div>
      ) : null}
    </>
  );
}

/* ---------------------------- go to file, and every command ---------------------------- */

function Palette({ session: s, open, commands, onClose }: { session: CodeSession; /** What is already typed: `>` for commands, `:` for a line. */ open: string; commands: Array<{ label: string; key?: string; run: () => void; off?: boolean }>; onClose: () => void }): JSX.Element {
  const [text, setText] = useState(open);
  const [files, setFiles] = useState<string[]>(s.files ?? []);
  const [at, setAt] = useState(0);
  useEffect(() => void s.allFiles().then(setFiles, (e: unknown) => s.say(e)), [s]);
  const inFile = s.at.kind === 'file' ? s.at.path : null;
  const line = /^:(\d*)$/.exec(text);
  const recent = s.tabs.flatMap((t) => (t.kind === 'file' ? [t.path] : [])).reverse();
  const rows: Array<{ key: string; label: string; note: string; path?: string; run: () => void }> = text.startsWith('>')
    ? closest(text.slice(1), commands.filter((c) => !c.off), (c) => c.label, 40).map((c) => ({ key: c.label, label: c.label, note: c.key ?? '', run: c.run }))
    : line
      ? inFile
        ? [{ key: 'line', label: line[1] ? `Go to line ${line[1]}` : 'Type a line number', note: baseName(inFile), run: () => line[1] && void s.openFile(inFile, { line: Math.max(1, Number(line[1])) }) }]
        : []
      : closest(text, text.trim() ? files : [...recent, ...files.filter((f) => !recent.includes(f))], (f) => f, 40).map((f) => ({ key: f, label: baseName(f), note: dirName(f), path: f, run: () => void s.openFile(f) }));
  const i = Math.min(at, Math.max(0, rows.length - 1));
  const pick = (k: number): void => {
    const r = rows[k];
    onClose();
    // After this has gone, so the editor can take the keyboard.
    if (r) setTimeout(r.run);
  };
  return (
    <>
      <div className={p('ipal-scrim')} onMouseDown={onClose} />
      <div className={p('ipal')} role="dialog" aria-label={text.startsWith('>') ? 'Commands' : 'Go to file'}>
        <input
          autoFocus
          value={text}
          placeholder="Go to a file, or type > for a command and : for a line"
          aria-label="Go to a file"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            setText(e.target.value);
            setAt(0);
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setAt((i + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % Math.max(1, rows.length));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              pick(i);
            } else if (e.key === 'Escape') onClose();
          }}
        />
        <div className={p('ipal-l')} role="listbox">
          {rows.map((r, k) => (
            <button key={r.key} type="button" role="option" aria-selected={k === i} className={p(k === i && 'on')} ref={k === i ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} onClick={() => pick(k)}>
              {r.path ? <FileMark path={r.path} /> : null}
              <span className={p('grow clip')}>{r.label}</span>
              <small className={p('muted clip')}>{r.note}</small>
            </button>
          ))}
          {rows.length ? null : <div className={p('muted iempty')}>{line ? 'Open a file first' : 'Nothing matches'}</div>}
        </div>
      </div>
    </>
  );
}

function Branches({ session: s, onClose, onPlace }: { session: CodeSession; onClose: () => void; onPlace: (p: CodePlace) => void }): JSX.Element {
  const [all, setAll] = useState<CodeBranch[] | null>(null);
  const [text, setText] = useState('');
  useEffect(() => void s.ask('code.branches', {}).then((r) => setAll(r.branches), (e: unknown) => (s.say(e), onClose())), [s]);
  const q = text.trim().toLowerCase();
  const list = (all ?? []).filter((b) => !q || b.name.toLowerCase().includes(q) || b.subject.toLowerCase().includes(q));
  const name = branchName(text);
  const fresh = name && !(all ?? []).some((b) => b.name === name) ? name : null;
  const agent = s.root?.agent ?? false;
  const go = (to: string, make: boolean): void => {
    onClose();
    if (s.dirty().length) return s.note('Save your files first, so nothing is lost');
    void s.ask('code.switch', { name: to, ...(make ? { make } : {}) }).then(
      (status) => {
        s.took(status);
        void s.look();
        s.note(make ? `New branch ${to}` : `On ${to}`);
      },
      (e: unknown) => s.say(e),
    );
  };
  return (
    <>
      <div className={p('ipal-scrim')} onMouseDown={onClose} />
      <div className={p('ipal gt-pop')} role="dialog" aria-label="Branches">
        <input
          autoFocus
          value={text}
          placeholder={agent ? 'This copy is an agent’s, and stays on its branch' : 'Find a branch, or name a new one'}
          aria-label="Find a branch, or name a new one"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && !agent) {
              e.preventDefault();
              if (fresh) go(fresh, true);
              else if (list[0] && !list[0].current) go(list[0].name, false);
            }
          }}
        />
        <div className={p('ipal-l')}>
          {fresh && !agent ? (
            <button type="button" className={p('on')} onClick={() => go(fresh, true)}>
              <G i="plus" s={15} />
              <span className={p('grow clip')}>
                New branch <b>{fresh}</b>
              </span>
              <small className={p('muted')}>from {s.status?.branch ?? 'here'}</small>
            </button>
          ) : null}
          {list.map((b) => (
            <div key={b.name} className={p('gt-br', b.current && 'cur')}>
              <button type="button" disabled={agent && !b.current} onClick={() => (b.threadId ? (onClose(), onPlace({ repoId: s.place.repoId, threadId: b.threadId })) : b.current ? onClose() : go(b.name, false))}>
                <G {...(b.current ? { i: 'check' as const } : { d: GIT.branch })} s={15} />
                <span className={p('grow clip')}>{b.threadId ? b.subject : b.name}</span>
                <small className={p('muted clip')}>{b.current ? 'You’re here' : b.threadId ? 'An agent’s copy' : b.remote ? `On ${s.status?.remote ?? 'the shared copy'}` : formatRelative(b.date)}</small>
              </button>
            </div>
          ))}
          {all && !list.length && !fresh ? <div className={p('muted iempty')}>No branches yet</div> : null}
        </div>
      </div>
    </>
  );
}

/* ---------------------------- before it happens ---------------------------- */

interface Does {
  save: (t: Extract<Tab, { kind: 'file' }>) => void;
  lose: (t: Extract<Tab, { kind: 'file' }>) => void;
  discard: (f: CodeChanged[]) => void;
  trash: (e: CodeEntry) => void;
  push: () => void;
  clash: (how: 'mine' | 'theirs' | 'hand') => void;
  stop: () => void;
}
function Ask({ asking: a, session: s, remote, onClose, does }: { asking: NonNullable<Asking>; session: CodeSession; remote: string; onClose: () => void; does: Does }): JSX.Element {
  const then = (run: () => void) => (): void => {
    onClose();
    run();
  };
  const no = (label = 'Cancel'): JSX.Element => (
    <Btn kind="ghost" onClick={onClose}>
      {label}
    </Btn>
  );
  const grow = <span className={p('grow')} />;
  if (a.kind === 'close') {
    return (
      <Sheet
        label="Save before closing"
        title={`Save ${baseName(a.tab.path)} Before Closing?`}
        onClose={onClose}
        onSubmit={then(() => does.save(a.tab))}
        foot={
          <>
            <Btn kind="ghost" onClick={then(() => does.lose(a.tab))}>
              Don’t Save
            </Btn>
            {grow}
            {no()}
            <Btn kind="white" type="submit" data-first>
              Save
            </Btn>
          </>
        }
      >
        <p className={p('muted')}>What you typed since the last save is lost if you don’t</p>
      </Sheet>
    );
  }
  if (a.kind === 'discard') {
    const fresh = a.files.filter((f) => f.unstaged === 'U' || f.staged === 'A').length;
    const n = a.files.length;
    return (
      <Sheet
        label="Undo changes"
        title={n === 1 ? `Undo Your Changes to ${baseName(a.files[0]!.path)}?` : `Undo Your Changes to ${n} Files?`}
        onClose={onClose}
        onSubmit={then(() => does.discard(a.files))}
        foot={
          <>
            {grow}
            {no()}
            <Btn kind="white" type="submit" data-first>
              Undo Changes
            </Btn>
          </>
        }
      >
        <p className={p('muted')}>
          {fresh === n ? (n === 1 ? 'It is new, so it goes to the Trash' : 'They are new, so they go to the Trash') : `${n === 1 ? 'It goes' : 'They go'} back to the last commit${fresh ? `. ${fresh} new ${fresh === 1 ? 'file goes' : 'files go'} to the Trash` : ''}`}
        </p>
      </Sheet>
    );
  }
  if (a.kind === 'delete') {
    return (
      <Sheet
        label="Delete"
        title={`Move ${a.entry.name} to the Trash?`}
        onClose={onClose}
        onSubmit={then(() => does.trash(a.entry))}
        foot={
          <>
            {grow}
            {no()}
            <Btn kind="white" type="submit" data-first>
              Move to Trash
            </Btn>
          </>
        }
      >
        <p className={p('muted')}>{a.entry.kind === 'folder' ? 'The folder and everything in it. You can put it back from the Trash' : 'You can put it back from the Trash'}</p>
      </Sheet>
    );
  }
  if (a.kind === 'stop') {
    return (
      <Sheet
        label="Stop the merge"
        title="Stop the Merge?"
        onClose={onClose}
        onSubmit={then(does.stop)}
        foot={
          <>
            {grow}
            {no('Keep Going')}
            <Btn kind="white" type="submit" data-first>
              Stop the Merge
            </Btn>
          </>
        }
      >
        <p className={p('muted')}>Your files go back to how they were before you pulled. What you settled since is lost</p>
      </Sheet>
    );
  }
  if (a.kind === 'clash') {
    const one = a.files.length === 1;
    return (
      <Sheet label="Both sides changed the same lines" title={`You and ${a.from === 'the shared copy' ? 'the Shared Copy' : a.from} Both Changed ${one ? baseName(a.files[0]!) : `${a.files.length} Files`}`} onClose={onClose} foot={<>{no('Decide Later')}</>}>
        <div className={p('gt-op')}>
          {(
            [
              ['hand', 'Settle It in the Editor', 'Both versions are put in the file, marked, and you keep the lines you want'],
              ['mine', 'Keep Mine', 'Where the same lines changed, yours win. Everything else comes in'],
              ['theirs', 'Use Theirs', 'Where the same lines changed, theirs win. Everything else of yours stays'],
            ] as const
          ).map(([how, name, note], i) => (
            <button key={how} type="button" {...(i === 0 ? { 'data-first': true } : {})} onClick={then(() => does.clash(how))}>
              <span className={p('two')}>
                <b>{name}</b>
                <small className={p('muted')}>{note}</small>
              </span>
            </button>
          ))}
        </div>
        <p className={p('muted')}>Nothing has been changed yet{one ? '' : `: ${a.files.slice(0, 4).map(baseName).join(', ')}${a.files.length > 4 ? ` and ${a.files.length - 4} more` : ''}`}</p>
      </Sheet>
    );
  }
  const st = s.status;
  const n = st?.upstream ? st.ahead : 0;
  return (
    <Sheet
      label={`Send to ${remote}`}
      title={n ? `Send ${n} ${n === 1 ? 'Commit' : 'Commits'} to ${remote}?` : `Put ${st?.branch ?? 'This Branch'} on ${remote}?`}
      onClose={onClose}
      onSubmit={then(does.push)}
      foot={
        <>
          {grow}
          {no('Not Now')}
          <Btn kind="gold" type="submit" data-first>
            Approve
          </Btn>
        </>
      }
    >
      <p className={p('muted')}>
        {a.got ? `You already have the ${a.got === 1 ? 'new commit' : `${a.got} new commits`} from ${remote}. ` : ''}
        {st?.remotePath ? `${st.remotePath} · ${st.branch}. ` : ''}Your code leaves this computer. Anyone who can see the repository will see it
      </p>
    </Sheet>
  );
}

function Welcome({ session: s, projects, onNew, onAdd, onChat, cmd }: { session: CodeSession; projects: MenuRow[]; onNew: () => void; onAdd: () => void; onChat: () => void; cmd: (k: string) => string }): JSX.Element {
  const others = projects.filter((r): r is NonNullable<MenuRow> => r !== null && !r.on && !r.label.endsWith('…')).slice(0, 5);
  const start: Array<[string, string, () => void]> = [
    ['New File…', 'M12 5v14M5 12h14', onNew],
    ['Open Another Project…', 'M4 4h6l2 2h8v13H4z', onAdd],
    ['Ask an Agent', 'M4 5h16v11H8l-4 4z', onChat],
  ];
  return (
    <div className={p('vwel')}>
      <div className={p('vwel-in')}>
        <div className={p('vwel-h')}>
          <span className={p('vwel-mark')} />
          <span>
            <b>Lobstack Code</b>
            <small className={p('muted')}>Any code on this computer, with an agent beside you</small>
          </span>
        </div>
        <div className={p('vwel-cols')}>
          <div>
            <div className={p('vwel-t')}>Start</div>
            {start.map(([label, d, run]) => (
              <button key={label} type="button" className={p('vwel-a')} onClick={run}>
                <G d={d} s={15} />
                <span>{label}</span>
              </button>
            ))}
            {others.length ? (
              <>
                <div className={p('vwel-t')} style={{ marginTop: 22 }}>
                  Projects
                </div>
                {others.map((r) => (
                  <button key={r.label} type="button" className={p('vwel-r')} onClick={r.run}>
                    <span>{r.label}</span>
                    {r.note ? <small className={p('muted')}>{r.note}</small> : null}
                  </button>
                ))}
              </>
            ) : null}
          </div>
          <div>
            <div className={p('vwel-t')}>{s.root?.name ?? 'This Project'}</div>
            <p className={p('muted')} style={{ overflowWrap: 'anywhere', margin: 0 }}>
              {s.root?.root}
            </p>
            <div className={p('vwel-keys')}>
              {[
                ['Show All Commands', cmd('Shift P')],
                ['Go to File', cmd('P')],
                ['Find in Files', cmd('Shift F')],
                ['Toggle Terminal', 'Ctrl `'],
              ].map(([label, keys]) => (
                <div key={label}>
                  <span>{label}</span>
                  {keys!.split(' ').map((k) => (
                    <span key={k} className={p('key')}>
                      {k}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
