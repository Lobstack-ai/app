import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangedFileStatus, RepoBranches, RepoFile, RepoGrep, RepoTree } from '@harness/core';
import { CODE_FILE_CAP } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { canvasState, type CanvasItem } from '../../lib/canvasState.js';
import { codeContext } from '../../lib/codeContext.js';
import { formatBytes, formatRelative } from '../../lib/format.js';
import { useSlidingIndicator } from '../../lib/indicator.js';
import { codeLanguageFor } from '../../lib/preview/formats.js';
import { CodeView } from '../preview/CodeView.js';
import { DiffView } from '../DiffView.js';
import { Select, type SelectOption } from '../Select.js';
import { Tooltip } from '../Tooltip.js';
import { ChevronDown, ChevronRight, CodeGlyph, Folder, Refresh, Search, SidebarIcon, Spinner } from '../Icon.js';
import { PaneBar, PaneEmpty, PaneTitle } from './Pane.js';
import { buildTree, filterFiles, groupHits, openFolders, type TreeNode } from './codeTree.js';
import { G, p } from '../../desktop/p.js';
import '../changes.css';
import '../preview/preview.css';
import './code.css';

/*
 * THE CODE TAB (Brandon, 2026-10-03: "an IDE component to the UI for checking
 * branches, scaffolds and code").
 *
 * Read-only on purpose. It is for looking -- what did the bot scaffold, what
 * is on that branch, where is this used -- and the terminal is still where a
 * person types. A branch picker over a file tree and the file, the same code
 * viewer a code file in the canvas uses, the same diff and the same A/M/D
 * marks the Changes panel uses, and a search across files that opens a hit
 * at its line.
 *
 * Which branch: the one picked, else this conversation's own when it has
 * worked here (read from disk, so files nobody has committed are there), else
 * the default branch.
 *
 * Narrow (under 620px of canvas, a sheet, a phone): the tree is a drawer over
 * the file, opened from the bar and closed by picking something.
 */

type CodeItem = Extract<CanvasItem, { kind: 'code' }>;
type Load<T> = { state: 'loading' } | { state: 'error'; error: string } | { state: 'ready'; value: T };

const MARK: Record<ChangedFileStatus, string> = { added: 'A', modified: 'M', deleted: 'D' };
const NARROW = 620;
/** The value the picker uses for "this conversation's branch", which is not a ref. */
const THREAD = '';

function Mark({ status }: { status: ChangedFileStatus }): JSX.Element {
  return (
    <span className={`chg-file__mark chg-file__mark--${status}`} aria-label={status} title={status}>
      {MARK[status]}
    </span>
  );
}

function splitPath(path: string): { dir: string; base: string } {
  const slash = path.lastIndexOf('/');
  return { dir: slash >= 0 ? path.slice(0, slash + 1) : '', base: path.slice(slash + 1) };
}

