import { useEffect, useState } from 'react';
import type { Run, RunUndoPlan, ToolCall } from '@harness/core';
import { useActions } from '../state/app.js';

/**
 * "Undo changes" under a finished run that changed files in its working copy
 * (server checkpoints.ts). The person sees which files go back before anything
 * happens, and what stays: a file changed again since, and any commit.
 *
 * Asked for only when the run could have changed a file -- a `shell`,
 * `edit_file` or `write_file` call, or an outside agent's own change, that
 * went through -- so a conversation
 * full of replies does not ask the daemon about each one.
 */

const CHANGERS = new Set(['shell', 'edit_file', 'write_file']);
const SHOWN = 6;

export function couldHaveChangedFiles(run: Pick<Run, 'status'>, toolCalls: readonly ToolCall[] | undefined): boolean {
  if (run.status !== 'done' && run.status !== 'failed' && run.status !== 'cancelled') return false;
  // An outside agent's own call that changed something (its edit or command, `acp:<agent>`) is covered by Undo too.
  return (toolCalls ?? []).some((t) => t.ok === true && !t.isReadOnly && !t.simulated && (CHANGERS.has(t.tool) || t.server.startsWith('acp:')));
}

const files = (n: number): string => `${n} file${n === 1 ? '' : 's'}`;

export function UndoChanges({
  run,
  toolCalls,
  label,
}: {
  run: Run;
  toolCalls: readonly ToolCall[] | undefined;
  /** The button's words where it is not under a reply: the receipt's "Undo this run". */
  label?: string;
}): JSX.Element | null {
  const actions = useActions();
  const eligible = couldHaveChangedFiles(run, toolCalls);
  const [plan, setPlan] = useState<RunUndoPlan | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!eligible) return;
    let live = true;
    void actions.undoPlan(run.id).then((p) => {
      if (live) setPlan(p);
    });
    return () => {
      live = false;
    };
  }, [eligible, run.id, run.status, actions]);

  if (!eligible || !plan || plan.state === 'none') return null;

  if (plan.state === 'undone') {
    return <p className="run__undo run__undo--done">Changes undone.</p>;
  }

  const back = plan.files.filter((f) => !plan.changedSince.includes(f.path));
  if (!asking) {
    return (
      <div className="run__undo">
        <button
          type="button"
          className={label ? 'btn btn--quiet' : 'run__stop'}
          onClick={() => setAsking(true)}
          title="Put back the files this reply changed"
        >
          {label ?? 'Undo changes'}
        </button>
      </div>
    );
  }

  const confirm = async (): Promise<void> => {
    setBusy(true);
    const done = await actions.undoRun(run.id);
    setBusy(false);
    setAsking(false);
    if (done) setPlan({ ...plan, state: 'undone' });
  };

  return (
    <div className="run__undo run__undo--asking" role="group" aria-label="Undo this reply's changes">
      <p className="run__undo-line">
        {back.length > 0
          ? `Put back ${files(back.length)} as they were before this reply?`
          : 'Every file this reply changed has changed again since, so there is nothing to put back.'}
      </p>
      {back.length > 0 ? (
        <ul className="run__undo-files">
          {back.slice(0, SHOWN).map((f) => (
            <li key={f.path}>
              <code>{f.path}</code>{' '}
              <span className="run__undo-kind">
                {f.change === 'added' ? 'new in this reply, removed' : f.change === 'deleted' ? 'brought back' : 'put back'}
              </span>
            </li>
          ))}
          {back.length > SHOWN ? <li className="run__undo-kind">and {files(back.length - SHOWN)} more</li> : null}
        </ul>
      ) : null}
      {plan.changedSince.length > 0 ? (
        <p className="run__undo-note">
          {files(plan.changedSince.length)} changed again since, so {plan.changedSince.length === 1 ? 'it stays' : 'they stay'} as{' '}
          {plan.changedSince.length === 1 ? 'it is' : 'they are'}: {plan.changedSince.slice(0, 3).join(', ')}
          {plan.changedSince.length > 3 ? '…' : ''}
        </p>
      ) : null}
      {plan.committed ? <p className="run__undo-note">Commits it made stay; only the files go back.</p> : null}
      <div className="run__undo-actions">
        {back.length > 0 ? (
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void confirm()}>
            {busy ? 'Undoing…' : 'Undo changes'}
          </button>
        ) : null}
        <button type="button" className="btn btn--sm btn--quiet" disabled={busy} onClick={() => setAsking(false)}>
          {back.length > 0 ? 'Cancel' : 'Close'}
        </button>
      </div>
    </div>
  );
}
