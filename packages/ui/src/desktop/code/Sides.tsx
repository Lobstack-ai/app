import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CodeChanged, CodeCommit, CodeEntry, CodeFound, CodeQuery } from '@harness/core';
import { copyText } from '../../lib/clipboard.js';
import { formatRelative } from '../../lib/format.js';
import { G, p } from '../p.js';
import { Btn, Pop, stage, type MenuRow } from '../parts.js';
import { autoMessage, outline } from './find.js';
import { DOWN, FileMark, Found, GIT, MARK_NAME, RIGHT, Spinning, markOf } from './parts.js';
import { baseName, dirName, type CodeSession } from './session.js';

/** What stands beside the editor: the project's files, a search through them, and Source Control. */

const spotOf = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
  const box = stage().getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top };
};

function Section({ name, open, onToggle, extra, children }: { name: string; open: boolean; onToggle: () => void; extra?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className={p('vsec', open && 'open')}>
      <div className="os-vsh">
        <button type="button" className={p('vsh')} aria-expanded={open} onClick={onToggle}>
          <G d={open ? DOWN : RIGHT} s={12} />
          <span className={p('grow clip')}>{name}</span>
        </button>
        {extra}
      </div>
      {open ? <div className={p('vsb')}>{children}</div> : null}
    </div>
  );
}

/* ================================================================ */
/* Explorer                                                          */
/* ================================================================ */

export type Naming = { folder: string; kind: 'file' | 'folder' | 'rename'; was?: string } | null;