export function CodeTab({ item, ide = false }: { item: CodeItem; /** In Lobstack Code: laid out as an editor, with tabs and a status bar. */ ide?: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const repo = state.repos.find((r) => r.id === item.repoId);

  /* ------------------------------ width ------------------------------ */
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setNarrow(el.clientWidth < NARROW));
    ro.observe(el);
    setNarrow(el.clientWidth < NARROW);
    return () => ro.disconnect();
  }, []);

  /* ----------------------------- branches ---------------------------- */
  const [branches, setBranches] = useState<Load<RepoBranches>>({ state: 'loading' });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  /* A run ending is when the bot's files change: read them again then. */
  const botRuns = useMemo(() => Object.values(state.presence).reduce((n, p) => n + p.activeRuns, 0), [state.presence]);

  useEffect(() => {
    let live = true;
    void actions
      .repoRead('repo.branches', { repoId: item.repoId, ...(item.threadId ? { threadId: item.threadId } : {}) })
      .then((r) => {
        if (live) setBranches(r.ok ? { state: 'ready', value: r.value } : { state: 'error', error: r.error });
      });
    return () => {
      live = false;
    };
  }, [actions, item.repoId, item.threadId, tick, botRuns]);

  const b = branches.state === 'ready' ? branches.value : null;
  /** What is read: this conversation's working copy, or a ref. Null until the branches say which. */
  const source = useMemo((): { threadId: string } | { ref: string } | null => {
    if (!b) return null;
    if (item.ref) return { ref: item.ref };
    if (b.threadBranch && item.threadId) return { threadId: item.threadId };
    return { ref: b.defaultRef };
  }, [b, item.ref, item.threadId]);
  const sourceKey = source ? ('threadId' in source ? `t:${source.threadId}` : `r:${source.ref}`) : null;

  /* ------------------------------- tree ------------------------------ */
  const [tree, setTree] = useState<Load<RepoTree>>({ state: 'loading' });
  useEffect(() => {
    if (!source) return undefined;
    let live = true;
    void actions.repoRead('repo.tree', { repoId: item.repoId, ...source }).then((r) => {
      if (live) setTree(r.ok ? { state: 'ready', value: r.value } : { state: 'error', error: r.error });
    });
    return () => {
      live = false;
    };
    // `source` is rebuilt from `b` on every branches answer; its key is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, item.repoId, sourceKey, tick, botRuns]);

  const t = tree.state === 'ready' ? tree.value : null;
  const marks = useMemo(() => new Map((t?.changed ?? []).map((c) => [c.path, c.status])), [t]);
  /* Deleted files are not on the branch, but they are part of what changed: listed, marked D. */
  const allPaths = useMemo(() => {
    if (!t) return [];
    const gone = t.changed.filter((c) => c.status === 'deleted').map((c) => c.path);
    return gone.length ? [...t.files, ...gone].sort() : t.files;
  }, [t]);
  const nodes = useMemo(() => buildTree(allPaths, new Set(marks.keys())), [allPaths, marks]);

  /* ----------------------------- selection --------------------------- */
  const [picked, setPicked] = useState<{ path: string; line: number | null; seq: number; changes: boolean } | null>(null);
  const seq = useRef(0);
  /** Files open in Lobstack Code, one tab each. */
  const [tabs, setTabs] = useState<string[]>([]);
  const pick = useCallback((path: string, line: number | null = null, changes = false): void => {
    setTabs((had) => (had.includes(path) ? had : [...had, path]));
    setPicked({ path, line, seq: ++seq.current, changes });
    setDrawer(false);
  }, []);
  /* Asked for from outside: the Changes panel's "Open in Code", a search hit elsewhere. */
  useEffect(() => {
    if (item.reveal) pick(item.reveal.path, item.reveal.line, item.reveal.changes ?? false);
  }, [item.reveal, pick]);
  /* A different branch may not have the file: it is asked for again, and says so if not. */

  const [open, setOpen] = useState<Set<string>>(new Set());
  useEffect(() => {
    // Folders holding a change, or the file in view, start open.
    setOpen((was) => {
      const next = new Set(was);
      for (const dir of openFolders([...marks.keys(), ...(picked ? [picked.path] : [])])) next.add(dir);
      return next.size === was.size ? was : next;
    });
  }, [marks, picked]);
  const toggleDir = (dir: string): void =>
    setOpen((was) => {
      const next = new Set(was);
      if (next.has(dir)) next.delete(dir);
      else next.add(dir);
      return next;
    });

  /* ------------------------------- file ------------------------------ */
  const [file, setFile] = useState<Load<RepoFile> | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  useEffect(() => {
    if (!picked || !source) {
      setFile(null);
      return undefined;
    }
    let live = true;
    setFile({ state: 'loading' });
    void actions.repoRead('repo.file', { repoId: item.repoId, path: picked.path, ...source }).then((r) => {
      if (!live) return;
      setFile(r.ok ? { state: 'ready', value: r.value } : { state: 'error', error: r.error });
      if (r.ok) setShowDiff(r.value.deleted || (picked.changes && r.value.diff !== null));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, item.repoId, picked, sourceKey, tick]);

  /* ------------------------------ sidebar ---------------------------- */
  const [side, setSide] = useState<'files' | 'search'>('files');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [filter, setFilter] = useState('');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Load<RepoGrep> | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const runSearch = useCallback(
    (q: string): void => {
      if (!source || !q.trim()) {
        setHits(null);
        return;
      }
      setHits({ state: 'loading' });
      void actions.repoRead('repo.grep', { repoId: item.repoId, query: q, ...source }).then((r) =>
        setHits(r.ok ? { state: 'ready', value: r.value } : { state: 'error', error: r.error }),
      );
    },
    [actions, item.repoId, source],
  );
  /* As you type, once there is enough to mean something. */
  useEffect(() => {
    if (side !== 'search') return undefined;
    if (query.trim().length < 2) {
      setHits(null);
      return undefined;
    }
    const timer = setTimeout(() => runSearch(query), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, side, sourceKey]);
  const switchSide = useSlidingIndicator<HTMLDivElement>(side);

  /* ------------------------------ picker ----------------------------- */
  const pickerValue = b ? (item.ref ?? (b.threadBranch && item.threadId ? THREAD : b.defaultRef)) : '';
  const options = useMemo((): SelectOption<string>[] => {
    if (!b) return [];
    const out: SelectOption<string>[] = [];
    if (b.threadBranch) out.push({ value: THREAD, label: `${b.threadBranch}  (this conversation)`, note: 'Uncommitted files included' });
    out.push({ value: b.defaultRef, label: b.defaultBranch, note: b.kind === 'clone' ? `Default branch, as ${b.defaultRef}` : 'Default branch' });
    for (const br of b.branches) {
      if (br.name === b.threadBranch || br.name === b.defaultRef) continue;
      // A clone's own copy of its default branch lags the remote one beside it.
      if (b.kind === 'clone' && !br.remote && br.name === b.defaultBranch) continue;
      out.push({ value: br.name, label: br.name, note: `${br.thread ? 'Another conversation · ' : ''}${formatRelative(br.date)}` });
    }
    return out;
  }, [b]);
  const onPickBranch = (v: string): void => {
    canvasState.openCode(item.repoId, { ref: v === THREAD ? null : v === b?.defaultRef && !b?.threadBranch ? null : v });
  };

  /* ------------------------------- bits ------------------------------ */
  const name = repo?.name ?? b?.repoName ?? 'Repository';
  const refLabel = t ? (t.working ? `${t.ref} · working copy` : t.ref) : b?.defaultRef ?? '';
  const changedCount = t?.changed.length ?? 0;
  // The branch is in the picker beside this, so the line under the name says what is on it.
  const meta = t
    ? `${t.files.length.toLocaleString()} file${t.files.length === 1 ? '' : 's'}${changedCount ? ` · ${changedCount} changed` : ''}${t.working ? ' · uncommitted included' : ''}`
    : 'Reading…';

  const iconButton = (label: string, icon: JSX.Element, onClick: () => void, pressed?: boolean): JSX.Element => (
    <Tooltip tip={label} side="bottom">
      <button type="button" className={`canvas__icon${pressed ? ' is-on' : ''}`} aria-label={label} aria-pressed={pressed} onClick={onClick}>
        {icon}
      </button>
    </Tooltip>
  );

  if (!repo && branches.state !== 'ready') {
    return (
      <div className="codetab">
        <PaneEmpty title="That repository is gone">It was removed from this workspace, so there is nothing here to read.</PaneEmpty>
      </div>
    );
  }

  const sidebar = (
    <aside className={`codetab__side${narrow ? ' codetab__side--drawer' : ''}`} aria-label="Files">
      <div className="segmented codetab__switch" role="radiogroup" aria-label="Show" ref={switchSide}>
        {(['files', 'search'] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={side === v}
            className={`segmented__btn${side === v ? ' is-on' : ''}`}
            onClick={() => {
              setSide(v);
              if (v === 'search') requestAnimationFrame(() => searchBox.current?.focus());
            }}
          >
            {v === 'files' ? 'Files' : 'Search'}
          </button>
        ))}
      </div>
      {side === 'files' ? (
        <>
          <input
            className="field codetab__filter"
            type="search"
            placeholder="Filter files"
            aria-label="Filter files"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="codetab__list" role="tree" aria-label={`Files on ${refLabel}`}>
            {tree.state === 'loading' || !source ? (
              <p className="codetab__note">
                <Spinner /> Reading the files…
              </p>
            ) : tree.state === 'error' ? (
              <p className="codetab__note is-bad">{tree.error}</p>
            ) : filter.trim() ? (
              <FilterList paths={filterFiles(allPaths, filter)} marks={marks} active={picked?.path ?? null} onPick={pick} filter={filter} />
            ) : allPaths.length === 0 ? (
              <p className="codetab__note">No files on this branch.</p>
            ) : (
              <Tree nodes={nodes} depth={0} open={open} marks={marks} active={picked?.path ?? null} onToggle={toggleDir} onPick={pick} />
            )}
            {t?.truncated ? <p className="codetab__note">More files than the tab lists. Filter or search to find the rest.</p> : null}
          </div>
        </>
      ) : (
        <>
          <input
            ref={searchBox}
            className="field codetab__filter"
            type="search"
            placeholder="Search in files"
            aria-label="Search in files"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') runSearch(query);
            }}
          />
          <div className="codetab__list" aria-live="polite">
            {hits === null ? (
              <p className="codetab__note">Text in every file on {refLabel}, not case-sensitive. Two letters or more.</p>
            ) : hits.state === 'loading' ? (
              <p className="codetab__note">
                <Spinner /> Searching…
              </p>
            ) : hits.state === 'error' ? (
              <p className="codetab__note is-bad">{hits.error}</p>
            ) : hits.value.hits.length === 0 ? (
              <p className="codetab__note">Nothing matches “{hits.value.query}”.</p>
            ) : (
              <Hits result={hits.value} marks={marks} active={picked} onPick={pick} />
            )}
          </div>
        </>
      )}
    </aside>
  );

  const fileView = ((): JSX.Element => {
    if (branches.state === 'error') {
      return <PaneEmpty title={`Can’t read ${name}`}>{branches.error}</PaneEmpty>;
    }
    if (!picked) {
      return (
        <PaneEmpty title="Pick a file">
          {changedCount
            ? `${changedCount} file${changedCount === 1 ? '' : 's'} differ from ${b?.defaultBranch ?? 'the default branch'}, marked A, M or D in the list.`
            : 'Open one from the list, or search across every file.'}
        </PaneEmpty>
      );
    }
    if (!file || file.state === 'loading') {
      return (
        <div className="codetab__loading">
          <Spinner /> Opening {splitPath(picked.path).base}…
        </div>
      );
    }
    if (file.state === 'error') return <PaneEmpty title={`Can’t open ${splitPath(picked.path).base}`}>{file.error}</PaneEmpty>;
    const f = file.value;
    const { dir, base } = splitPath(f.path);
    const canDiff = f.diff !== null;
    const diffOn = canDiff && (showDiff || f.deleted);
    return (
      <div className="codetab__file">
        <div className="codetab__filebar">
          <span className="codetab__path" title={f.path}>
            {f.status ? <Mark status={f.status} /> : null}
            <span className="codetab__where">
              <span className="codetab__dir">{dir}</span>
              <span className="codetab__base">{base}</span>
            </span>
          </span>
          {canDiff && !f.deleted ? (
            <button
              type="button"
              className={`codetab__toggle${diffOn ? ' is-on' : ''}`}
              aria-pressed={diffOn}
              onClick={() => setShowDiff((v) => !v)}
              title={`How ${base} differs from ${b?.defaultBranch ?? 'the default branch'}`}
            >
              Changes
            </button>
          ) : null}
        </div>
        <div className="codetab__view">
          {diffOn && f.diff ? (
            <div className="codetab__diff">
              <DiffView detail={f.diff} full label={`Changes to ${f.path}`} />
            </div>
          ) : f.deleted ? (
            <PaneEmpty title="Deleted on this branch">There is nothing left to show.</PaneEmpty>
          ) : f.tooLarge ? (
            <PaneEmpty title="Too large to show here">
              {base} is {formatBytes(f.size)}. The Code tab shows files up to {formatBytes(CODE_FILE_CAP)}.
            </PaneEmpty>
          ) : f.binary ? (
            <PaneEmpty title="A binary file">
              {base} is {formatBytes(f.size)} of data with no text to show.
            </PaneEmpty>
          ) : (
            <CodeView text={f.text ?? ''} language={codeLanguageFor(f.path)} fill focusLine={picked.line} focusKey={picked.seq} />
          )}
        </div>
      </div>
    );
  })();

  if (ide) {
    const language = picked ? codeLanguageFor(picked.path) : null;
    const go = (to: 'files' | 'changes' | 'search'): void => {
      setSide(to === 'search' ? 'search' : 'files');
      setOnlyChanged(to === 'changes');
      if (to === 'search') requestAnimationFrame(() => searchBox.current?.focus());
    };
    const at = side === 'search' ? 'search' : onlyChanged ? 'changes' : 'files';
    const closeTab = (path: string): void => {
      const i = tabs.indexOf(path);
      const left = tabs.filter((x) => x !== path);
      setTabs(left);
      if (picked?.path !== path) return;
      const next = left[Math.min(i, left.length - 1)];
      if (next) pick(next);
      else setPicked(null);
    };
    return (
      <>
        <div className={p('vb')} ref={root}>
          <div className={p('iact')}>
            {(
              [
                ['files', 'Explorer', 'M14 3H6v18h12V7zM14 3v4h4'],
                ['search', 'Search', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5'],
                ['changes', 'Changes', 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9'],
              ] as const
            ).map(([id, label, d]) => (
              <button key={id} type="button" className={p(at === id && 'on')} title={label} aria-label={label} aria-pressed={at === id} onClick={() => go(id)}>
                <G d={d} s={22} w={1.5} />
              </button>
            ))}
          </div>
          <div className={p('side lside iside vside')}>
            <div className={p('vsth')}>
              <span className={p('grow')}>{at === 'files' ? 'Explorer' : at === 'search' ? 'Search' : 'Changes'}</span>
              <button type="button" className={p('btn ghost icon sm')} aria-label="Read again" title="Read again" onClick={reload}>
                <G i="refresh" s={14} />
              </button>
            </div>
            <div className={p('vsbody')}>
              {at === 'changes' ? (
                changedCount === 0 ? (
                  <p className="os-old codetab__note">Nothing has changed on {refLabel || 'this branch'}</p>
                ) : (
                  <div className="os-old os-tree">
                    <FilterList paths={[...marks.keys()].sort()} marks={marks} active={picked?.path ?? null} onPick={(path) => pick(path, null, true)} filter="" />
                  </div>
                )
              ) : (
                <div className="os-old os-tree">{sidebar}</div>
              )}
            </div>
          </div>
          <div className={p('lmain')}>
            {tabs.length > 0 ? (
              <div className={p('vtabs')} role="tablist" aria-label="Open files">
                {tabs.map((path) => (
                  <span key={path} className={p('ltb', picked?.path === path && 'on')}>
                    <button type="button" role="tab" aria-selected={picked?.path === path} title={path} onClick={() => pick(path)}>
                      {splitPath(path).base}
                    </button>
                    <button type="button" className={p('ltx')} aria-label={`Close ${splitPath(path).base}`} onClick={() => closeTab(path)}>
                      <G i="x" s={12} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <section className="os-old codetab__main" aria-label="File">
              {fileView}
            </section>
          </div>
        </div>
        <div className={p('lstat vstat')}>
          <span className={p('vs-pc')}>
            <G i="desk" s={12} />
            This Computer
          </span>
          {b ? (
            <span className="os-branch">
              <G d="M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9" s={13} />
              <select aria-label="Branch" value={pickerValue} onChange={(e) => onPickBranch(e.target.value)}>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </span>
          ) : null}
          <button type="button" className={p('ist-b')} onClick={() => go('changes')}>
            {changedCount === 0 ? 'No changes' : changedCount === 1 ? '1 changed file' : `${changedCount} changed files`}
          </button>
          <span className={p('grow')} />
          <span>{t ? `${t.files.length.toLocaleString()} files` : 'Reading…'}</span>
          {language ? <span>{language}</span> : null}
          <span>Read only</span>
        </div>
      </>
    );
  }

  return (
    <div className={`codetab${narrow ? ' codetab--narrow' : ''}`} ref={root}>
      <PaneBar label={`${name} code`}>
        {narrow ? iconButton(drawer ? 'Hide files' : 'Show files', <SidebarIcon size={15} />, () => setDrawer((v) => !v), drawer) : null}
        <PaneTitle glyph={<CodeGlyph size={15} />} name={name} meta={meta} />
        {b ? <Select className="codetab__branch" ariaLabel="Branch" value={pickerValue} onChange={onPickBranch} options={options} /> : null}
        <span className="canvas__tools">
          {iconButton('Search in files', <Search size={15} />, () => {
            setSide('search');
            if (narrow) setDrawer(true);
            requestAnimationFrame(() => searchBox.current?.focus());
          })}
          {iconButton('Read again', <Refresh size={15} />, reload)}
        </span>
      </PaneBar>
      <div className="codetab__body">
        {narrow ? (drawer ? <button type="button" className="codetab__scrim" aria-label="Hide files" onClick={() => setDrawer(false)} /> : null) : null}
        {!narrow || drawer ? sidebar : null}
        <section className="codetab__main" aria-label="File">
          {fileView}
        </section>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The list on the left                                                */
/* ------------------------------------------------------------------ */

function Tree({
  nodes,
  depth,
  open,
  marks,
  active,
  onToggle,
  onPick,
}: {
  nodes: TreeNode[];
  depth: number;
  open: Set<string>;
  marks: Map<string, ChangedFileStatus>;
  active: string | null;
  onToggle: (dir: string) => void;
  onPick: (path: string) => void;
}): JSX.Element {
  return (
    <>
      {nodes.map((n) => {
        const style = { '--depth': depth } as React.CSSProperties;
        if (n.kind === 'dir') {
          const isOpen = open.has(n.path);
          const changed = n.changed > 0;
          return (
            <div key={n.path} role="none">
              <button
                type="button"
                role="treeitem"
                aria-expanded={isOpen}
                className="codetab__row codetab__row--dir"
                style={style}
                onClick={() => onToggle(n.path)}
              >
                <span className="codetab__chev" aria-hidden="true">
                  {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </span>
                <Folder size={13} />
                <span className="codetab__name">{n.name}</span>
                {changed && !isOpen ? <span className="codetab__dot" title={`${n.changed} changed`} /> : null}
              </button>
              {isOpen ? (
                <Tree nodes={n.children} depth={depth + 1} open={open} marks={marks} active={active} onToggle={onToggle} onPick={onPick} />
              ) : null}
            </div>
          );
        }
        const mark = marks.get(n.path);
        return (
          <button
            key={n.path}
            type="button"
            role="treeitem"
            aria-selected={active === n.path}
            className={`codetab__row${active === n.path ? ' is-active' : ''}${mark === 'deleted' ? ' is-gone' : ''}`}
            style={style}
            title={n.path}
            onClick={() => onPick(n.path)}
          >
            <span className="codetab__name">{n.name}</span>
            {mark ? <Mark status={mark} /> : null}
          </button>
        );
      })}
    </>
  );
}

function FilterList({
  paths,
  marks,
  active,
  onPick,
  filter,
}: {
  paths: string[];
  marks: Map<string, ChangedFileStatus>;
  active: string | null;
  onPick: (path: string) => void;
  filter: string;
}): JSX.Element {
  if (!paths.length) return <p className="codetab__note">No file name has “{filter.trim()}” in it.</p>;
  return (
    <>
      {paths.map((p) => {
        const { dir, base } = splitPath(p);
        const mark = marks.get(p);
        return (
          <button
            key={p}
            type="button"
            className={`codetab__row codetab__row--flat${active === p ? ' is-active' : ''}`}
            title={p}
            onClick={() => onPick(p)}
          >
            <span className="codetab__name">
              <span className="codetab__dir">{dir}</span>
              {base}
            </span>
            {mark ? <Mark status={mark} /> : null}
          </button>
        );
      })}
    </>
  );
}

function Hits({
  result,
  marks,
  active,
  onPick,
}: {
  result: RepoGrep;
  marks: Map<string, ChangedFileStatus>;
  active: { path: string; line: number | null } | null;
  onPick: (path: string, line: number) => void;
}): JSX.Element {
  const groups = groupHits(result.hits);
  return (
    <>
      <p className="codetab__note">
        {result.truncated ? `The first ${result.hits.length} matches` : `${result.hits.length} match${result.hits.length === 1 ? '' : 'es'}`} in{' '}
        {groups.length} file{groups.length === 1 ? '' : 's'}
      </p>
      {groups.map((g) => {
        const { dir, base } = splitPath(g.path);
        const mark = marks.get(g.path);
        return (
          <div key={g.path} className="codetab__hits">
            <div className="codetab__hitfile" title={g.path}>
              <span className="codetab__name">
                <span className="codetab__dir">{dir}</span>
                {base}
              </span>
              {mark ? <Mark status={mark} /> : null}
            </div>
            {g.hits.map((h) => (
              <button
                key={h.line}
                type="button"
                className={`codetab__hit${active?.path === g.path && active.line === h.line ? ' is-active' : ''}`}
                onClick={() => onPick(g.path, h.line)}
              >
                <span className="codetab__hitline">{h.line}</span>
                <span className="codetab__hittext">{h.text.trim()}</span>
              </button>
            ))}
          </div>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The canvas with nothing in it                                       */
/* ------------------------------------------------------------------ */

export function BlankTab(): JSX.Element {
  const state = useAppState();
  const here = codeContext(state);
  const ready = state.repos.filter((r) => r.state === 'ready');
  const first = here ? state.repos.find((r) => r.id === here.repoId) : undefined;
  const others = ready.filter((r) => r.id !== first?.id).slice(0, 4);
  return (
    <div className="codetab codetab--blank">
      <PaneEmpty
        title="Nothing open yet"
        action={
          ready.length ? (
            <div className="codetab__starts">
              {first ? (
                <button type="button" className="btn btn--primary btn--sm" onClick={() => canvasState.openCode(first.id, { threadId: here?.threadId ?? null })}>
                  <CodeGlyph size={14} /> Open {first.name}’s code
                </button>
              ) : null}
              {others.map((r) => (
                <button key={r.id} type="button" className="btn btn--sm" onClick={() => canvasState.openCode(r.id, { threadId: null })}>
                  <CodeGlyph size={14} /> {r.name}
                </button>
              ))}
            </div>
          ) : null
        }
      >
        Files your agents make, an agent’s browser, automations and a repository’s code open here, beside the conversation.
      </PaneEmpty>
    </div>
  );
}
