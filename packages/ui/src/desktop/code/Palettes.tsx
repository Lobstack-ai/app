import { useEffect, useState } from 'react';
import type { CodeBranch, CodePlace } from '@harness/core';
import { formatRelative } from '../../lib/format.js';
import { G, p } from '../p.js';
import { branchName, closest } from './find.js';
import { FileMark, GIT } from './parts.js';
import { baseName, dirName, type CodeSession } from './session.js';

/* ---------------------------- go to file, and every command ---------------------------- */

export function Palette({ session: s, open, commands, onClose }: { session: CodeSession; /** What is already typed: `>` for commands, `:` for a line. */ open: string; commands: Array<{ label: string; key?: string; run: () => void; off?: boolean }>; onClose: () => void }): JSX.Element {
  const [cmds, setCmds] = useState(open === '>');
  const [text, setText] = useState(open === '>' ? '' : open);
  const [files, setFiles] = useState<string[]>(s.files ?? []);
  const [at, setAt] = useState(0);
  useEffect(() => void s.allFiles().then(setFiles, (e: unknown) => s.say(e)), [s]);
  const inFile = s.at.kind === 'file' ? s.at.path : null;
  const line = /^:(\d*)$/.exec(text);
  const recent = s.tabs.flatMap((t) => (t.kind === 'file' ? [t.path] : [])).reverse();
  const rows: Array<{ key: string; label: string; note: string; path?: string; run: () => void }> = cmds
    ? closest(text, commands.filter((c) => !c.off), (c) => c.label, 40).map((c) => ({ key: c.label, label: c.label, note: c.key ?? '', run: c.run }))
    : line
      ? inFile
        ? [{ key: 'line', label: line[1] ? `Go to line ${line[1]}` : 'Type a line number', note: baseName(inFile), run: () => line[1] && void s.openFile(inFile, { line: Math.max(1, Number(line[1])) }) }]
        : []
      : closest(text, text.trim() ? files : [...recent, ...files.filter((f) => !recent.includes(f))], (f) => f, 40).map((f) => ({ key: f, label: f, note: '', path: f, run: () => void s.openFile(f) }));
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
      <div className={p('ipal')} role="dialog" aria-label={cmds ? 'Commands' : 'Go to file'}>
        <input
          autoFocus
          value={text}
          placeholder={cmds ? 'Type a command' : 'Go to a file'}
          aria-label={cmds ? 'Type a command' : 'Go to a file'}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => {
            // Typed in front of a file's name, as in other editors: every command.
            const asks = !cmds && e.target.value.startsWith('>');
            if (asks) setCmds(true);
            setText(asks ? e.target.value.slice(1) : e.target.value);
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

export function Branches({ session: s, from, onClose, onPlace, onGo, onMake, onDelete }: { session: CodeSession; /** A new one starts at this commit instead of here. */ from?: string | undefined; onClose: () => void; onPlace: (p: CodePlace) => void; onGo: (name: string) => void; onMake: (name: string, from?: string) => void; onDelete: (b: CodeBranch) => void }): JSX.Element {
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
    if (make) onMake(to, from);
    else onGo(to);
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
              <small className={p('muted')}>from {from ? from.slice(0, 7) : (s.status?.branch ?? 'here')}</small>
            </button>
          ) : null}
          {list.map((b) => (
            <div key={b.name} className={p('gt-br', b.current && 'cur')}>
              <button type="button" disabled={agent && !b.current} onClick={() => (b.threadId ? (onClose(), onPlace({ repoId: s.place!.repoId, threadId: b.threadId })) : b.current ? onClose() : go(b.name, false))}>
                <G {...(b.current ? { i: 'check' as const } : { d: GIT.branch })} s={15} />
                <span className={p('grow clip')}>{b.threadId ? b.subject : b.name}</span>
                <small className={p('muted clip')}>{b.current ? 'You’re here' : b.threadId ? 'An agent’s copy' : b.waiting ? 'Has changes waiting' : b.remote ? `On ${s.status?.remote ?? 'the shared copy'}` : formatRelative(b.date)}</small>
              </button>
              {b.current || b.remote || b.threadId || agent || /^(main|master)$/.test(b.name) ? null : (
                <button type="button" className={p('gt-u')} title="Delete Branch" aria-label={`Delete ${b.name}`} onClick={() => (onClose(), onDelete(b))}>
                  <G i="trash" s={14} />
                </button>
              )}
            </div>
          ))}
          {all && !list.length && !fresh ? <div className={p('muted iempty')}>No branches yet</div> : null}
        </div>
      </div>
    </>
  );
}