export function Explorer({ session: s, naming, setNaming, onDelete, onTerminal, active }: { session: CodeSession; naming: Naming; setNaming: (n: Naming) => void; onDelete: (e: CodeEntry) => void; onTerminal: () => void; active: string | null }): JSX.Element {
  const [open, setOpen] = useState({ tree: true, outline: false, timeline: false });
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; rows: MenuRow[] } | null>(null);
  const flip = (k: keyof typeof open): void => setOpen({ ...open, [k]: !open[k] });
  const marks = new Map((s.status?.files ?? []).map((f) => [f.path, markOf(f)]));

  const name = async (value: string): Promise<void> => {
    const n = naming;
    setNaming(null);
    if (!n || !value.trim()) return;
    const path = n.folder ? `${n.folder}/${value.trim()}` : value.trim();
    try {
      if (n.kind === 'rename') {
        if (path === n.was) return;
        const { path: to } = await s.ask('code.move', { path: n.was!, to: path });
        s.moved(n.was!, to);
        await s.refresh();
      } else {
        await s.ask('code.make', { path, kind: n.kind });
        await s.refresh();
        if (n.kind === 'file') await s.openFile(path);
        else await s.toggle(path, true);
      }
    } catch (err) {
      s.say(err);
    }
  };
  const start = async (kind: 'file' | 'folder', folder: string): Promise<void> => {
    if (folder && !s.open.has(folder)) await s.toggle(folder, true);
    setNaming({ kind, folder });
  };

  const rowsFor = (e: CodeEntry | null): MenuRow[] => {
    const folder = e ? (e.kind === 'folder' ? e.path : dirName(e.path)) : '';
    const { root } = s;
    return [
      { label: 'New File…', run: () => void start('file', folder) },
      { label: 'New Folder…', run: () => void start('folder', folder) },
      ...(e
        ? ([
            null,
            { label: 'Rename…', note: 'F2', run: () => setNaming({ kind: 'rename', folder: dirName(e.path), was: e.path }) },
            { label: 'Delete', note: 'Del', run: () => onDelete(e) },
            null,
            { label: 'Copy Path', run: () => root && void copyText(root.root + root.sep + e.path.split('/').join(root.sep)) },
            { label: 'Copy Relative Path', run: () => void copyText(e.path) },
          ] satisfies MenuRow[])
        : []),
      null,
      { label: 'Open in Terminal', run: onTerminal },
    ];
  };

  const named = (deep: number, value: string, key: string): JSX.Element => (
    <span key={key} className={p('itr')} style={{ paddingLeft: 22 + deep * 14 }}>
      <NameBox value={value} label={naming?.kind === 'rename' ? 'New name' : naming?.kind === 'folder' ? 'Folder name' : 'File name'} onDone={(v) => void name(v)} />
    </span>
  );

  const level = (folder: string, deep: number): JSX.Element => (
    <Fragment key={folder}>
      {naming && naming.kind !== 'rename' && naming.folder === folder ? named(deep, '', 'new') : null}
      {(s.folders.get(folder) ?? []).map((e) => {
        if (naming?.kind === 'rename' && naming.was === e.path) return named(deep, e.name, e.path);
        const on = s.open.has(e.path);
        const mark = marks.get(e.path);
        const dir = e.kind === 'folder';
        return (
          <Fragment key={e.path}>
            <button
              type="button"
              role="treeitem"
              aria-expanded={e.kind === 'folder' ? on : undefined}
              aria-selected={active === e.path}
              aria-level={deep + 1}
              className={p('itr', dir && 'dir', active === e.path && 'on')}
              data-ignored={e.ignored || undefined}
              data-mark={mark}
              style={{ paddingLeft: 8 + deep * 14 + (e.kind === 'folder' ? 0 : 14) }}
              title={e.path}
              onClick={() => void (e.kind === 'folder' ? s.toggle(e.path) : s.openFile(e.path))}
              onContextMenu={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setMenu({ at: spotOf(ev), rows: rowsFor(e) });
              }}
              onKeyDown={(ev) => {
                const all = [...(ev.currentTarget.closest('[role="tree"]')?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
                const i = all.indexOf(ev.currentTarget);
                if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') all[i + (ev.key === 'ArrowDown' ? 1 : -1)]?.focus();
                else if (ev.key === 'ArrowRight' && e.kind === 'folder' && !on) void s.toggle(e.path, true);
                else if (ev.key === 'ArrowLeft' && e.kind === 'folder' && on) void s.toggle(e.path, false);
                else if (ev.key === 'F2') setNaming({ kind: 'rename', folder, was: e.path });
                else if (ev.key === 'Delete') onDelete(e);
                else return;
                ev.preventDefault();
                ev.stopPropagation();
              }}
            >
              {e.kind === 'folder' ? (
                <>
                  <G d={on ? DOWN : RIGHT} s={12} />
                  <G i="folder" s={15} />
                </>
              ) : (
                <FileMark path={e.path} />
              )}
              <span className={p('grow clip')}>{e.name}</span>
              {mark && e.kind === 'file' ? (
                <small className={mark === 'U' || mark === 'A' ? p('igit-U') : p('igit-M')} title={MARK_NAME[mark]}>
                  {mark}
                </small>
              ) : null}
            </button>
            {e.kind === 'folder' && on ? level(e.path, deep + 1) : null}
          </Fragment>
        );
      })}
    </Fragment>
  );

  const doc = active ? s.docs.get(active) : undefined;
  const parts = open.outline && doc?.model ? outline(doc.model.getValue()) : [];
  return (
    <>
      <Section
        name={s.root?.name ?? 'Project'}
        open={open.tree}
        onToggle={() => flip('tree')}
        extra={
          <>
            <button type="button" className={p('vsa')} title="New File" aria-label="New File" onClick={() => void start('file', '')}>
              <G i="plus" s={14} />
            </button>
            <button type="button" className={p('vsa')} title="New Folder" aria-label="New Folder" onClick={() => void start('folder', '')}>
              <G d="M4 6h6l2 2h8v11H4zM12 11v5M9.5 13.500h5" s={14} />
            </button>
            <button type="button" className={p('vsa')} title="Read Again" aria-label="Read the folders again" onClick={() => void s.refresh()}>
              <G i="refresh" s={13} />
            </button>
          </>
        }
      >
        <div
          className={p('itree')}
          role="tree"
          aria-label="Files"
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu({ at: spotOf(e), rows: rowsFor(null) });
          }}
        >
          {level('', 0)}
          {s.folders.get('')?.length === 0 && !naming ? <p className={p('muted ishint')}>This project is empty. Make a file to start</p> : null}
        </div>
      </Section>
      <Section name="Outline" open={open.outline} onToggle={() => flip('outline')}>
        {parts.length ? (
          parts.map((o) => (
            <button key={`${o.line}${o.name}`} type="button" className={p('itr')} style={{ paddingLeft: o.deep ? 34 : 20 }} onClick={() => void s.openFile(active!, { line: o.line })}>
              <G d="M8 6h8M8 12h8M8 18h5" s={12} />
              <span className={p('grow clip')}>{o.name}</span>
              <small className={p('muted num')}>{o.line}</small>
            </button>
          ))
        ) : (
          <p className={p('muted ishint')}>{doc ? 'Nothing to outline in this file' : 'Open a file to see what is in it'}</p>
        )}
      </Section>
      <Section name="Timeline" open={open.timeline} onToggle={() => flip('timeline')}>
        <History session={s} brief />
      </Section>
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

