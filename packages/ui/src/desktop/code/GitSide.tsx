import { Fragment, useEffect, useRef, useState } from 'react';
import type { CodeChanged, CodeCommit, CodePull } from '@harness/core';
import { copyText } from '../../lib/clipboard.js';
import { formatRelative } from '../../lib/format.js';
import { openUrl } from '../../lib/openUrl.js';
import { G, p } from '../p.js';
import { Btn, Pop } from '../parts.js';
import { autoMessage } from './find.js';
import { DOWN, FileMark, GIT, MARK_NAME, Spinning, markOf, spotOf } from './parts.js';
import { baseName, dirName, type CodeSession } from './session.js';

/** Source Control: one main button, and it is always the next step. */

export type GitBusy = 'check' | 'sync' | 'commit' | null;
export interface GitDoes {
  busy: GitBusy;
  /** The GitHub connection is there. */
  github: boolean;
  /** This branch's pull request. */
  pr: CodePull | null;
  branches: (from?: string) => void;
  check: () => void;
  sync: () => void;
  commit: (then?: 'sync') => void;
  discard: (files: CodeChanged[]) => void;
  undoCommit: () => void;
  stopMerge: () => void;
  track: () => void;
  put: () => void;
  connect: () => void;
  openPr: () => void;
  mergePr: () => void;
  toMain: () => void;
}

const FACE: Record<string, string> = { U: p('igit-U'), D: p('igit-D'), '!': p('igit-D') };

/** The files going into the next commit. A merge takes all of them. */
export const ticked = (s: CodeSession): CodeChanged[] => (s.status?.merging ? s.status.files : (s.status?.files ?? []).filter((f) => !s.off.has(f.path)));
export const wordsFor = (s: CodeSession): string => {
  const st = s.status;
  return s.message.trim() || (st?.merging ? `Bring in ${st.upstream ?? 'the other changes'}` : autoMessage(ticked(s).map((f) => ({ path: f.path, mark: markOf(f) }))));
};

/** The commits here, and what is on the shared copy and not here yet. */
export function useLog(s: CodeSession, limit = 40): { commits: CodeCommit[]; coming: CodeCommit[]; known: boolean } {
  const [log, setLog] = useState<{ commits: CodeCommit[]; coming: CodeCommit[]; known: boolean }>({ commits: [], coming: [], known: false });
  const { head = null, ahead = 0, behind = 0, upstream = null } = s.status ?? {};
  useEffect(() => {
    if (!s.place) return undefined;
    let live = true;
    void s.ask('code.log', { limit }).then((r) => live && setLog({ ...r, known: true }), () => live && setLog({ commits: [], coming: [], known: true }));
    return () => {
      live = false;
    };
  }, [s, head, ahead, behind, upstream, limit]);
  return log;
}

interface Next {
  label: string;
  icon: string;
  run: (() => void) | null;
  counts?: boolean;
}
export function nextStep(s: CodeSession, git: GitDoes): Next {
  const st = s.status!;
  const where = st.remote ?? 'the shared copy';
  const clashes = st.files.some((f) => f.unstaged === '!');
  if (git.busy) return { label: git.busy === 'check' ? `Checking ${where}…` : git.busy === 'commit' ? 'Committing…' : 'Syncing…', icon: GIT.sync, run: null };
  if (clashes) return { label: 'Settle the Files Below First', icon: CHECK, run: null };
  if (st.files.length || st.merging) return { label: st.merging ? 'Finish the Merge' : `Commit to ${st.branch ?? 'this commit'}`, icon: CHECK, run: ticked(s).length || st.merging ? () => git.commit() : null };
  if (st.remote && st.branch && !st.upstream) return { label: 'Publish Branch', icon: GIT.up, run: git.sync };
  if (st.remote && (st.ahead || st.behind)) return { label: 'Sync Changes', icon: GIT.sync, run: git.sync, counts: true };
  if (canPull(s, git)) return { label: 'Open a Pull Request', icon: GIT.pull, run: git.openPr };
  return { label: 'Nothing to Commit', icon: CHECK, run: null };
}
const CHECK = 'M5 12l5 5L20 7';
const MAIN = /^(main|master)$/;
export const canPull = (s: CodeSession, git: GitDoes): boolean => Boolean(git.github && s.status?.remote === 'GitHub' && s.status.branch && !MAIN.test(s.status.branch) && !git.pr);

