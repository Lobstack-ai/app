import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CodeBranch, CodeChanged, CodeEntry, CodePlace, CodePull, CodeWay } from '@harness/core';
import { folderOf, inside } from '../os/files/look.js';
import { useActions, useAppState } from '../../state/app.js';
import { formatRelative } from '../../lib/format.js';
import { runMenuCommand } from '../../lib/menuCommands.js';
import { isMacPlatform } from '../../lib/shortcuts.js';
import { useShown } from '../web/useWeb.js';
import { CodingLogo } from '../ModelPicker.js';
import { planWords, useModels } from '../models.js';
import { G, p } from '../p.js';
import { Btn, Pop, WindowKeys, stage, type MenuRow } from '../parts.js';
import { lettersOf } from '../shell/Launch.js';
import { starter } from './astac.js';
import { Bottom, type Pane } from './Bottom.js';
import { ChatSide } from './ChatSide.js';
import type { Attached } from './words.js';
import { useCoder } from './coder.js';
import type { EditorHandle } from './Editor.js';
import { Customize, Menu, menuFrom, Welcome, type Item, type MenuAt } from './Frame.js';
import { canPull, GitSide, ticked, useLog, wordsFor, type GitDoes } from './GitSide.js';
import { lineHeight, setLook, useLook, WIDTHS } from './look.js';
import { Branches, Palette } from './Palettes.js';
import { BAD, CARE, DOWN, FILE, FileMark, GIT, None, RIGHT, Spinning, Trouble } from './parts.js';
import { DebugBar, RunSide } from './Debug.js';
import { canDebug, type Program } from './programs.js';
import { PackSide, runTests, TestSide } from './RunSides.js';
import { baseName, dirName, isAstac, sessionFor, tabKey, type Tab } from './session.js';
import { Ask, useGitHub, type Asking, type Does, type OpenTab } from './Sheets.js';
import { Explorer, SearchSide, type Naming } from './Sides.js';
import { CantEdit, Diff, Stale } from './Views.js';
import { useAsked, useTellBar } from '../windowAsk.js';
import './code.css';
import './panels.css';

/**
 * Lobstack Code: the design's own window, for real. The files are the ones on
 * this computer, the editor is Monaco, git is git, and the terminal is a shell
 * in the project. Nothing leaves this computer without a yes.
 */

const CodeEditor = lazy(() => import('./Editor.js').then((m) => ({ default: m.CodeEditor })));

