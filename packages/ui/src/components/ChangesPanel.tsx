import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangedFile, Id, ThreadChanges } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { openUrl } from '../lib/openUrl.js';
import { DiffView, splitDiff } from './DiffView.js';
import { ArrowOut, Check, Cross, GitHubMark, Spinner } from './Icon.js';
import { useExitThen } from '../lib/presence.js';
import './changes.css';

/*
 * WHAT A CODING BOT CHANGED, AND SENDING IT ON.
 *
 * A thread that works in a repository has its own branch. This is that branch
 * without a terminal: every file it touched and the diff, then the three
 * steps from "the bot did something" to "a colleague can review it" -- commit,
 * push, pull request -- as buttons, each one available only when the one
 * before it is done.
 */

/**
 * The thread's changes, refetched when a run ends (presence moves) or the
 * thread changes. `undefined` while the first answer is in flight.
 */
export function useThreadChanges(threadId: Id | null, enabled: boolean): {
  changes: ThreadChanges | null | undefined;
  reload: () => void;
  set: (c: ThreadChanges) => void;
} {
  const state = useAppState();
  const actions = useActions();
  const [changes, setChanges] = useState<ThreadChanges | null | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const botRuns = useMemo(
    () => Object.values(state.presence).reduce((n, p) => n + p.activeRuns, 0),
    [state.presence],
  );

  useEffect(() => {
    setChanges(undefined);
  }, [threadId]);

  useEffect(() => {
    if (!threadId || !enabled) {
      setChanges(null);
      return;
    }
    const mine = ++seq.current;
    const t = setTimeout(() => {
      void actions.repoChanges(threadId).then((c) => {
        if (mine === seq.current && c !== undefined) setChanges(c);
      });
    }, 250);
    return () => clearTimeout(t);
  }, [actions, threadId, enabled, botRuns, tick]);

  return {
    changes,
    reload: useCallback(() => setTick((n) => n + 1), []),
    set: setChanges,
  };
}

/** "4 files +12 −3", or null when the branch has nothing to show. */
export function changesSummary(c: ThreadChanges | null | undefined): string | null {
  if (!c || (c.files.length === 0 && c.commits.length === 0)) return null;
  const n = c.files.length;
  return `${n} file${n === 1 ? '' : 's'} +${c.additions} −${c.deletions}`;
}

const STATUS_MARK: Record<ChangedFile['status'], string> = { added: 'A', modified: 'M', deleted: 'D' };

function FileRow({
  file,
  active,
  onPick,
}: {
  file: ChangedFile;
  active: boolean;
  onPick: () => void;
}): JSX.Element {
  const slash = file.path.lastIndexOf('/');
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : '';
  const base = file.path.slice(slash + 1);
  return (
    <li>
      <button type="button" className={`chg-file${active ? ' is-active' : ''}`} onClick={onPick} title={file.path}>
        <span className={`chg-file__mark chg-file__mark--${file.status}`} aria-label={file.status}>
          {STATUS_MARK[file.status]}
        </span>
        <span className="chg-file__path">
          <span className="chg-file__dir">{dir}</span>
          <span className="chg-file__base">{base}</span>
        </span>
        <span className="chg-file__nums">
          {file.additions === null ? (
            'binary'
          ) : (
            <>
              <span className="chg-add">+{file.additions}</span>
              <span className="chg-del">{'−'}{file.deletions}</span>
            </>
          )}
        </span>
      </button>
    </li>
  );
}

type Busy = 'commit' | 'push' | 'pr' | null;