function NameBox({ value, label, onDone }: { value: string; label: string; onDone: (v: string) => void }): JSX.Element {
  const [v, setV] = useState(value);
  const done = useRef(false);
  const end = (out: string): void => {
    if (done.current) return;
    done.current = true;
    onDone(out);
  };
  return (
    <input
      autoFocus
      className="os-namebox"
      value={v}
      aria-label={label}
      placeholder={label}
      spellCheck={false}
      onFocus={(e) => {
        // The name without its ending, which is what people change.
        const dot = value.lastIndexOf('.');
        e.target.setSelectionRange(0, dot > 0 ? dot : value.length);
      }}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => end(v)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') end(v);
        if (e.key === 'Escape') end('');
      }}
    />
  );
}

/* ================================================================ */
/* Search                                                            */
/* ================================================================ */

export function SearchSide({ session: s, focus }: { session: CodeSession; /** Counts each time the person asks for it. */ focus: number }): JSX.Element {
  const [q, setQ] = useState<CodeQuery>({ text: '' });
  const [put, setPut] = useState('');
  const [swap, setSwap] = useState(false);
  const [found, setFound] = useState<CodeFound | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => void box.current?.select(), [focus]);
  const seq = useRef(0);
  const look = (query: CodeQuery): void => {
    const n = (seq.current += 1);
    setSure(false);
    if (query.text.length < (query.regex ? 1 : 2)) {
      setFound(null);
      setProblem(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    void s.ask('code.search', { query }).then(
      (r) => {
        if (n !== seq.current) return;
        setFound(r);
        setProblem(null);
        setBusy(false);
      },
      (err: unknown) => {
        if (n !== seq.current) return;
        setFound(null);
        setProblem(err instanceof Error ? err.message : String(err));
        setBusy(false);
      },
    );
  };
  useEffect(() => {
    const t = setTimeout(() => look(q), 220);
    return () => clearTimeout(t);
  }, [q]);

  const files = [...new Set((found?.hits ?? []).map((h) => h.path))];
  const swapIn = async (paths: string[]): Promise<void> => {
    setSure(false);
    // A file with work in it that isn't saved is left alone: what is on disk is not what the person sees.
    const waiting = new Set(s.dirty().map((d) => d.path));
    const free = paths.filter((x) => !waiting.has(x));
    try {
      const r = free.length ? await s.ask('code.replace', { query: q, with: put, paths: free }) : { files: 0, places: 0, skipped: [] };
      const left = paths.length - free.length + r.skipped.length;
      s.note(`Replaced ${r.places} in ${r.files} ${r.files === 1 ? 'file' : 'files'}${left ? `. ${left} left alone: ${waiting.size ? 'save them first' : 'they changed in between'}` : ''}`);
      await s.look();
      look(q);
    } catch (err) {
      s.say(err);
    }
  };
  const option = (k: 'matchCase' | 'word' | 'regex', label: string, face: string): JSX.Element => (
    <button type="button" className="os-qopt" aria-pressed={Boolean(q[k])} title={label} aria-label={label} onClick={() => setQ({ ...q, [k]: !q[k] })}>
      {face}
    </button>
  );
  return (
    <div className="os-find">
      <div className="os-findrow">
        <button type="button" className={p('vsa')} aria-expanded={swap} title="Replace" aria-label="Show Replace" onClick={() => setSwap(!swap)}>
          <G d={swap ? DOWN : RIGHT} s={12} />
        </button>
        <div>
          <label className={p('iq')}>
            <input ref={box} autoFocus value={q.text} placeholder="Search" aria-label="Search in the project" autoComplete="off" spellCheck={false} onChange={(e) => setQ({ ...q, text: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && look(q)} />
            {option('matchCase', 'Match Case', 'Aa')}
            {option('word', 'Whole Words', 'ab')}
            {option('regex', 'Use a Pattern', '.*')}
          </label>
          {swap ? (
            <label className={p('iq')}>
              <input value={put} placeholder="Replace" aria-label="Replace with" autoComplete="off" spellCheck={false} onChange={(e) => setPut(e.target.value)} />
              <button type="button" className="os-qopt" title="Replace All" aria-label="Replace all" disabled={!files.length} onClick={() => setSure(true)}>
                All
              </button>
            </label>
          ) : null}
          <label className={p('iq')}>
            <input value={q.within ?? ''} placeholder="Only in, like src/ or .ts" aria-label="Only in" autoComplete="off" spellCheck={false} onChange={(e) => setQ({ ...q, within: e.target.value })} />
          </label>
        </div>
      </div>
      {sure && found ? (
        <div className={p('gt-cn')} role="alertdialog" aria-label="Replace all">
          <span className={p('two')}>
            <b>
              Replace {found.hits.length} in {files.length} {files.length === 1 ? 'file' : 'files'}?
            </b>
            <small className={p('muted')}>It is saved in each file right away. Source Control can take it back</small>
          </span>
          <span className={p('row g8')}>
            <Btn kind="white sm" onClick={() => void swapIn(files)}>
              Replace
            </Btn>
            <Btn kind="ghost sm" onClick={() => setSure(false)}>
              Cancel
            </Btn>
          </span>
        </div>
      ) : null}
      <div role="status" className={p('muted ishint')}>
        {problem ?? (busy ? 'Searching…' : found ? (found.hits.length ? `${found.hits.length}${found.truncated ? ' or more' : ''} in ${files.length} ${files.length === 1 ? 'file' : 'files'}` : 'Nothing found') : 'Looks in every file git would keep')}
      </div>
      {files.map((path) => {
        const hits = found!.hits.filter((h) => h.path === path);
        const folded = shut.has(path);
        return (
          <div key={path}>
            <div className="os-hitfile">
              <button type="button" className={p('itr')} aria-expanded={!folded} title={path} onClick={() => setShut((was) => new Set(folded ? [...was].filter((x) => x !== path) : [...was, path]))}>
                <G d={folded ? RIGHT : DOWN} s={12} />
                <FileMark path={path} />
                <span className={p('clip')}>{baseName(path)}</span>
                <small className={p('muted clip grow')}>{dirName(path)}</small>
                <small className={p('muted num')}>{hits.length}</small>
              </button>
              {swap ? (
                <button type="button" className={p('gt-u')} title="Replace in This File" aria-label={`Replace in ${path}`} onClick={() => void swapIn([path])}>
                  <G i="check" s={13} />
                </button>
              ) : null}
            </div>
            {folded
              ? null
              : hits.map((h) => (
                  <button key={`${h.line}:${h.at}`} type="button" className={p('isr')} onClick={() => void s.openFile(path, { line: h.line, col: h.at + 1, length: h.length })}>
                    <small className={p('muted num')}>{h.line}</small>
                    <span className={p('clip')}>
                      <Found text={h.text} at={h.at} length={h.length} />
                    </span>
                  </button>
                ))}
          </div>
        );
      })}
    </div>
  );
}

/* ================================================================ */
/* Source Control                                                    */
/* ================================================================ */

export interface GitDoes {
  busy: 'check' | 'sync' | 'commit' | null;
  branches: () => void;
  check: () => void;
  sync: () => void;
  commit: (message: string, all: boolean, then?: 'sync') => Promise<boolean>;
  discard: (files: CodeChanged[]) => void;
  stopMerge: () => void;
}

export function GitSide({ session: s, git, active }: { session: CodeSession; git: GitDoes; active: string | null }): JSX.Element {
  const [message, setMessage] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const st = s.status;
  if (!st) {
    return s.statusProblem ? (
      <div className={p('gt-em')}>
        <G d={GIT.branch} s={26} w={1.4} />
        <b>Git Isn’t Ready</b>
        <small className={p('muted')}>{s.statusProblem}</small>
      </div>
    ) : (
      <p className={p('muted ishint')}>Reading…</p>
    );
  }
  const staged = st.files.filter((f) => f.staged);
  const clashes = st.files.filter((f) => f.unstaged === '!');
  const ready = staged.length ? staged : st.files;
  const all = staged.length === 0;
  const stage = (paths: string[], on: boolean): void => void s.ask('code.stage', { paths, on }).then((r) => s.took(r), (e: unknown) => s.say(e));
  const words = (): string => message.trim() || (st.merging ? `Bring in ${st.upstream ?? 'the other changes'}` : autoMessage(ready.map((f) => ({ path: f.path, mark: (all ? f.unstaged : f.staged) ?? 'M' }))));
  const commit = (then?: 'sync'): void => void git.commit(words(), all, then).then((ok) => ok && setMessage(''));

  const remote = st.remote ?? 'the shared copy';
  const next: { label: string; icon: string; run: (() => void) | null; count?: string } = git.busy
    ? { label: git.busy === 'check' ? `Checking ${remote}…` : git.busy === 'commit' ? 'Committing…' : 'Syncing…', icon: GIT.sync, run: null }
    : st.files.length || st.merging
      ? { label: clashes.length ? 'Settle the Files Below First' : `${st.merging ? 'Finish the Merge on' : all ? 'Commit All to' : 'Commit to'} ${st.branch ?? 'this commit'}`, icon: 'M5 12l4.500 4.500L19 7', run: clashes.length ? null : () => commit() }
      : st.remote && st.branch && !st.upstream
        ? { label: 'Publish Branch', icon: GIT.up, run: git.sync }
        : st.remote && (st.ahead || st.behind)
          ? { label: 'Sync Changes', icon: GIT.sync, run: git.sync, count: [st.behind ? `${st.behind}↓` : '', st.ahead ? `${st.ahead}↑` : ''].filter(Boolean).join(' ') }
          : { label: 'Nothing to Commit', icon: 'M5 12l4.500 4.500L19 7', run: null };

  const row = (f: CodeChanged): JSX.Element => {
    const mark = markOf(f);
    const part = Boolean(f.staged && f.unstaged);
    return (
      <div key={f.path} className={p('gt-f', active === f.path && 'on')}>
        <label title={f.staged ? 'Leave Out of the Next Commit' : 'Put in the Next Commit'}>
          <input
            type="checkbox"
            checked={Boolean(f.staged)}
            ref={(el) => {
              if (el) el.indeterminate = part;
            }}
            aria-label={`${f.path} in the next commit`}
            onChange={() => stage([f.path, ...(f.from ? [f.from] : [])], !f.staged || part)}
          />
        </label>
        <button type="button" title={f.from ? `${f.from} → ${f.path}` : f.path} onClick={() => s.go({ kind: 'diff', path: f.path })} onDoubleClick={() => mark !== 'D' && void s.openFile(f.path)}>
          <FileMark path={f.path} />
          <span className={p('clip')}>{baseName(f.path)}</span>
          <small className={p('muted clip')}>{dirName(f.path)}</small>
        </button>
        <button type="button" className={p('gt-u')} title="Undo Changes…" aria-label={`Undo changes to ${f.path}`} onClick={() => git.discard([f])}>
          <G d={GIT.back} s={14} />
        </button>
        <small className={mark === 'U' || mark === 'A' ? p('igit-U') : p('igit-M')} data-mark={mark} title={MARK_NAME[mark]}>
          {mark}
        </small>
      </div>
    );
  };

  return (
    <div className="os-git">
      <div className={p('gt-h')}>
        <button type="button" className={p('gt-b')} onClick={git.branches} title="Switch or Make a Branch">
          <G d={GIT.branch} s={15} />
          <span className={p('grow clip')}>{st.branch ?? (st.head ? `At ${st.head.slice(0, 7)}` : 'No branch')}</span>
          <G d={DOWN} s={13} />
        </button>
        {st.remote ? (
          <Btn kind="ghost icon sm" title={`Check ${remote} for Changes`} aria-label={`Check ${remote} for changes`} disabled={git.busy !== null} onClick={git.check}>
            <Spinning on={git.busy === 'check'} d={GIT.sync} />
          </Btn>
        ) : null}
      </div>
      <div className={p('gt-c')}>
        {st.files.length || st.merging ? (
          <div className={p('gt-m')}>
            <textarea
              rows={2}
              value={message}
              placeholder="What changed? Leave it empty and Lobstack names the files"
              aria-label="What changed"
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && next.run) {
                  e.preventDefault();
                  commit();
                }
              }}
            />
          </div>
        ) : null}
        <span className={p('gt-go')}>
          <button type="button" className={p('btn', next.run && 'white')} disabled={!next.run} onClick={() => next.run?.()}>
            <Spinning on={git.busy !== null} d={next.icon} />
            <span className={p('clip')}>{next.label}</span>
            {next.count ? <span className={p('num gt-n')}>{next.count}</span> : null}
          </button>
          {st.files.length && !clashes.length && !git.busy ? (
            <button
              type="button"
              className={p('btn white gt-more')}
              aria-label="More ways to commit"
              aria-haspopup="menu"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu(spotOf({ clientX: r.right - 240, clientY: r.bottom + 6 }));
              }}
            >
              <G d={DOWN} s={13} w={2} />
            </button>
          ) : null}
        </span>
        {menu ? (
          <Pop
            at={menu}
            onClose={() => setMenu(null)}
            rows={[
              { label: 'Commit', run: () => commit() },
              { label: 'Commit and Sync', disabled: !st.remote, run: () => commit('sync') },
              null,
              { label: 'Put Every File In', disabled: staged.length === st.files.length, run: () => stage(st.files.map((f) => f.path), true) },
              { label: 'Leave Every File Out', disabled: all, run: () => stage(staged.map((f) => f.path), false) },
              null,
              { label: 'Undo Every Change…', run: () => git.discard(st.files) },
            ]}
          />
        ) : null}
      </div>
      {st.merging ? (
        <div className={p('gt-cn')}>
          <span className={p('two')}>
            <b>A Merge Is Waiting</b>
            <small className={p('muted')}>{clashes.length ? 'Open each file marked !, keep the lines you want, then tick it' : 'Every file is settled. Commit to finish it'}</small>
          </span>
          <Btn kind="sm" onClick={git.stopMerge}>
            Stop the Merge
          </Btn>
        </div>
      ) : null}
      {!st.remote ? (
        <div className={p('gt-cn')}>
          <span className={p('two')}>
            <b>Only on This Computer</b>
            <small className={p('muted')}>Add a remote called origin to share it or back it up</small>
          </span>
        </div>
      ) : null}
      {st.files.length ? (
        <>
          <div className={p('ish2')}>
            Changes <small className={p('muted num')}>{st.files.length}</small>
            <span className={p('grow')} />
            <button type="button" className={p('link')} onClick={() => (staged.length === st.files.length ? stage(staged.map((f) => f.path), false) : stage(st.files.map((f) => f.path), true))}>
              {staged.length === st.files.length ? 'Untick All' : 'Tick All'}
            </button>
          </div>
          {st.files.map(row)}
          {st.truncated ? <p className={p('muted ishint')}>More files than fit here have changed</p> : null}
        </>
      ) : null}
      <div className={p('ish2')}>
        History
        <span className={p('grow')} />
        <small className={p('muted')}>{st.checkedAt ? `Checked ${formatRelative(st.checkedAt)}` : ''}</small>
      </div>
      <History session={s} />
    </div>
  );
}