type View = 'files' | 'search' | 'git' | 'debug' | 'tests' | 'ext';
const VIEWS: ReadonlyArray<readonly [View, string, string, string]> = [
  ['files', 'Explorer', 'Shift E', FILE],
  ['search', 'Search', 'Shift F', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5'],
  ['git', 'Source Control', 'Shift G', GIT.branch],
  ['debug', 'Run and Debug', 'Shift D', 'M8 5v14l11-7zM4 4v16'],
  ['tests', 'Testing', '', 'M9 3h6M10 3v6L5 19a1 1 0 0 0 1 2h12a1 1 0 0 0 1-2l-5-10V3'],
  ['ext', 'Packages', 'Shift X', 'M4 4h7v7H4zM13 13h7v7h-7zM4 13h7v7H4zM16.5 3.5l4 4-4 4-4-4z'],
];
const GEAR =
  'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z';
const PLAY = 'M7 5v14l11-7z';
const DOTS = 'M5 12h.01M12 12h.01M19 12h.01';
const IN = 'M12 4v11M7 10l5 5 5-5M5 20h14';
const OUT = 'M12 20V9M7 14l5-5 5 5M5 4h14';

type Quick = { kind: 'files' | 'commands' | 'branches'; text: string; from?: string } | null;
interface Command {
  label: string;
  key?: string;
  run: () => void;
  off?: boolean;
}

/** The design's own rules for each look. */
const THEMES = { lobstack: '', midnight: p('cz-midnight'), paper: p('cz-paper'), contrast: p('cz-contrast') } as const;

/** The width where the design puts Chat away (prototype.css has the same number). */
const SMALL = 860;
/** Which view, and what is waiting, kept while the window is closed. */
let lastView: View = 'files';

export interface IdeProps {
  /** Null before any project is open. */
  place: CodePlace | null;
  front: boolean;
  /** Why the project that was asked for can't open. */
  trouble?: string | null;
  onPlace: (place: CodePlace) => void;
  /** Asked for from a conversation: this file, at this line. */
  reveal?: { path: string; line: number | null; changes?: boolean | undefined } | null;
}

export function CodeIde({ place, front, trouble = null, onPlace, reveal }: IdeProps): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const models = useModels();
  const mac = isMacPlatform();
  const look = useLook();
  const s = useMemo(() => sessionFor(place, actions), [place?.repoId, place?.threadId, actions]);
  useSyncExternalStore(s.subscribe, s.snapshot, s.snapshot);
  const coder = useCoder(s);
  const github = useGitHub();
  const root = useRef<HTMLDivElement>(null);
  const shown = useShown(root);
  const empty = !place;

  /* In a small window Chat lies over the code, so there it opens when asked for and that isn't kept. */
  const [small, setSmall] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => setSmall(el.offsetWidth > 0 && el.offsetWidth <= SMALL));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const chat = small ? over : look.agentPos !== 'hidden';
  const showChat = (on: boolean): void => {
    if (small) setOver(on);
    else setLook({ agentPos: on ? (look.agentPos === 'hidden' ? 'right' : look.agentPos) : 'hidden' });
  };

  const [view, setViewNow] = useState<View>(lastView);
  const setView = (v: View): void => {
    lastView = v;
    setViewNow(v);
  };
  const [searchAsk, setSearchAsk] = useState(0);
  const [finding, setFinding] = useState({ more: false, swap: false });
  const [chatAsk, setChatAsk] = useState<{ words?: string; seq: number }>({ seq: 0 });
  const [pane, setPane] = useState<Pane>('terminal');
  const [max, setMax] = useState(false);
  const [zen, setZen] = useState(false);
  const [split, setSplit] = useState<string | null>(null);
  const [customize, setCustomize] = useState(false);
  const [quick, setQuick] = useState<Quick>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [naming, setNaming] = useState<Naming>(null);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [menu2, setMenu2] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1, picked: 0 });
  const [busy, setBusy] = useState<GitDoes['busy']>(null);
  const [pr, setPr] = useState<CodePull | null>(null);
  const editor = useRef<EditorHandle | null>(null);

  useEffect(() => {
    if (place && !s.root) void s.start();
  }, [s, place]);
  useEffect(() => {
    if (!reveal) return;
    if (reveal.changes) s.go({ kind: 'diff', path: reveal.path });
    else void s.openFile(reveal.path, reveal.line ? { line: reveal.line } : undefined);
  }, [reveal, s]);
  /* Without a Welcome page, the window opens on the file that was open last. */
  const opened = useRef(s.root !== null);
  useEffect(() => {
    if (opened.current || !s.root) return;
    opened.current = true;
    const t = setTimeout(() => {
      const last = s.tabs.find((x) => x.kind === 'file');
      if (!look.welcome && last && s.at.kind === 'welcome') {
        s.tabs = s.tabs.filter((x) => x.kind !== 'welcome');
        s.go(last);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [s, s.root, look.welcome]);
  /* An agent may be writing in the same folder: look again every couple of seconds while this can be seen. */
  useEffect(() => {
    if (!shown || !s.root) return undefined;
    void s.look();
    const t = setInterval(() => void s.look(), 2_500);
    return () => clearInterval(t);
  }, [shown, s, s.root]);

  const file = s.at.kind === 'file' ? s.docs.get(s.at.path) : undefined;
  const path = s.at.kind === 'welcome' ? null : s.at.path;
  const astac = s.at.kind === 'file' && isAstac(s.at.path) ? s.at.path : null;
  const st = s.status;
  const problems = [...s.problems, ...s.far.filter((x) => !s.docs.has(x.path))];
  const errors = problems.filter((x) => x.bad).length;
  const ask = (words?: string): void => {
    showChat(true);
    setChatAsk((x) => ({ ...(words ? { words } : {}), seq: x.seq + 1 }));
  };
  const openSheet = (tab: OpenTab, browse = false): void => setAsking({ kind: 'open', tab, browse });

  /* ---------------------------- git ---------------------------- */

  const { commits } = useLog(s);
  const fresh = commits.filter((c) => c.local);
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

  /* The branch's pull request: looked at when the branch or its commits change, and while its checks run. */
  const branch = st?.branch ?? null;
  const onHub = github.connector !== null && st?.remote === 'GitHub' && branch !== null && Boolean(st.upstream);
  const readPr = useCallback(async (): Promise<void> => {
    setPr(await s.ask('code.pr', {}).catch(() => null));
  }, [s]);
  useEffect(() => {
    if (onHub && !/^(main|master)$/.test(branch ?? '')) void readPr();
    else setPr(null);
  }, [readPr, onHub, branch, st?.head, st?.ahead]);
  useEffect(() => {
    if (!shown || pr?.state !== 'open' || pr.checks !== 'running') return undefined;
    const t = setInterval(() => void readPr(), 15_000);
    return () => clearInterval(t);
  }, [shown, pr, readPr]);

  const pull = (clash?: 'mine' | 'theirs' | 'both' | 'hand', then: 'push' | 'say' = 'push'): Promise<boolean> =>
    work('sync', async () => {
      const { status, result } = await s.ask('code.pull', clash ? { clash } : {});
      s.took(status);
      if (result.did === 'clash') return setAsking({ kind: 'clash', files: result.files, who: result.who, yours: result.yours, theirs: result.theirs });
      if (result.did === 'settle') {
        showView('git');
        await s.openFile(result.files[0]!);
        return s.note(`Keep the lines you want in ${result.files.length === 1 ? baseName(result.files[0]!) : `${result.files.length} files`}, then commit`);
      }
      const got = result.did === 'pulled' ? result.commits : 0;
      if (then === 'push' && status.ahead > 0) return setAsking({ kind: 'push', got });
      s.note(got ? `Got ${got} commit${got > 1 ? 's' : ''} from ${remote}. You’re up to date` : 'Already up to date');
    });
  const sync = (): void => {
    if (!st?.remote) return setAsking(github.connector ? { kind: 'put' } : { kind: 'gh', then: 'put' });
    if (s.dirty().length) return s.note('Save your files first, so nothing is left out');
    if (!st.upstream) return setAsking({ kind: 'push', got: 0 });
    void pull();
  };
  const undoCommit = (): void =>
    void s.ask('code.uncommit', {}).then(
      (r) => {
        s.message = r.message;
        s.took(r.status);
        s.changed();
        s.note('That commit is undone. Your changes are back, and nothing was lost');
      },
      (e: unknown) => s.say(e),
    );
  const switchTo = (name: string, how?: 'bring' | 'leave'): void => {
    void (async () => {
      if (name === s.status?.branch) return;
      if (s.dirty().length && !(await s.saveAll())) return;
      await s.look();
      const files = s.status?.files.map((f) => f.path) ?? [];
      const from = s.status?.branch ?? 'the last branch';
      try {
        if (files.length && !how) return setAsking({ kind: 'move', to: name, files, bad: (await s.ask('code.clashes', { name })).files });
        s.took(await s.ask('code.switch', { name, ...(how === 'leave' ? { leave: true } : {}) }));
        await s.look();
        const n = files.length;
        s.note(`On ${name}${how === 'bring' && n ? `, with your ${n === 1 ? 'change' : `${n} changes`}` : how === 'leave' && n ? `. Your ${n === 1 ? 'change is' : 'changes are'} waiting on ${from}` : ''}`);
      } catch (err) {
        s.say(err);
        void s.look();
      }
    })();
  };
  const makeBranch = (name: string, from?: string): void =>
    void (async () => {
      const was = s.status?.branch ?? 'here';
      const n = s.status?.files.length ?? 0;
      try {
        s.took(await s.ask('code.switch', { name, make: true, ...(from ? { from } : {}) }));
        s.note(`New branch ${name}, from ${from ? from.slice(0, 7) : was}${n ? '. Your changes came along' : ''}`);
      } catch (err) {
        s.say(err);
      }
    })();
  const deleteBranch = (b: CodeBranch, sure = false): void =>
    void s.ask('code.branch', { do: 'delete', name: b.name, ...(sure ? { sure } : {}) }).then(
      (r) => {
        if (!r.done) return setAsking({ kind: 'branch', branch: b, only: r.only });
        s.note(`${b.name} is deleted on this computer`, { label: 'Undo', run: () => void s.ask('code.branch', { do: 'restore', name: b.name, sha: r.sha }).then(() => s.note(`${b.name} is back`), (e: unknown) => s.say(e)) });
      },
      (e: unknown) => s.say(e),
    );
  const commit = (then?: 'sync'): void =>
    void (async () => {
      if (s.dirty().length && !(await s.saveAll())) return;
      await s.look();
      const files = ticked(s);
      const all = s.status?.files.length ?? 0;
      if (!files.length && !s.status?.merging) return s.note(all ? 'Tick at least one file' : 'Nothing has changed since the last commit');
      const message = wordsFor(s);
      const ok = await work('commit', async () => {
        s.took(await s.ask('code.commit', { message, ...(files.length === all ? { all: true } : { paths: files.map((f) => f.path) }) }));
      });
      if (!ok) return;
      s.message = '';
      s.off.clear();
      if (s.at.kind === 'diff') s.close(s.at);
      s.changed();
      if (then) return sync();
      s.note(`Committed ${files.length === 1 ? baseName(files[0]!.path) : `${files.length} files`} to ${s.status?.branch ?? 'this commit'}`, { label: 'Undo', run: undoCommit });
    })();
  const git: GitDoes = {
    busy,
    github: github.connector !== null,
    pr,
    branches: (from) => setQuick({ kind: 'branches', text: '', ...(from ? { from } : {}) }),
    check: () =>
      void work('check', async () => {
        const status = await s.ask('code.fetch', {});
        s.took(status);
        s.note(status.behind ? `${status.behind} new commit${status.behind > 1 ? 's' : ''} on ${remote}` : `Nothing new on ${remote}`);
      }),
    sync,
    commit,
    discard: (files) => setAsking({ kind: 'discard', files }),
    undoCommit,
    stopMerge: () => setAsking({ kind: 'stop' }),
    track: () =>
      void work('commit', async () => {
        s.took(await s.ask('code.track', {}));
        s.root = await s.ask('code.open', {});
        s.note('This project has a history now. It stays on this computer');
      }),
    put: () => setAsking({ kind: 'put' }),
    connect: () => setAsking({ kind: 'gh', then: st?.remote ? null : 'put' }),
    openPr: () => setAsking({ kind: 'pr' }),
    mergePr: () => setAsking({ kind: 'merge' }),
    toMain: () => switchTo(pr?.into ?? 'main'),
  };

  /** Put things in the Trash, where Files can put them back. */
  const trash = async (paths: string[]): Promise<boolean> => {
    const at = s.root;
    if (!at) return false;
    for (const x of paths) {
      try {
        await actions.transport.request('files.trash', { path: at.root + at.sep + x.split('/').join(at.sep) });
        s.moved(x, null);
      } catch (err) {
        s.say(err);
        await s.refresh();
        return false;
      }
    }
    await s.refresh();
    return true;
  };
  const discard = async (files: CodeChanged[]): Promise<void> => {
    const born = files.filter((f) => f.unstaged === 'U' || f.staged === 'A').map((f) => f.path);
    const back = files.filter((f) => !born.includes(f.path) && f.unstaged !== '!').map((f) => f.path);
    // What each file says now, so one press brings it back.
    const kept: Array<{ path: string; text: string; bom: boolean }> = [];
    try {
      for (const x of back) {
        const now = await s.ask('code.read', { path: x }).catch(() => null);
        if (now && now.text !== null) kept.push({ path: x, text: now.text, bom: now.bom });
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
      if (born.length) await trash(born);
      if (s.at.kind === 'diff' && !s.status?.files.some((f) => s.at.kind === 'diff' && f.path === s.at.path)) s.close(s.at);
    } catch (err) {
      s.say(err);
    }
  };

  /* ---------------------------- running ---------------------------- */

  const b = s.bench;
  const prog = s.programs;
  /** What can be run: asked again for each file, and when git says something changed on the disk. */
  const filesNow = s.status?.files.map((f) => f.path + (f.unstaged ?? f.staged)).join();
  useEffect(() => void prog.look(path), [prog, path, filesNow]);
  const toOutput = (r?: Program): void => {
    if (r) prog.shown = r.info.terminalId;
    setPane('output');
    setLook({ panel: true });
  };
  const withFile = (then: (file: string) => void): void => {
    const f = astac ?? s.tabs.flatMap((t) => (t.kind === 'file' && isAstac(t.path) ? [t.path] : [])).at(-1);
    if (f) return then(f);
    s.note('Open a .astc file first');
  };
  const tryOut = (f: string, debug: boolean): void => {
    s.go({ kind: 'file', path: f });
    toOutput();
    if (debug) showView('debug');
    void b.start(f, debug).then((ok) => {
      const { run } = b;
      if (run?.needs) return;
      if (!ok) return run?.result ? setPane('problems') : undefined;
      if (debug) return prog.pickFrame(0);
      const r = run?.result;
      if (r && !r.ask && !r.stopped) s.note(`${r.who || baseName(f)} finished · ${r.receipts.length} receipt${r.receipts.length === 1 ? '' : 's'}`);
    });
  };
  const runWay = (way: CodeWay, debug = false): void => {
    if (way.missing) return s.note(way.missing);
    toOutput();
    if (debug) showView('debug');
    void prog.start(way, way.kind === 'file' ? path : null, debug);
  };
  /** The one thing Run does here: the way picked, or what the file in front is. */
  const go = (debug: boolean): void => {
    if (empty) return openSheet('pc');
    const way = prog.wayFor(path);
    if (way && debug && !way.debug) return s.note(way.missing ?? 'Debug works for Astac, JavaScript, TypeScript and Python files');
    if (way) return runWay(way, debug);
    if (astac) return tryOut(astac, debug);
    s.note('Open a file to run it');
  };
  const runFile = (): void => (prog.halt ? (prog.halt.why === 'ask' ? toOutput() : void prog.step('go')) : go(false));
  const debugFile = (): void => (prog.busy ? void prog.endDebug() : go(true));
  const canRun = !empty && (astac !== null || prog.wayFor(path) !== null);
  const checkFile = (): void =>
    withFile((f) => {
      setPane('problems');
      setLook({ panel: true });
      void b.check(f).then((c) => c && s.note(c.ok ? 'No problems' : `${c.problems.length} problem${c.problems.length > 1 ? 's' : ''}`));
    });
  const testFile = (): void =>
    withFile((f) => {
      showView('tests');
      void runTests(s, f);
    });
  const stopHere = (line: number): void => {
    if (path && canDebug(path)) return prog.toggle(path, line);
    s.note('Breakpoints work in Astac, JavaScript, TypeScript and Python files');
  };
  const installFile = (): void =>
    withFile((f) => {
      if (!b.agentIn(f)) return s.note(b.checks.get(f)?.ok ? 'There is no agent in this file to install' : 'Fix the problems first, then install it');
      void b.consider(f).then(() => setAsking({ kind: 'install' }));
    });
  const publishFile = (): void => withFile((f) => (b.agentIn(f) ? setAsking({ kind: 'publish', path: f }) : s.note('Fix the problems first, then publish it')));
  const newAstac = (): void => {
    if (empty) return openSheet('new');
    void (async () => {
      const have = new Set(await s.allFiles().catch(() => [] as string[]));
      let i = 1;
      while (have.has(`untitled-${i}.astc`)) i += 1;
      const at = `untitled-${i}.astc`;
      try {
        await s.ask('code.save', { path: at, text: starter('Helper'), hash: null });
        await s.refresh();
        showView('files');
        await s.openFile(at);
      } catch (err) {
        s.say(err);
      }
    })();
  };

  /* ---------------------------- tabs, views and panels ---------------------------- */

  const close = (tab: Tab): void => {
    if (!s.close(tab) && tab.kind === 'file') setAsking({ kind: 'close', tab });
  };
  const closeAll = (): void => {
    for (const t of [...s.tabs]) if (t.kind !== 'welcome' && !s.close(t)) return setAsking({ kind: 'close', tab: t as Extract<Tab, { kind: 'file' }> });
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
  function showView(v: View): void {
    setView(v);
    setLook({ side: true });
    if (v === 'search') setSearchAsk((n) => n + 1);
  }
  const pressView = (v: View): void => (look.side && view === v ? setLook({ side: false }) : showView(v));
  const toPane = (which: Pane): void => {
    if (look.panel && pane === which) return setLook({ panel: false });
    setPane(which);
    setLook({ panel: true });
  };
  const act = (id: string): void => {
    editor.current?.focus();
    void editor.current?.getAction(id)?.run();
  };
  const keys = (): void => void runMenuCommand('help.shortcuts', { actions });
  const newFile = (kind: 'file' | 'folder'): void => {
    if (empty) return openSheet('new');
    showView('files');
    setNaming({ kind, folder: kind === 'file' && path ? dirName(path) : '' });
  };

  /* One file of this computer, from the Viewer: in the project it belongs to, or in its own folder. */
  const openOne = async (path: string): Promise<void> => {
    const home = state.repos.filter((r) => r.kind === 'local' && inside(path, r.remoteUrl)).sort((a, b) => b.remoteUrl.length - a.remoteUrl.length)[0];
    try {
      const repo = home ?? (await actions.transport.request('code.openFolder', { path: folderOf(path) }));
      if (!home) await actions.refreshRepos();
      onPlace({ repoId: repo.id });
      void sessionFor({ repoId: repo.id }, actions).openFile(path.slice(repo.remoteUrl.length).replace(/\\/g, '/').replace(/^\/+/, ''));
    } catch (e) {
      actions.store.toast('warn', e instanceof Error ? e.message : String(e));
    }
  };
  /* What the bar asks of this window. Work here is on the disk once it is saved, so that is what "to your computer" does. */
  const saveOut = (): void => {
    const n = s.dirty().length;
    if (!n) return s.note('Everything here is saved on this computer');
    const [one] = s.dirty();
    void s.saveAll().then((ok) => ok && s.note(`${n === 1 ? baseName(one!.path) : `${n} files`} saved on this computer`));
  };
  useAsked('code', { new: newAstac, find: () => (file ? act('actions.find') : showView('search')), open: () => openSheet('pc', true), save: saveOut, file: (path) => void openOne(String(path)) });
  useTellBar('code', { changed: s.dirty().length > 0 });

  const cmd = (k: string): string => (mac ? `⌘${k.replace('Shift ', '⇧').replace('Alt ', '⌥')}` : `Ctrl ${k}`);
  const changed = path !== null && (st?.files.some((f) => f.path === path) ?? false);
  const commands: Command[] = [
    { label: 'Check this file', off: !astac, run: checkFile },
    { label: prog.halt ? 'Continue' : 'Run', key: 'F5', off: !canRun, run: runFile },
    { label: prog.busy ? 'Stop debugging' : 'Debug', key: 'Shift F5', off: !canRun, run: debugFile },
    { label: 'Add or remove a breakpoint', key: 'F9', off: !path || !canDebug(path), run: () => stopHere(cursor.line) },
    ...prog.ways.filter((w) => w.kind !== 'file').map((w) => ({ label: `Run: ${w.label}`, off: w.missing !== null, run: () => runWay(w) })),
    { label: 'Run tests', off: !astac, run: testFile },
    { label: 'Install as agent', off: !astac, run: installFile },
    { label: 'Publish on the Store', off: !astac, run: publishFile },
    { label: 'Explain this file', off: !file, run: () => ask('Explain this file') },
    { label: 'Show the outline', run: () => showView('files') },
    { label: 'Toggle the bottom panel', key: cmd('J'), run: () => setLook({ panel: !look.panel }) },
    { label: 'Toggle the side panel', key: cmd('B'), run: () => setLook({ side: !look.side }) },
    { label: 'Ask an agent to change this file', key: cmd('Alt I'), run: () => ask() },
    { label: 'Search in the project', key: cmd('Shift F'), run: () => showView('search') },
    { label: 'New file', run: () => newFile('file') },
    { label: 'New folder', run: () => newFile('folder') },
    { label: 'New Astac file', run: newAstac },
    { label: 'Open a project…', run: () => openSheet('pc') },
    { label: 'Open from GitHub…', run: () => openSheet('gh') },
    { label: 'New project…', run: () => openSheet('new') },
    { label: 'Open a folder from your computer…', run: () => openSheet('pc', true) },
    { label: 'Save changed files to your computer…', run: saveOut },
    { label: 'Switch or make a branch…', off: !st || st.untracked === true, run: () => git.branches() },
    { label: 'Commit', off: !st, run: () => (st?.files.length ? commit() : showView('git')) },
    { label: 'Sync with GitHub', off: !st, run: sync },
    { label: 'Get what is new, without sending', off: !st?.upstream, run: () => void pull(undefined, 'say') },
    { label: 'Open a pull request…', off: !canPull(s, git), run: git.openPr },
    { label: 'Undo the last commit', off: commits.length < 2, run: undoCommit },
    { label: 'Save', key: cmd('S'), off: !file?.dirty, run: () => path && void s.save(path) },
    { label: 'Save all', key: cmd('Alt S'), off: !s.dirty().length, run: () => void s.saveAll() },
    { label: 'Go to file…', key: cmd('P'), run: () => setQuick({ kind: 'files', text: '' }) },
    { label: 'Go to line…', key: 'Ctrl G', off: !file, run: () => setQuick({ kind: 'files', text: ':' }) },
    { label: 'Find in this file', key: cmd('F'), off: !file, run: () => act('actions.find') },
    { label: 'Replace in this file', key: mac ? '⌥⌘F' : 'Ctrl H', off: !file, run: () => act('editor.action.startFindReplaceAction') },
    { label: 'Format this file', key: mac ? '⇧⌥F' : 'Shift Alt F', off: !editor.current?.getAction('editor.action.formatDocument')?.isSupported(), run: () => act('editor.action.formatDocument') },
    { label: 'See the changes in this file', off: !changed, run: () => path && s.go({ kind: 'diff', path }) },
    { label: 'Undo the changes in this file…', off: !changed, run: () => setAsking({ kind: 'discard', files: st!.files.filter((f) => f.path === path) }) },
    { label: split ? 'Close split' : 'Split editor', key: cmd('\\'), off: !file, run: () => setSplit(split ? null : path) },
    { label: 'Close all editors', run: closeAll },
    { label: 'Customize layout and theme…', run: () => setCustomize(true) },
    { label: zen ? 'Leave Zen mode' : 'Zen mode', key: 'Ctrl K Z', run: () => setZen(!zen) },
    { label: 'Keyboard shortcuts', key: 'Ctrl K Ctrl S', run: keys },
    ...state.bots
      .filter((x) => !x.archived && x.repoId === place?.repoId && place !== null)
      .map((x) => ({ label: `Talk to ${x.name} in Lobstack`, run: () => void actions.openBot(x.id) })),
    ...(file && editor.current
      ? editor.current
          .getSupportedActions()
          .filter((a) => a.label && !/^(vs\.|editor\.action\.(quickCommand|gotoLine|inspectTokens|startFindReplaceAction|formatDocument)|actions\.find$)/.test(a.id) && a.isSupported())
          .map((a) => ({ label: a.label, run: () => act(a.id) }))
      : []),
  ];

  /* ---------------------------- menus ---------------------------- */

  const drop = (id: string, rows: () => Item[]) => (e: React.MouseEvent<HTMLElement>): void => setMenu(menu?.id === id ? null : menuFrom(id, e, root.current!, rows()));
  const runRows = (): Item[] => [
    { label: 'Run', note: 'F5', run: () => go(false) },
    ...(prog.wayFor(path)?.debug ?? astac !== null ? [{ label: 'Debug', note: 'Shift F5', run: () => go(true) }] : []),
    ...(astac ? ([null, { label: 'Check', run: checkFile }, { label: 'Run Tests', run: testFile }] satisfies Item[]) : []),
    ...(prog.ways.some((w) => w.kind !== 'file') ? [null] : []),
    ...prog.ways.filter((w) => w.kind !== 'file').slice(0, 8).map((w): Item => ({ label: w.label, run: () => runWay(w) })),
  ];
  const moreRows = (): Item[] => [
    ...(astac ? ([{ label: 'Install as Agent…', run: installFile }, { label: 'Publish on the Store…', run: publishFile }, null] satisfies Item[]) : []),
    { label: 'Explain This File', run: () => ask('Explain this file') },
    { label: split ? 'Close Split' : 'Split Editor', note: cmd('\\'), run: () => setSplit(split ? null : path) },
    ...(changed ? ([{ label: 'See What Changed', run: () => path && s.go({ kind: 'diff', path }) }] satisfies Item[]) : []),
    { label: 'Close All Editors', run: closeAll },
  ];
  const gearRows = (): Item[] => [
    { label: 'Command Palette…', note: cmd('Shift P'), run: () => setQuick({ kind: 'commands', text: '' }) },
    { label: 'Customize Layout and Theme…', run: () => setCustomize(true) },
    { label: 'Keyboard Shortcuts', note: 'Ctrl K Ctrl S', run: keys },
    { label: 'Models and Plans…', run: () => actions.store.openSettings('runtime') },
    null,
    { label: zen ? 'Leave Zen Mode' : 'Zen Mode', note: 'Ctrl K Z', run: () => setZen(!zen) },
  ];
  const hubRow: Item = github.connector ? { label: 'Disconnect GitHub', run: () => setAsking({ kind: 'ghout' }) } : { label: 'Connect GitHub…', run: () => setAsking({ kind: 'gh', then: null }) };
  const sideRows = (): Item[] =>
    view === 'files'
      ? [
          { label: 'New File', run: () => newFile('file') },
          { label: 'New Folder', run: () => newFile('folder') },
          null,
          {
            label: 'Collapse Folders',
            run: () => {
              s.open.clear();
              s.open.add('');
              s.changed();
            },
          },
          { label: 'Refresh', run: () => void s.refresh().then(() => s.note('Up to date')) },
        ]
      : view === 'git'
        ? st?.untracked
          ? [{ label: 'Start Tracking Changes', run: git.track }]
          : [
              { label: 'Commit', note: 'Ctrl Enter', run: () => commit() },
              { label: `Sync With ${st?.remote ?? 'GitHub'}`, run: sync },
              { label: `Check ${st?.remote ?? 'GitHub'}`, run: () => (st?.remote ? git.check() : sync()) },
              null,
              { label: 'Switch or Make a Branch…', run: () => git.branches() },
              { label: 'Undo the Last Commit', run: undoCommit },
              ...(st?.files.length ? ([{ label: 'Undo Every Change…', run: () => setAsking({ kind: 'discard', files: st.files }) }] satisfies Item[]) : []),
              null,
              { label: 'Open From GitHub…', run: () => openSheet('gh') },
              hubRow,
            ]
        : view === 'search'
          ? [
              { label: 'Clear Search', run: () => setSearchAsk(-Math.abs(searchAsk) - 1) },
              null,
              { label: `${finding.more ? '✓ ' : ''}Search Options`, run: () => setFinding({ ...finding, more: !finding.more }) },
              { label: `${finding.swap ? '✓ ' : ''}Replace in Files`, run: () => setFinding({ ...finding, swap: !finding.swap }) },
            ]
          : [{ label: 'Refresh', run: () => void s.refresh().then(() => b.checkAll()).then(() => s.note('Up to date')) }];
  const account = state.account?.status === 'ready' ? state.account.account : null;
  const me = account?.name || account?.email || state.workspace?.name || 'You';
  const acctRows = (): Item[] => [
    { label: account?.email ?? me, note: account ? '' : 'On this computer only' },
    { label: `GitHub${github.login ? ` · ${github.login}` : ''}`, note: github.connector ? 'Connected' : 'Not connected' },
    ...(models?.plans ?? []).filter((x) => x.on).map((x): Item => ({ label: `${planWords(x.id).name}${x.plan ? ` ${x.plan}` : ''}`, note: x.used ? `${Math.round(x.used.share * 100)}% used` : 'Connected' })),
    null,
    { label: 'Manage Models and Plans…', run: () => actions.store.openSettings('runtime') },
    hubRow,
  ];
  const whereRows = (): Item[] => [
    { label: '✓ This Computer', note: 'Free', run: () => s.note(s.root ? s.root.root : 'Runs on this computer') },
    { label: 'Lobstack Computer', note: 'Not connected', run: () => s.note('No Lobstack Computer is connected, so this project runs here') },
    { label: 'Lobstack Cloud', note: 'Not for projects yet', run: () => s.note('Projects can’t run in Lobstack Cloud yet, so this one runs here') },
  ];
  const bellRows = (): Item[] => {
    const here = new Set(state.bots.filter((x) => x.repoId === place?.repoId).map((x) => x.id));
    const waits = state.pendingApprovals.filter((a) => here.has(a.botId)).slice(0, 4);
    const r = b.run?.result;
    const rows: Item[] = [
      ...(r && !r.ask ? [{ label: `${r.who || baseName(b.run!.path)} finished · ${r.receipts.length} receipt${r.receipts.length === 1 ? '' : 's'}`, note: r.receipts.at(-1)?.time ?? '' }] : []),
      ...waits.map((a): Item => ({ label: `${state.bots.find((x) => x.id === a.botId)?.name ?? 'An agent'} is waiting for your yes`, note: formatRelative(a.createdAt), run: () => void actions.openThread(a.threadId) })),
    ];
    return [...(rows.length ? rows : [{ label: 'Nothing new' }]), null, { label: 'Open Receipts', run: () => (setPane('receipts'), setLook({ panel: true })) }];
  };

  /* ---------------------------- keys ---------------------------- */

  /* Shortcuts, from anywhere in this window and ahead of the desktop's. */
  const chord = useRef(0);
  const onKeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false);
  onKeyRef.current = (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const el = e.target as Element | null;
    const inShell = Boolean(el?.closest?.('.xterm'));
    if (k === 'Escape' && zen) return setZen(false), true;
    if (e.ctrlKey && (k === '`' || e.code === 'Backquote')) return toPane('terminal'), true;
    if (e.key === 'F5' && !mod && canRun) return (e.shiftKey ? debugFile : runFile)(), true;
    if (e.key === 'F9' && !mod && path) return stopHere(cursor.line), true;
    if (prog.busy && !mod) {
      const how = e.key === 'F10' ? (e.altKey ? 'back' : 'over') : e.key === 'F11' ? (e.shiftKey ? 'out' : 'into') : e.key === 'F6' ? 'pause' : null;
      if (how) return void prog.step(how), true;
    }
    // After Ctrl K, for a moment. Monaco keeps its own chords: only these two are the window's.
    if (Date.now() - chord.current < 1_600 && !inShell) {
      chord.current = 0;
      if (k === 'z' && !mod) return setZen(!zen), true;
      if (k === 's' && mod) return keys(), true;
    }
    if (mod && k === 'k') return (chord.current = Date.now()), false;
    // A shell keeps its own keys: Ctrl P is the last command there. With Shift, or with ⌘, they are the window's.
    if ((inShell && !mac && !e.shiftKey) || !(mod || (e.ctrlKey && k === 'g'))) return false;
    if (e.altKey) {
      const run = { s: () => void s.saveAll(), i: () => ask(), b: () => showChat(!chat) }[k];
      return run ? (run(), true) : false;
    }
    if (e.shiftKey) {
      const run = { p: () => setQuick({ kind: 'commands', text: '' }), e: () => pressView('files'), f: () => showView('search'), g: () => pressView('git'), d: () => pressView('debug'), x: () => pressView('ext'), m: () => toPane('problems') }[k];
      return run ? (run(), true) : false;
    }
    if (k === 'Enter') {
      if (!canRun || !el?.closest?.('.os-monaco')) return false;
      return runFile(), true;
    }
    const run = {
      s: () => (path && s.at.kind !== 'welcome' ? void s.save(path) : undefined),
      p: () => setQuick({ kind: 'files', text: '' }),
      g: () => file && setQuick({ kind: 'files', text: ':' }),
      b: () => setLook({ side: !look.side }),
      j: () => setLook({ panel: !look.panel }),
      w: () => close(s.at),
      '\\': () => file && setSplit(split ? null : path),
    }[k];
    return run ? (run(), true) : false;
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const at = e.target as Element;
      const loose = front && (at.contains(root.current) || !at.closest?.('.p-win, input, textarea, [contenteditable], [role="dialog"], [role="menu"]'));
      if (!(root.current?.contains(at) || loose) || at.closest?.('.p-st-sheet, .p-cz-sheet, .p-ipal, .p-vmenu')) return;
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
    const from = { x: e.clientX, y: e.clientY, was: look[which] };
    const right = look.sidePos === 'right';
    el.setPointerCapture(e.pointerId);
    el.classList.add(p('on'));
    const [lo, hi] = which === 'panelH' ? [90, 560] : which === 'chatW' ? [280, 620] : [170, 480];
    const move = (ev: PointerEvent): void => {
      const dx = ev.clientX - from.x;
      const by = which === 'panelH' ? from.y - ev.clientY : which === 'sideW' ? (right ? -dx : dx) : right || look.agentPos === 'left' ? dx : -dx;
      setLook({ [which]: Math.min(hi, Math.max(lo, from.was + by)) });
    };
    const up = (): void => {
      el.classList.remove(p('on'));
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  /* The file in front is always among the tabs that show. */
  const tabNow = tabKey(s.at);
  useEffect(() => void root.current?.querySelector('[data-tab-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), [tabNow, s.tabs.length]);
  const sash = (which: 'sideW' | 'chatW' | 'panelH', data: string, label: string): JSX.Element => (
    <div className={which === 'panelH' ? p('vsash h') : p('vsash v')} data-vsash={data} role="separator" aria-label={label} aria-orientation={which === 'panelH' ? 'horizontal' : 'vertical'} onPointerDown={drag(which)} onDoubleClick={() => setLook({ [which]: WIDTHS[which] })} />
  );

  /* The right-click menu in the editor, in the design's own menu. */
  const model = file?.model ?? null;
  const editorMenu = (x: number, y: number): void => {
    const box = stage().getBoundingClientRect();
    const e = editor.current;
    const none = !e?.getSelection() || e.getSelection()!.isEmpty();
    // These two read the file as code, and Monaco does that for these languages only.
    const reads = /^(typescript|javascript)$/.test(model?.getLanguageId() ?? '');
    setMenu2({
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
        { label: none ? 'Ask an Agent About This File' : 'Ask an Agent About This', run: () => ask() },
        { label: 'Show All Commands', note: cmd('Shift P'), run: () => setQuick({ kind: 'commands', text: '' }) },
      ],
    });
  };
  const upMenu = (e: React.MouseEvent<HTMLElement>, rows: MenuRow[]): void => {
    const r = e.currentTarget.getBoundingClientRect();
    const box = stage().getBoundingClientRect();
    setMenu2({ at: { x: r.left - box.left, y: r.top - rows.length * 30 - 14 - box.top }, rows });
  };

  const does: Does = {
    ask: setAsking,
    open: (repoId, first) => {
      onPlace({ repoId });
      if (first) void sessionFor({ repoId }, actions).openFile(first);
    },
    move: switchTo,
    push: () =>
      void work('sync', async () => {
        const first = !st?.upstream;
        const n = st?.ahead ?? 0;
        s.took(await s.ask('code.push', {}));
        s.note(first || !n ? `${st?.branch} is on ${remote}` : `Sent ${n} commit${n === 1 ? '' : 's'} to ${remote}`, git.github && remote === 'GitHub' && !/^(main|master)$/.test(st?.branch ?? '') && !pr ? { label: 'Open a Pull Request', run: git.openPr } : undefined);
      }),
    clash: (how) => void pull(how),
    put: (name, hidden) =>
      void work('sync', async () => {
        const status = await s.ask('code.publish', { name, private: hidden });
        s.took(status);
        s.note(`It’s at ${status.remotePath ?? 'GitHub'}`);
      }),
    pr: (title, body) =>
      void work('sync', async () => {
        const made = await s.ask('code.openPr', { title, body });
        setPr(made);
        showView('git');
        s.note(`Pull request #${made.number} is open`);
      }),
    merge: () =>
      void work('sync', async () => {
        const done = await s.ask('code.mergePr', { number: pr!.number });
        setPr(done);
        s.note(`#${done.number} is merged into ${done.into}`, { label: `Go to ${done.into === 'main' ? 'Main' : done.into}`, run: () => switchTo(done.into) });
      }),
    branch: (x) => deleteBranch(x, true),
    save: (tab) => void s.save(tab.path).then((ok) => ok && s.close(tab)),
    lose: (tab) => s.close(tab, true),
    discard: (files) => void discard(files),
    trash: (e: CodeEntry) => void trash([e.path]).then((ok) => ok && s.note(`${e.name} is in the Trash`)),
    stop: () => void work('sync', async () => void s.took(await s.ask('code.stopMerge', {}))),
    disconnect: () => github.connector && void actions.removeConnector(github.connector.id).then((ok) => ok && s.note('GitHub is disconnected. Your code and branches stay here')),
  };

  const toggle = (on: boolean, press: () => void, d: string, label: string): JSX.Element => (
    <button type="button" className={p('vtg', on && 'on')} title={label} aria-label={label} aria-pressed={on} onClick={press}>
      <G d={d} s={17} />
    </button>
  );
  const wrong = s.problem ?? trouble;
  const away = state.status !== 'open' && s.root !== null;

  const sideRight = look.sidePos === 'right';
  const chatLeft = look.agentPos === 'left';
  return (
    <div
      className={`${THEMES[look.theme]} ${p('wfull lobapp ide vsc', sideRight && 'cz-side-right', look.act === 'hidden' && 'cz-act-hidden', zen && 'cz-zen', !look.crumbs && 'cz-nocrumbs', chatLeft && 'cz-agent-left')}`.trim()}
      ref={root}
      style={{ '--ide-fs': `${look.fs}px`, '--ide-lh': `${lineHeight(look)}px`, '--vside': `${look.sideW}px`, '--vchat': `${look.chatW}px`, '--vpanel': `${look.panelH}px` } as React.CSSProperties}
    >
      <div className={p('vt')}>
        <div className={p('wcrow')}>
          <WindowKeys />
        </div>
        <span className={p('vt-nav')}>
          <Btn kind="ghost icon" aria-label="Back" disabled={!s.canBack} onClick={() => s.travel(-1)}>
            <G d="M15 6l-6 6 6 6" s={17} />
          </Btn>
          <Btn kind="ghost icon" aria-label="Forward" disabled={!s.canForward} onClick={() => s.travel(1)}>
            <G d={RIGHT} s={17} />
          </Btn>
        </span>
        <button type="button" className={p('vcc')} aria-label={s.root ? `${s.root.name}. Open another project` : 'Open a project'} onClick={() => openSheet('pc')}>
          <G i="search" s={13} />
          <span>{s.root ? `${s.root.name}${s.root.agent ? ' · an agent’s copy' : ''}` : 'Search'}</span>
        </button>
        <span className={p('vt-r')}>
          {toggle(look.side, () => setLook({ side: !look.side }), 'M4 4h16v16H4zM9 4v16', `Toggle Side Bar (${cmd('B')})`)}
          {toggle(look.panel, () => setLook({ panel: !look.panel }), 'M4 4h16v16H4zM4 15h16', `Toggle Panel (${cmd('J')})`)}
          {toggle(chat, () => showChat(!chat), 'M4 4h16v16H4zM15 4v16', `Toggle Chat (${cmd('Alt B')})`)}
        </span>
      </div>

      {wrong ? (
        <Trouble
          title="This project can’t open."
          action={
            <>
              <Btn kind="sm" onClick={() => openSheet('pc')}>
                Open Another
              </Btn>
              {place ? (
                <Btn kind="sm" onClick={() => void s.start()}>
                  Try Again
                </Btn>
              ) : null}
            </>
          }
        >
          {wrong}
        </Trouble>
      ) : away && !empty ? (
        <Trouble
          title="Lost Lobstack’s service on this computer."
          action={
            <Btn kind="sm" onClick={() => void s.look()}>
              Try Again
            </Btn>
          }
        >
          Your edits are kept here. Run and Terminal wait until it’s back
        </Trouble>
      ) : null}

      <div className={p('vb')}>
        <div className={p('iact')} role="toolbar" aria-label="Views">
          {VIEWS.map(([id, label, key, d]) => (
            <button key={id} type="button" className={p(look.side && view === id && 'on')} title={key ? `${label} (${cmd(key)})` : label} aria-label={label} aria-pressed={look.side && view === id} onClick={() => pressView(id)}>
              <G d={d} s={22} w={1.5} />
              {id === 'git' && st?.files.length ? <span className={p('iabadge')}>{st.files.length > 99 ? '99+' : st.files.length}</span> : null}
            </button>
          ))}
          <span className={p('grow')} />
          <button type="button" title="Accounts" aria-label="Accounts" aria-haspopup="menu" onClick={drop('acct', acctRows)}>
            <span className={p('vac')}>{lettersOf(me)}</span>
          </button>
          <button type="button" title="Manage" aria-label="Manage" aria-haspopup="menu" onClick={drop('gear', gearRows)}>
            <G d={GEAR} s={21} w={1.4} />
          </button>
        </div>
        {look.side ? (
          <>
            <div className={p('side lside iside vside')}>
              <div className={p('vsth')}>
                <span className={p('grow')}>{VIEWS.find(([v]) => v === view)![1]}</span>
                <Btn kind="ghost icon" title="More actions" aria-label="More actions" aria-haspopup="menu" disabled={empty} onClick={drop('side', sideRows)}>
                  <G d={DOTS} s={18} w={3} />
                </Btn>
              </div>
              <div className={p('vsbody')}>
                {empty && view !== 'ext' ? (
                  <None
                    title="No folder open"
                    action={
                      <Btn kind="white" onClick={() => openSheet('pc')}>
                        Open Folder
                      </Btn>
                    }
                  >
                    Open one to see its files here
                  </None>
                ) : view === 'files' ? (
                  <Explorer session={s} active={path} naming={naming} setNaming={setNaming} onDelete={(entry) => setAsking({ kind: 'delete', entry })} onTerminal={() => (setPane('terminal'), setLook({ panel: true }))} onHistory={() => showView('git')} />
                ) : view === 'search' ? (
                  <SearchSide key={searchAsk < 0 ? searchAsk : 'q'} session={s} focus={searchAsk} {...finding} />
                ) : view === 'git' ? (
                  <GitSide session={s} git={git} active={path} />
                ) : view === 'debug' ? (
                  <RunSide session={s} path={path} onRun={() => go(false)} onDebug={() => go(true)} onOutput={toOutput} />
                ) : view === 'tests' ? (
                  <TestSide session={s} path={path} onWay={(w) => runWay(w)} />
                ) : (
                  <PackSide session={s} path={path} onStore={(lang) => actions.store.set({ apps: { filter: 'all', shelf: 'lob', ...(lang === 'All' ? {} : { sub: lang }) } })} />
                )}
              </div>
            </div>
            {sash('sideW', 'side', 'Resize side bar')}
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
                  <span key={key} data-tab-on={on || undefined} className={p('ltb', on && 'on', dirty && 'dirty')} onAuxClick={(e) => e.button === 1 && close(t)}>
                    {t.kind === 'welcome' ? <span className={p('vfi wel')} /> : <FileMark path={t.path} />}
                    <button type="button" role="tab" aria-selected={on} title={t.kind === 'welcome' ? undefined : t.path} onClick={() => s.go(t)}>
                      {label}
                      {dirty ? <span className="sr-only">, not saved</span> : null}
                    </button>
                    <button type="button" className={p('ltx')} aria-label={`Close ${label}`} onClick={() => close(t)}>
                      <G i="x" s={14} />
                    </button>
                  </span>
                );
              })}
            </div>
            {s.at.kind === 'file' ? (
              <div className={p('vea')}>
                {canRun ? (
                  <>
                    <span className={p('vrun')}>
                      <button type="button" className={p('vrun-m')} title="Run (F5)" aria-label="Run" onClick={() => go(false)}>
                        <G d={PLAY} s={14} />
                        <span>Run</span>
                      </button>
                      <button type="button" className={p('vrun-c')} aria-label="More ways to run" aria-haspopup="menu" onClick={drop('run', runRows)}>
                        <G d={DOWN} s={11} />
                      </button>
                    </span>
                  </>
                ) : null}
                {astac ? (
                  <>
                    <button type="button" className={p('vea-b')} title="Install as an agent" disabled={!b.agentIn(astac)} onClick={installFile}>
                      <G d={IN} s={15} />
                      <span>Install</span>
                    </button>
                    <button type="button" className={p('vea-b')} title="Publish on the Store" disabled={!b.agentIn(astac)} onClick={publishFile}>
                      <G d={OUT} s={15} />
                      <span>Publish</span>
                    </button>
                  </>
                ) : null}
                <Btn kind="ghost icon" title="Split Editor" aria-label="Split Editor" aria-pressed={split !== null} onClick={() => setSplit(split ? null : path)}>
                  <G d="M4 4h16v16H4zM12 4v16" s={17} />
                </Btn>
                <Btn kind="ghost icon" title="More Actions" aria-label="More Actions" aria-haspopup="menu" onClick={drop('more', moreRows)}>
                  <G d={DOTS} s={18} w={3} />
                </Btn>
              </div>
            ) : null}
          </div>
          {s.at.kind !== 'welcome' ? (
            <div className={p('icrumb')}>
              {s.at.path.split('/').map((step, i, all) => (
                <span key={i} style={{ display: 'contents' }}>
                  {i > 0 ? (
                    <span className={p('muted')}>
                      <G d={RIGHT} s={11} />
                    </span>
                  ) : null}
                  <span className={i === all.length - 1 ? undefined : p('muted')}>
                    {i === all.length - 1 ? <FileMark path={path!} /> : null}
                    {step}
                  </span>
                </span>
              ))}
            </div>
          ) : null}
          <DebugBar session={s} onOutput={() => toOutput()} />
          {file?.stale ? <Stale session={s} path={file.path} gone={file.stale === 'gone'} dirty={file.dirty} /> : null}
          <Suspense fallback={<div className="os-monaco" aria-busy="true" />}>
            {s.at.kind === 'welcome' ? (
              <Welcome
                session={s}
                cmd={cmd}
                does={{
                  onNew: newAstac,
                  onOpen: () => openSheet('pc'),
                  onBrowse: () => openSheet('pc', true),
                  onClone: () => openSheet('gh'),
                  onChat: () => ask(),
                  onProject: (repoId) => onPlace({ repoId }),
                  onDebug: () =>
                    void s
                      .allFiles()
                      .catch(() => [] as string[])
                      .then(async (all) => {
                        const f = all.find((x) => isAstac(x) && !/refused\//.test(x));
                        if (!f) return s.note('This walkthrough needs a .astc file. Make one with New Astac File');
                        await s.openFile(f);
                        await b.check(f);
                        tryOut(f, true);
                      }),
                }}
              />
            ) : s.at.kind === 'diff' ? (
              <Diff key={s.at.path} session={s} path={s.at.path} onDiscard={() => setAsking({ kind: 'discard', files: st?.files.filter((f) => s.at.kind === 'diff' && f.path === s.at.path) ?? [] })} />
            ) : file?.model ? (
              split && s.docs.get(split)?.model ? (
                <div className={p('vsplit-row')}>
                  <CodeEditor session={s} doc={file} look={look} onReady={(e) => (editor.current = e)} onCursor={setCursor} onMenu={editorMenu} onGutter={stopHere} />
                  <div className={p('vsplit')}>
                    <div className={p('vsplit-h')}>
                      <FileMark path={split} />
                      <span className={p('grow')}>{baseName(split)}</span>
                      <small className={p('muted')}>Read only</small>
                      <Btn kind="ghost icon sm" aria-label="Close split" onClick={() => setSplit(null)}>
                        <G i="x" s={12} />
                      </Btn>
                    </div>
                    <CodeEditor session={s} doc={s.docs.get(split)!} look={{ ...look, mini: false }} readOnly />
                  </div>
                </div>
              ) : (
                <CodeEditor session={s} doc={file} look={look} onReady={(e) => (editor.current = e)} onCursor={setCursor} onMenu={editorMenu} onGutter={stopHere} />
              )
            ) : file ? (
              <CantEdit session={s} path={file.path} why={file.why} size={file.size} />
            ) : (
              <div className="os-monaco" aria-busy="true" />
            )}
          </Suspense>
          {look.panel ? (
            <div className={p('ibot', max && 'max')}>
              {sash('panelH', 'panel', 'Resize panel')}
              <Bottom session={s} pane={pane} setPane={setPane} max={max} onMax={() => setMax(!max)} onClose={() => setLook({ panel: false })} />
            </div>
          ) : null}
        </div>
        {chat ? (
          <>
            {sash('chatW', 'chat', 'Resize chat')}
            <ChatSide session={s} coder={coder} mode={look.mode} setMode={(mode) => setLook({ mode })} about={about} ask={chatAsk} onClose={() => showChat(false)} />
          </>
        ) : null}
      </div>

      <div className={p('lstat vstat')}>
        <button type="button" className={p('ist-b vs-pc')} title="Where this project runs" aria-haspopup="menu" onClick={drop('where', whereRows)}>
          <G d="M3 5h18v11H3zM8 20h8M12 16v4" s={12} />
          This Computer
        </button>
        {st?.untracked ? (
          <button type="button" className={p('ist-b')} onClick={() => showView('git')}>
            <G d={GIT.branch} s={13} />
            Track Changes
          </button>
        ) : st ? (
          <>
            <button type="button" className={p('ist-b')} title="Switch or make a branch" onClick={() => git.branches()}>
              <G d={GIT.branch} s={13} />
              <span className={p('clip')} style={{ maxWidth: 160 }}>
                {st.branch ?? st.head?.slice(0, 7) ?? 'No commits'}
                {st.files.length ? '*' : ''}
              </span>
            </button>
            {st.remote && st.branch ? (
              <button type="button" className={p('ist-b')} title={st.upstream ? `Sync with ${st.remote}` : `Put this branch on ${st.remote}`} disabled={busy !== null} onClick={sync}>
                <Spinning on={busy === 'sync'} d={st.upstream ? GIT.sync : GIT.up} s={13} />
                {st.upstream ? [st.behind ? `${st.behind}↓` : '', st.ahead ? `${st.ahead}↑` : ''].filter(Boolean).join(' ') : 'Publish'}
              </button>
            ) : st.remote ? null : (
              <button type="button" className={p('ist-b')} onClick={sync}>
                <G d={GIT.up} s={13} />
                {github.connector ? 'Put on GitHub' : 'Connect GitHub'}
              </button>
            )}
          </>
        ) : null}
        <button type="button" className={p('ist-b')} title="Problems" onClick={() => toPane('problems')}>
          <G d={BAD} s={12} />
          {errors}&nbsp;
          <G d={CARE} s={12} />
          {problems.length - errors}
        </button>
        <span className={p('grow')} />
        {model ? (
          <>
            <button type="button" className="os-say" title="Go to Line" onClick={() => setQuick({ kind: 'files', text: ':' })}>
              Ln {cursor.line}, Col {cursor.col}
              {cursor.picked ? ` (${cursor.picked} picked)` : ''}
            </button>
            <button
              type="button"
              className="os-say"
              title={`Indent with ${look.tab === 2 ? 4 : 2} spaces`}
              onClick={() => {
                const tab = look.tab === 2 ? 4 : 2;
                setLook({ tab });
                s.note(`Indent with ${tab} spaces`);
              }}
            >
              Spaces: {look.tab}
            </button>
            <span>{file?.bom ? 'UTF-8 with BOM' : 'UTF-8'}</span>
            <button type="button" className="os-say" title="Line Endings" onClick={(e) => upMenu(e, (['\n', '\r\n'] as const).map((eol) => ({ label: eol === '\n' ? 'LF' : 'CRLF', on: model.getEOL() === eol, run: () => (model.pushEOL(eol === '\n' ? 0 : 1), s.changed()) })))}>
              {model.getEOL() === '\n' ? 'LF' : 'CRLF'}
            </button>
            <span>{s.languageName(model.getLanguageId())}</span>
          </>
        ) : null}
        <button type="button" className={p('ist-b')} title="Chat" onClick={() => showChat(!chat)}>
          <CodingLogo agent={coder.agent} size={12} />
          {coder.agent.name}
          {coder.modelName ? ` · ${coder.modelName.replace('Claude ', '')}` : ''}
        </button>
        <button type="button" className={p('ist-b')} title="Notifications" aria-label="Notifications" aria-haspopup="menu" onClick={drop('bell', bellRows)}>
          <G d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10 21h4" s={12} />
        </button>
      </div>

      {quick?.kind === 'branches' ? (
        <Branches session={s} from={quick.from} onClose={() => setQuick(null)} onPlace={onPlace} onGo={(name) => switchTo(name)} onMake={makeBranch} onDelete={(x) => deleteBranch(x)} />
      ) : quick ? (
        <Palette key={quick.kind + quick.text} session={s} open={quick.kind === 'commands' ? '>' : quick.text} commands={commands} onClose={() => setQuick(null)} />
      ) : null}
      {menu ? <Menu menu={menu} onClose={() => setMenu(null)} /> : null}
      {menu2 ? <Pop at={menu2.at} rows={menu2.rows} onClose={() => setMenu2(null)} /> : null}
      {customize ? <Customize onClose={() => setCustomize(false)} onKeys={(k) => s.note(k === 'Vim' || k === 'Emacs' ? `${k} shortcuts aren’t here yet` : 'Lobstack’s shortcuts and VS Code’s are the same')} /> : null}
      {zen ? (
        <button type="button" className={p('vzen-x')} onClick={() => setZen(false)}>
          Leave Zen Mode <span className={p('key')}>Esc</span>
        </button>
      ) : null}
      {asking ? <Ask key={asking.kind} asking={asking} session={s} pr={pr} commits={fresh} does={does} /> : null}
    </div>
  );
}