export function ChangesPanel({
  threadId,
  threadTitle,
  changes,
  onChanged,
  onClose: closeNow,
}: {
  threadId: Id;
  threadTitle: string;
  changes: ThreadChanges;
  onChanged: (c: ThreadChanges) => void;
  onClose: () => void;
}): JSX.Element {
  // Every way out (Escape, the scrim, the close button) plays the exit first.
  const exit = useExitThen(closeNow);
  const onClose = exit.close;
  const actions = useActions();
  const pieces = useMemo(() => splitDiff(changes.diff), [changes.diff]);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState(threadTitle || 'Changes from Lobstack');
  const [prTitle, setPrTitle] = useState(threadTitle || changes.commits[0]?.subject || 'Changes from Lobstack');
  const [prBody, setPrBody] = useState(
    `Opened from “${threadTitle || 'Untitled'}”, a conversation in the Lobstack app.`,
  );
  const [draft, setDraft] = useState(false);
  const [pr, setPr] = useState<{ url: string; number: number | null; manual: boolean } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const current = picked && changes.files.some((f) => f.path === picked) ? picked : null;
  const shown = current ? (pieces.get(current) ?? '') : changes.diff;
  const repoLabel = changes.remote?.slug ?? changes.repoName;
  const hasCommits = changes.commits.length > 0;

  const commit = async (): Promise<void> => {
    setBusy('commit');
    const next = await actions.repoCommit(threadId, changes.repoId, message);
    setBusy(null);
    if (next) onChanged(next);
  };
  const push = async (): Promise<void> => {
    setBusy('push');
    const next = await actions.repoPush(threadId, changes.repoId);
    setBusy(null);
    if (next) {
      onChanged(next);
      actions.store.toast('info', `Pushed ${changes.branch}.`);
    }
  };
  const openPr = async (): Promise<void> => {
    setBusy('pr');
    const result = await actions.openPullRequest({
      threadId,
      repoId: changes.repoId,
      title: prTitle,
      body: prBody,
      ...(draft ? { draft: true } : {}),
    });
    setBusy(null);
    if (!result) return;
    setPr(result);
    const fresh = await actions.repoChanges(threadId, changes.repoId);
    if (fresh) onChanged(fresh);
    void openUrl(result.url).catch(() => undefined);
  };

  return (
    <div className="chg" data-state={exit.state} role="dialog" aria-modal="true" aria-label={`Changes on ${changes.branch}`}>
      <button type="button" className="chg__scrim" onClick={onClose} aria-label="Close" />
      <div className="chg__panel" onAnimationEnd={exit.onAnimationEnd}>
        <header className="chg__head">
          <div className="chg__id">
            <span className="chg__title">Changes in {changes.repoName}</span>
            <span className="chg__branch">
              <code>{changes.branch}</code> → <code>{changes.baseBranch}</code>
              {' · '}
              {changes.files.length} file{changes.files.length === 1 ? '' : 's'}{' '}
              <span className="chg-add">+{changes.additions}</span>{' '}
              <span className="chg-del">{'−'}{changes.deletions}</span>
            </span>
          </div>
          <button type="button" className="artv__close" onClick={onClose} title="Close">
            <Cross />
          </button>
        </header>

        <div className="chg__body">
          <aside className="chg__side">
            <ul className="chg__files">
              <li>
                <button
                  type="button"
                  className={`chg-file chg-file--all${current === null ? ' is-active' : ''}`}
                  onClick={() => setPicked(null)}
                >
                  <span className="chg-file__path">
                    <span className="chg-file__base">All files</span>
                  </span>
                </button>
              </li>
              {changes.files.map((f) => (
                <FileRow key={f.path} file={f} active={current === f.path} onPick={() => setPicked(f.path)} />
              ))}
            </ul>

            <ol className="chg__steps">
              {/* 1. Commit */}
              <li className={`chg-step${changes.uncommitted ? ' is-now' : ' is-done'}`}>
                <span className="chg-step__mark">{changes.uncommitted ? '1' : <Check size={11} />}</span>
                <div className="chg-step__body">
                  <span className="chg-step__title">
                    {changes.uncommitted ? 'Commit the edits' : `${changes.commits.length} commit${changes.commits.length === 1 ? '' : 's'} on the branch`}
                  </span>
                  {changes.uncommitted ? (
                    <>
                      <input
                        className="field chg-step__input"
                        aria-label="Commit message"
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busy !== null || !message.trim()}
                        onClick={() => void commit()}
                      >
                        {busy === 'commit' ? <Spinner /> : null}
                        Commit all
                      </button>
                    </>
                  ) : (
                    <ul className="chg__commits">
                      {changes.commits.slice(0, 4).map((c) => (
                        <li key={c.sha} title={`${c.author} · ${c.sha.slice(0, 7)}`}>
                          <span className="chg__commit-subject">{c.subject}</span>
                          <span className="chg__commit-when">{formatRelative(c.date)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>

              {/* 2. Push */}
              <li
                className={`chg-step${changes.pushed === 'current' ? ' is-done' : !changes.uncommitted && hasCommits ? ' is-now' : ''}`}
              >
                <span className="chg-step__mark">{changes.pushed === 'current' ? <Check size={11} /> : '2'}</span>
                <div className="chg-step__body">
                  <span className="chg-step__title">
                    {changes.pushed === 'current'
                      ? `Pushed to ${repoLabel}`
                      : changes.pushed === 'stale'
                        ? 'New commits since the last push'
                        : changes.remote
                          ? `Push to ${repoLabel}`
                          : 'Push'}
                  </span>
                  {changes.remote === null ? (
                    <span className="chg-step__note">
                      This folder has no remote called origin, so the branch stays on this machine. Merge{' '}
                      <code>{changes.branch}</code> with git when you are happy with it.
                    </span>
                  ) : changes.pushed !== 'current' ? (
                    <button
                      type="button"
                      className="btn btn--sm"
                      disabled={busy !== null || changes.uncommitted || !hasCommits}
                      onClick={() => void push()}
                    >
                      {busy === 'push' ? <Spinner /> : null}
                      {changes.pushed === 'stale' ? 'Push new commits' : 'Push branch'}
                    </button>
                  ) : null}
                </div>
              </li>

              {/* 3. Pull request */}
              {changes.remote ? (
                <li className={`chg-step${pr ? ' is-done' : !changes.uncommitted && hasCommits ? ' is-now' : ''}`}>
                  <span className="chg-step__mark">{pr ? <Check size={11} /> : '3'}</span>
                  <div className="chg-step__body">
                    <span className="chg-step__title">
                      {pr ? (pr.number ? `Pull request #${pr.number}` : 'Pull request page opened') : 'Open a pull request'}
                    </span>
                    {pr ? (
                      <button type="button" className="chg-link" onClick={() => void openUrl(pr.url)}>
                        {pr.manual ? 'Open the compare page' : 'View on GitHub'}
                        <ArrowOut size={11} />
                      </button>
                    ) : (
                      <>
                        <input
                          className="field chg-step__input"
                          aria-label="Pull request title"
                          value={prTitle}
                          onChange={(e) => setPrTitle(e.target.value)}
                        />
                        <textarea
                          className="field chg-step__input chg-step__textarea"
                          aria-label="Pull request description"
                          rows={3}
                          value={prBody}
                          onChange={(e) => setPrBody(e.target.value)}
                        />
                        <label className="chg-step__check">
                          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
                          <span>Open as a draft</span>
                        </label>
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          disabled={busy !== null || changes.uncommitted || !hasCommits || !prTitle.trim()}
                          onClick={() => void openPr()}
                        >
                          {busy === 'pr' ? <Spinner /> : changes.remote.host === 'github' ? <GitHubMark /> : null}
                          {changes.pushed === 'current' ? 'Open pull request' : 'Push and open pull request'}
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ) : null}
            </ol>
          </aside>

          <section className="chg__diff" aria-label="Diff">
            {changes.files.length === 0 ? (
              <p className="chg__empty">
                No file differs from {changes.baseBranch}. The commits on this branch cancel out, or were already
                merged.
              </p>
            ) : (
              <>
                {shown ? (
                  <DiffView detail={shown} full label={current ?? 'All changes'} />
                ) : (
                  <p className="chg__empty">
                    {current && changes.files.find((f) => f.path === current)?.additions === null
                      ? 'A binary file: there are no lines to compare.'
                      : 'This file’s diff is past the size the app shows at once.'}
                  </p>
                )}
                {changes.truncated && current === null ? (
                  <p className="chg__empty">
                    The diff is longer than the app shows at once. Pick a file on the left to see it on its own.
                  </p>
                ) : null}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
