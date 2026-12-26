import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CodeEntry, CodeFound, CodeQuery } from '@harness/core';
import { copyText } from '../../lib/clipboard.js';
import { formatRelative } from '../../lib/format.js';
import { G, p } from '../p.js';
import { Btn, Pop, type MenuRow } from '../parts.js';
import { scan } from './astac.js';
import { outline } from './find.js';
import { useLog } from './GitSide.js';
import { DOWN, FileMark, Found, MARK_NAME, RIGHT, markOf, spotOf } from './parts.js';
import { baseName, dirName, isAstac, type CodeSession } from './session.js';

/** What stands beside the editor: the project's files, and a search through them. */

function Section({ name, open, onToggle, extra, children }: { name: string; open: boolean; onToggle: () => void; extra?: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className={p('vsec', open && 'open')}>
      <div className="os-vsh">
        <button type="button" className={p('vsh')} aria-expanded={open} onClick={onToggle}>
          <G d={open ? DOWN : RIGHT} s={12} />
          <span className={p('grow')}>{name}</span>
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

export function Explorer({ session: s, naming, setNaming, onDelete, onTerminal, onHistory, active }: { session: CodeSession; naming: Naming; setNaming: (n: Naming) => void; onDelete: (e: CodeEntry) => void; onTerminal: () => void; onHistory: () => void; active: string | null }): JSX.Element {
  const [open, setOpen] = useState({ tree: true, outline: true, timeline: false });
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
        {doc?.model && isAstac(doc.path) ? (
          <AstacOutline text={doc.model.getValue()} onGo={(line) => void s.openFile(doc.path, { line })} />
        ) : parts.length ? (
          parts.map((o) => (
            <button key={`${o.line}${o.name}`} type="button" className={p('itr')} style={{ paddingLeft: o.deep ? 34 : 20 }} onClick={() => void s.openFile(active!, { line: o.line })}>
              <G d="M8 6h8M8 12h8M8 18h5" s={12} c="var(--t3)" />
              <span className={p('grow clip')}>{o.name}</span>
              <small className={p('muted num')}>{o.line}</small>
            </button>
          ))
        ) : (
          <p className={p('muted ishint')}>{doc ? 'No functions in this file' : 'Open a file to see what is in it'}</p>
        )}
      </Section>
      <Section name="Timeline" open={open.timeline} onToggle={() => flip('timeline')}>
        <Timeline session={s} onGo={onHistory} />
      </Section>
      {menu ? <Pop at={menu.at} rows={menu.rows} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

const KIND = { agent: 'M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM4 21a8 8 0 0 1 16 0', type: 'M4 6h16M4 12h16M4 18h10', fn: 'M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5' };
/** What an Astac file declares, and everywhere it can do something that can't be undone. */
function AstacOutline({ text, onGo }: { text: string; onGo: (line: number) => void }): JSX.Element {
  const { outline: all, calls } = scan(text);
  const bang = calls.filter((c) => c.does.endsWith('!'));
  return (
    <div className={p('lol')}>
      {all.length ? (
        all.map((o) => (
          <button key={o.line} type="button" className={p('lol-r')} style={{ paddingLeft: o.deep ? 24 : 8 }} onClick={() => onGo(o.line)}>
            <G d={KIND[o.kind]} s={14} />
            <span className={p('grow clip')}>{o.name}</span>
            <small className={p('muted num')}>{o.line}</small>
          </button>
        ))
      ) : (
        <p className={p('muted')}>Nothing to outline yet</p>
      )}
      <div className={p('lsh')}>Can’t be undone</div>
      {bang.length ? (
        bang.map((c, i) => (
          <button key={i} type="button" className={p('lol-r')} onClick={() => onGo(c.line)}>
            <code className={p('lbang')}>{c.does}</code>
            <span className={p('grow')} />
            <small className={p('muted num')}>{c.line}</small>
          </button>
        ))
      ) : (
        <p className={p('muted')}>Nothing. This file never needs a yes</p>
      )}
      <div className={p('lsh')}>Reaches outside</div>
      {calls.length ? (
        [...new Set(calls.map((c) => c.does))].map((k) => (
          <div key={k} className={p('lol-r static')}>
            <code>{k}</code>
            <span className={p('grow')} />
            <small className={p('muted num')}>{calls.filter((c) => c.does === k).length}×</small>
          </div>
        ))
      ) : (
        <p className={p('muted')}>Nothing</p>
      )}
    </div>
  );
}

function Timeline({ session: s, onGo }: { session: CodeSession; onGo: () => void }): JSX.Element {
  const { commits } = useLog(s, 15);
  if (!commits.length) return <p className={p('muted ishint')}>No commits yet</p>;
  return (
    <>
      {commits.map((c) => (
        <button key={c.sha} type="button" className={p('icm')} style={{ paddingLeft: 20, width: '100%', textAlign: 'left' }} onClick={onGo}>
          <G d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v6M12 16v6" s={12} c="var(--t3)" />
          <span className={p('grow clip')}>{c.subject}</span>
          <small className={p('muted')}>{formatRelative(c.date)}</small>
        </button>
      ))}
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
            <input ref={box} autoFocus value={q.text} placeholder="Search in the project" aria-label="Search in the project" autoComplete="off" spellCheck={false} onChange={(e) => setQ({ ...q, text: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && look(q)} />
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