function History({ session: s, brief = false }: { session: CodeSession; brief?: boolean }): JSX.Element {
  const [commits, setCommits] = useState<CodeCommit[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { head = null, ahead = 0, upstream = null } = s.status ?? {};
  useEffect(() => {
    let live = true;
    void s.ask('code.log', { limit: brief ? 15 : 40 }).then((r) => live && setCommits(r.commits), () => live && setCommits([]));
    return () => {
      live = false;
    };
  }, [s, head, ahead, upstream, brief]);
  if (commits?.length === 0) return <p className={p('muted ishint')}>No commits yet</p>;
  return (
    <>
      {(commits ?? []).map((c, i) => (
        <Fragment key={c.sha}>
          <button type="button" className={p('gt-k', c.local && 'loc', open === c.sha && 'open')} aria-expanded={brief ? undefined : open === c.sha} onClick={() => !brief && setOpen(open === c.sha ? null : c.sha)}>
            <i />
            <span className={p('two grow')}>
              <span className={p('clip')}>{c.subject}</span>
              <small className={p('muted')}>
                {c.author} · {formatRelative(c.date)}
                {c.local ? ` · not on ${s.status?.remote ?? 'the shared copy'} yet` : ''}
              </small>
            </span>
          </button>
          {open === c.sha ? (
            <div className={p('gt-kx')}>
              <span className={p('mono')}>{c.sha.slice(0, 7)}</span>
              {c.files.slice(0, 20).map((f) => (
                <span key={f} className={p('clip')}>
                  {f}
                </span>
              ))}
              {c.files.length > 20 ? <span>and {c.files.length - 20} more</span> : null}
              <span className={p('row g8')}>
                <Btn kind="sm" onClick={() => void copyText(c.sha)}>
                  Copy ID
                </Btn>
                {i === 0 && (c.local || !s.status?.remote) ? (
                  <Btn
                    kind="sm"
                    onClick={() =>
                      void s.ask('code.uncommit', {}).then(
                        (r) => {
                          s.took(r.status);
                          s.note('That commit is undone. Its changes are back, and nothing was lost');
                        },
                        (e: unknown) => s.say(e),
                      )
                    }
                  >
                    Undo This Commit
                  </Btn>
                ) : null}
              </span>
            </div>
          ) : null}
        </Fragment>
      ))}
    </>
  );
}