export function GitSide({ session: s, git, active }: { session: CodeSession; git: GitDoes; active: string | null }): JSX.Element {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { commits, coming } = useLog(s);
  const more = useRef<HTMLButtonElement>(null);
  const st = s.status;
  if (!st) {
    return s.statusProblem ? (
      <div className={p('gt-em')}>
        <G d={GIT.branch} s={26} w={1.4} c="var(--t3)" />
        <b>Git Isn’t Ready</b>
        <small className={p('muted')}>{s.statusProblem}</small>
      </div>
    ) : (
      <p className={p('muted ishint')}>Reading…</p>
    );
  }
  if (st.untracked) {
    return (
      <div className={p('gt-em')}>
        <G d={GIT.branch} s={26} w={1.4} c="var(--t3)" />
        <b>Keep a History of This Project</b>
        <small className={p('muted')}>Git remembers every version, so you can always go back. It stays on this computer</small>
        <Btn kind="white" onClick={git.track}>
          Start Tracking Changes
        </Btn>
      </div>
    );
  }
  const next = nextStep(s, git);
  const where = st.remote ?? 'the shared copy';
  const on = ticked(s);
  const { pr } = git;

  const row = (f: CodeChanged): JSX.Element => {
    const mark = markOf(f);
    const face = mark === 'A' ? 'U' : mark === 'R' ? 'M' : mark;
    const out = s.off.has(f.path) && !st.merging;
    return (
      <div key={f.path} className={p('gt-f', active === f.path && 'on')}>
        <label title="Include in the commit">
          <input
            type="checkbox"
            checked={!out}
            disabled={st.merging}
            aria-label={`Include ${f.path}`}
            onChange={() => {
              if (out) s.off.delete(f.path);
              else s.off.add(f.path);
              s.changed();
            }}
          />
        </label>
        <button type="button" title={f.from ? `${f.from} → ${f.path}` : f.path} onClick={() => s.go({ kind: 'diff', path: f.path })} onDoubleClick={() => mark !== 'D' && void s.openFile(f.path)}>
          <FileMark path={f.path} />
          <span className={p('clip')}>{baseName(f.path)}</span>
          <small className={p('muted clip')}>{dirName(f.path)}</small>
        </button>
        <button type="button" className={p('gt-u')} title="Undo Changes" aria-label={`Undo changes to ${f.path}`} onClick={() => git.discard([f])}>
          <G d={GIT.back} s={14} />
        </button>
        <small className={FACE[face] ?? p('igit-M')} title={MARK_NAME[mark]}>
          {face}
        </small>
      </div>
    );
  };

  return (
    <div className={p('gt')}>
      <div className={p('gt-h')}>
        <button type="button" className={p('gt-b')} aria-haspopup="dialog" onClick={() => git.branches()}>
          <G d={GIT.branch} s={15} />
          <span className={p('grow clip')}>{st.branch ?? (st.head ? `At ${st.head.slice(0, 7)}` : 'No branch')}</span>
          <G d={DOWN} s={13} />
        </button>
        {st.remote ? (
          <Btn kind="ghost icon sm" title={`Check ${where} for changes`} aria-label={`Check ${where} for changes`} disabled={git.busy !== null} onClick={git.check}>
            <Spinning on={git.busy === 'check'} d={GIT.sync} />
          </Btn>
        ) : null}
      </div>
      <div className={p('gt-c')}>
        {st.files.length || st.merging ? (
          <div className={p('gt-m')}>
            <textarea
              rows={2}
              value={s.message}
              placeholder="What changed? Leave it empty and Lobstack writes it"
              aria-label="What changed"
              onChange={(e) => {
                s.message = e.target.value;
                s.changed();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && next.run) {
                  e.preventDefault();
                  git.commit();
                }
              }}
            />
          </div>
        ) : null}
        <span className={p('gt-go')}>
          <button type="button" className={p('btn', next.run && 'white')} disabled={!next.run} onClick={() => next.run?.()}>
            <Spinning on={git.busy !== null} d={next.icon} w={1.9} />
            <span className={p('clip')}>{next.label}</span>
            {next.counts ? (
              <span className={p('num gt-n')}>
                {st.behind ? (
                  <>
                    <G d={GIT.down} s={12} w={2} />
                    {st.behind}
                  </>
                ) : null}
                {st.ahead ? (
                  <>
                    <G d={GIT.up} s={12} w={2} />
                    {st.ahead}
                  </>
                ) : null}
              </span>
            ) : null}
          </button>
          {st.files.length && next.run && st.remote ? (
            <button
              ref={more}
              type="button"
              className={p('btn white gt-more')}
              aria-label="More ways to commit"
              aria-haspopup="menu"
              onClick={() => {
                const r = more.current!.getBoundingClientRect();
                const at = spotOf({ clientX: r.right, clientY: r.bottom + 6 });
                setMenu({ x: at.x - 190, y: at.y });
              }}
            >
              <G d={DOWN} s={13} w={2} />
            </button>
          ) : null}
        </span>
      </div>
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Commit', note: 'Ctrl Enter', run: () => git.commit() },
            { label: 'Commit and Sync', run: () => git.commit('sync') },
            { label: 'Commit to a New Branch…', run: () => git.branches() },
          ]}
        />
      ) : null}
      {st.merging ? (
        <div className={p('gt-cn')}>
          <span className={p('two grow')}>
            <b>A Merge Is Waiting</b>
            <small className={p('muted')}>{st.files.some((f) => f.unstaged === '!') ? 'Open each file marked !, keep the lines you want, then save it' : 'Every file is settled. Commit to finish it'}</small>
          </span>
          <Btn kind="sm" onClick={git.stopMerge}>
            Stop
          </Btn>
        </div>
      ) : null}
      {st.remote ? null : (
        <div className={p('gt-cn')}>
          <span className={p('two grow')}>
            <b>{git.github ? 'Only on this computer' : 'GitHub isn’t connected'}</b>
            <small className={p('muted')}>{git.github ? 'Put it on GitHub to back it up and work with others' : 'Connect it to back up and share your code'}</small>
          </span>
          <Btn kind="sm" onClick={git.github ? git.put : git.connect}>
            {git.github ? 'Put on GitHub' : 'Connect'}
          </Btn>
        </div>
      )}
      {pr ? (
        <div className={p('gt-pr')}>
          <div className={p('row g8')}>
            <span className={pr.state === 'merged' ? undefined : p('igit-U')} style={{ display: 'inline-flex', ...(pr.state === 'merged' ? { color: 'var(--blue)' } : {}) }}>
              <G d={GIT.pull} s={15} />
            </span>
            <button type="button" className={p('two grow')} title="Open on GitHub" onClick={() => void openUrl(pr.url)}>
              <b className={p('clip')}>{pr.title}</b>
              <small className={p('muted')}>
                #{pr.number} into {pr.into} · {pr.state === 'merged' ? 'merged' : pr.state === 'closed' ? 'closed' : { none: 'no checks', running: 'checks running', passed: 'checks passed', failed: 'checks failed' }[pr.checks]}
              </small>
            </button>
          </div>
          {pr.state === 'open' ? (
            <Btn kind="sm" disabled={pr.checks === 'running'} onClick={git.mergePr}>
              Merge…
            </Btn>
          ) : (
            <Btn kind="sm" onClick={git.toMain}>
              Go to {pr.into === 'main' ? 'Main' : pr.into}
            </Btn>
          )}
        </div>
      ) : null}
      {st.files.length ? (
        <>
          <div className={p('ish2')}>
            Changes <small className={p('muted num')}>{st.files.length}</small>
            <span className={p('grow')} />
            {st.merging ? null : (
              <button
                type="button"
                className={p('link')}
                onClick={() => {
                  if (on.length === st.files.length) st.files.forEach((f) => s.off.add(f.path));
                  else s.off.clear();
                  s.changed();
                }}
              >
                {on.length === st.files.length ? 'Untick All' : 'Tick All'}
              </button>
            )}
          </div>
          {st.files.map(row)}
          {st.truncated ? <p className={p('muted ishint')}>More files than fit here have changed</p> : null}
        </>
      ) : null}
      {coming.length ? (
        <>
          <div className={p('ish2')}>
            New on {where} <small className={p('muted num')}>{st.behind}</small>
          </div>
          {coming.map((c) => (
            <div key={c.sha} className={p('gt-k new')}>
              <i />
              <span className={p('two grow')}>
                <span className={p('clip')}>{c.subject}</span>
                <small className={p('muted')}>
                  {c.author} · {formatRelative(c.date)}
                </small>
              </span>
            </div>
          ))}
        </>
      ) : null}
      <div className={p('ish2')}>
        History
        <span className={p('grow')} />
        <small className={p('muted')}>{st.checkedAt ? `Checked ${formatRelative(st.checkedAt)}` : ''}</small>
      </div>
      {commits.map((c, i) => (
        <Fragment key={c.sha}>
          <button type="button" className={p('gt-k', c.local && 'loc', open === c.sha && 'open')} aria-expanded={open === c.sha} onClick={() => setOpen(open === c.sha ? null : c.sha)}>
            <i />
            <span className={p('two grow')}>
              <span className={p('clip')}>{c.subject}</span>
              <small className={p('muted')}>
                {c.author} · {formatRelative(c.date)}
                {c.local ? ` · not on ${where} yet` : ''}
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
                <Btn
                  kind="sm"
                  onClick={() => {
                    void copyText(c.sha);
                    s.note('Copied');
                  }}
                >
                  Copy ID
                </Btn>
                {i === 0 && commits.length > 1 && (c.local || !st.remote) ? (
                  <Btn kind="sm" onClick={git.undoCommit}>
                    Undo This Commit
                  </Btn>
                ) : null}
                <Btn kind="sm" onClick={() => git.branches(c.sha)}>
                  Branch From Here
                </Btn>
              </span>
            </div>
          ) : null}
        </Fragment>
      ))}
    </div>
  );
}
