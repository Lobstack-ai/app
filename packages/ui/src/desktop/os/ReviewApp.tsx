import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ThreadChanges } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { useThreadChanges } from '../../components/ChangesPanel.js';
import { splitDiff } from '../../components/DiffView.js';
import { canvasState } from '../../lib/canvasState.js';
import { openUrl } from '../../lib/openUrl.js';
import { formatRelative } from '../../lib/format.js';
import { Diff, ApprovalCard } from '../lob/Approval.js';
import { FormSheet } from '../lob/Over.js';
import { review } from '../lob/review.js';
import { G, p } from '../p.js';
import { Body, Btn, Grow, WindowKeys } from '../parts.js';

/** Review: what an agent changed in a project, file by file, and what happens to it next. */
export function ReviewApp({ front }: { front: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const threadId = useSyncExternalStore(review.hear, review.now);
  const { changes, set } = useThreadChanges(threadId, threadId !== null);
  const [botId, setBotId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  useEffect(() => {
    if (!threadId) return;
    void actions.ask('thread.get', { threadId }).then((v) => {
      setBotId(v?.thread.botId ?? null);
      setTitle(v?.thread.title.trim() ?? '');
    });
  }, [actions, threadId]);
  const name = botById(state, botId)?.name ?? 'Agent';
  const ask = state.pendingApprovals.find((a) => a.threadId === threadId && /git|push|pull|merge|deploy/i.test(`${a.target} ${a.intention}`));
  const pieces = useMemo(() => (changes ? [...splitDiff(changes.diff)] : []), [changes]);
  return (
    <div className={p('wfull')}>
      <header className={p('mh')}>
        <WindowKeys />
        <b style={{ marginLeft: 8 }}>Review · {name}</b>
        <span className={p('muted clip')}>{changes ? `${changes.remote?.slug ?? changes.repoName} · ${changes.branch}` : ''}</span>
        <Grow />
        {changes && threadId ? (
          <Btn kind="ghost sm" onClick={() => canvasState.openCode(changes.repoId, { threadId, ref: null, reveal: null })}>
            <G i="code" s={14} />
            <span>Open in Lobstack Code</span>
          </Btn>
        ) : null}
      </header>
      <Body front={front} className="scroll pad20">
        {changes === undefined ? <p className={p('muted')}>Reading the changes…</p> : null}
        {changes === null || changes?.files.length === 0 ? <p className={p('muted')}>Nothing is changed here. When {name} edits a project, each file shows up here first</p> : null}
        {pieces.map(([path, text]) => (
          <Diff key={path} text={text} />
        ))}
        {changes?.truncated ? <p className={p('muted')}>There’s more than fits here. Open it in Lobstack Code to see all of it</p> : null}
        {changes?.commits.slice(0, 4).map((c) => (
          <div key={c.sha} className={p('crow')}>
            <G i="check" s={16} c="var(--dot-working)" />
            <span className={p('grow')}>{c.subject}</span>
            <span className={p('muted sm')}>{formatRelative(c.date)}</span>
          </div>
        ))}
        <div style={{ height: 16 }} />
        <div id="review-card">{ask ? <ApprovalCard approval={ask} away /> : changes && threadId && changes.files.length > 0 ? <Next threadId={threadId} title={title} changes={changes} name={name} onChanged={set} /> : null}</div>
      </Body>
    </div>
  );
}

/** Keep the edits, bring them into your folder, or send them on. One step at a time, each its own yes. */
function Next({ threadId, title, changes: c, name, onChanged }: { threadId: string; title: string; changes: ThreadChanges; name: string; onChanged: (c: ThreadChanges) => void }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<'commit' | 'pr' | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const words = title || 'Changes from Lobstack';
  const local = c.kind === 'local';
  const files = `${c.files.length} ${c.files.length === 1 ? 'file' : 'files'} changed · ${c.additions} added, ${c.deletions} taken out`;
  const run = async (fn: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    await fn();
    setBusy(false);
  };
  const merge = (): void =>
    void run(async () => {
      const got = await actions.repoMerge(threadId, c.repoId);
      if (!got) return;
      if (got.changes) onChanged(got.changes);
      actions.store.toast('info', `${got.files === 1 ? 'The file is' : `${got.files} files are`} in your folder now`);
    });
  const push = (): void =>
    void run(async () => {
      const got = await actions.repoPush(threadId, c.repoId);
      if (!got) return;
      onChanged(got);
      actions.store.toast('info', `Pushed ${c.branch}`);
    });
  const canMerge = local && !c.uncommitted && c.commits.length > 0;
  const canPush = c.remote !== null && !c.uncommitted && c.commits.length > 0 && c.pushed !== 'current';
  const canAsk = c.remote !== null && c.pushed === 'current';
  const head = c.uncommitted ? 'Keep these edits' : canPush ? `Push to ${c.remote?.host === 'github' ? 'GitHub' : 'the project'} · ${c.remote?.slug ?? c.repoName}` : canAsk ? 'Pushed. Ask for it to go in' : canMerge ? 'Bring them into your folder' : 'All done here';
  return (
    <div className={p('card apr')} role="group" aria-label={head}>
      <div className={p('apr-h')}>
        <G i={canPush || canAsk ? 'share' : 'check'} s={14} />
        <span>{head}</span>
      </div>
      <div className={p('apr-b')}>
        <div className={p('apr-t')}>{words}</div>
        <div className={p('apr-x')}>
          {files} · branch {c.branch}
        </div>
      </div>
      <div className={p('row g8 apr-f')}>
        {c.uncommitted ? (
          <Btn kind="white" disabled={busy} onClick={() => setAsking('commit')}>
            Keep Them…
          </Btn>
        ) : null}
        {canMerge ? (
          <Btn kind={canPush || canAsk ? '' : 'white'} disabled={busy} onClick={merge}>
            Put Them in My Folder
          </Btn>
        ) : null}
        {canPush ? (
          <button type="button" className={p('btn gold')} disabled={busy} onClick={push}>
            Push
          </button>
        ) : null}
        {link ? (
          <Btn kind="white" onClick={() => void openUrl(link).catch(() => undefined)}>
            See the Pull Request
          </Btn>
        ) : canAsk ? (
          <Btn kind="white" disabled={busy} onClick={() => setAsking('pr')}>
            Open a Pull Request…
          </Btn>
        ) : null}
        <Btn kind="ghost" onClick={() => void actions.openThread(threadId)}>
          Tell {name}
        </Btn>
        {canPush ? (
          <span className={p('warn')}>
            <G i="warn" s={14} />
            Can’t be undone
          </span>
        ) : null}
      </div>
      {asking === 'commit' ? (
        <FormSheet
          title="Keep These Edits"
          fields={[{ key: 'm', label: 'What changed', value: words }]}
          save="Keep"
          onSave={async (v) => {
            const got = await actions.repoCommit(threadId, c.repoId, v['m']!.trim());
            if (!got) return { ok: false, message: 'That didn’t work. Try again' };
            onChanged(got);
            setAsking(null);
            return { ok: true };
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {asking === 'pr' ? (
        <FormSheet
          title="Open a Pull Request"
          lede={`Asks for ${c.branch} to go into ${c.baseBranch}. Everyone on the project can see it`}
          fields={[
            { key: 't', label: 'Title', value: words },
            { key: 'b', label: 'What it’s for', value: `From “${words}”, a conversation in Lobstack.`, optional: true },
          ]}
          save="Open It"
          onSave={async (v) => {
            const got = await actions.openPullRequest({ threadId, repoId: c.repoId, title: v['t']!.trim(), body: v['b'] ?? '' });
            if (!got) return { ok: false, message: 'That didn’t open. Try again' };
            setLink(got.url);
            setAsking(null);
            return { ok: true };
          }}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </div>
  );
}
