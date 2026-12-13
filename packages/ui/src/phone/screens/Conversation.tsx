import { useEffect, useMemo, useState } from 'react';
import type { Approval, Id, Run } from '@harness/core';
import { useActions, useAppState, useArtifacts, useMessage } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { ArrowUp } from '../../components/Icon.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { formatCents } from '../../lib/format.js';
import { replyReceipt } from '../../lib/receipt.js';
import { leashWords } from '../../lib/policy.js';
import { fileKind, KindGlyph, kindWord } from '../../views/libraryKinds.js';
import { Decide } from '../Decide.js';
import { BarHeader } from '../parts.js';
import { asksTo, shortAgo } from '../words.js';

/** How many lines of a change the card shows before "and N more lines". */
export const DIFF_LINES = 10;

/**
 * An agent conversation: the messages, what each run did, the files it made,
 * the card it is waiting on, and a box to write in.
 *
 * Opening it asks for the thread through the same action the desktop uses
 * (`thread.get`), so the store holds the same messages, runs and approvals.
 */
export function ConversationScreen({ threadId }: { threadId: Id }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  useEffect(() => {
    if (state.ready && state.thread?.id !== threadId) void actions.openThread(threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, state.ready, threadId]);
  /* A conversation opens at its newest message, where the card waiting on you is. */
  const loaded = state.thread?.id === threadId ? state.messageIds.length : 0;
  useEffect(() => {
    if (loaded > 0) globalThis.scrollTo?.(0, document.documentElement.scrollHeight);
  }, [loaded]);
  return <ConversationView threadId={threadId} />;
}

export function ConversationView({ threadId }: { threadId: Id }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const thread = state.thread?.id === threadId ? state.thread : null;
  const botId = thread ? (state.channels.find((c) => c.id === thread.channelId)?.memberBotIds[0] ?? null) : null;
  const bot = botById(state, botId);
  const waiting = thread ? state.threadApprovals.filter((a) => a.state === 'pending') : [];
  const [draft, setDraft] = useState('');

  const send = (): void => {
    const body = draft.trim();
    if (!body) return;
    setDraft('');
    void actions.send(body);
  };

  return (
    <div className="ph-convo">
      <BarHeader from={{ name: 'home' }}>
        {bot ? <BotSigil id={bot.id} name={bot.name} size={36} /> : null}
        <span className="ph-bar__names">
          <span className="ph-bar__name">{bot?.name ?? 'Conversation'}</span>
          {thread ? <span className="ph-bar__sub">{thread.title}</span> : null}
        </span>
      </BarHeader>

      <main className="ph-convo__body" aria-busy={!thread}>
        {!thread ? <p className="ph-empty">{state.threadLoading ? 'Opening…' : 'Loading…'}</p> : null}
        {thread ? state.messageIds.map((id) => <Bubble key={id} id={id} runs={state.runs} />) : null}
        {waiting.map((a) => (
          <InlineApproval key={a.id} approval={a} />
        ))}
      </main>

      <form
        className="ph-composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label className="ph-composer__box">
          <span className="ph-sr">Message {bot?.name ?? 'the agent'}</span>
          <input
            className="ph-composer__input"
            type="text"
            enterKeyHint="send"
            placeholder={`Message ${bot?.name ?? 'the agent'}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="ph-composer__send" aria-label="Send" disabled={!draft.trim() || !thread}>
            <ArrowUp size={18} />
          </button>
        </label>
        <p className="ph-composer__note">
          {bot ? `${leashWords(bot.approvalPolicy)} · ` : ''}Agents run on your computer. This phone shows them and answers for them.
        </p>
      </form>
    </div>
  );
}

function Bubble({ id, runs }: { id: Id; runs: readonly Run[] }): JSX.Element | null {
  const message = useMessage(id);
  const files = useArtifacts(id);
  const html = useMemo(() => (message && message.authorKind !== 'human' ? renderMarkdown(message.bodyMd) : ''), [message]);
  if (!message) return null;
  if (message.authorKind === 'human') {
    return <p className="ph-msg ph-msg--me">{message.bodyMd}</p>;
  }
  const run = runs.find((r) => r.messageId === id) ?? null;
  return (
    <div className="ph-msg ph-msg--agent">
      {message.bodyMd.trim() ? <div className="ph-prose" dangerouslySetInnerHTML={{ __html: html }} /> : null}
      {files.map((f) => {
        const kind = fileKind(f);
        return (
          <span key={f.id} className="ph-file">
            <span className="ph-file__glyph">
              <KindGlyph kind={kind} size={18} />
            </span>
            <span className="ph-file__text">
              <span className="ph-file__name">{f.title || f.name}</span>
              <span className="ph-file__sub">{kindWord(kind)} · in Library</span>
            </span>
          </span>
        );
      })}
      {run ? <RunLine run={run} /> : null}
    </div>
  );
}

/** "Done · 6 steps · $0.13", "Working…", "Waiting on you", "Failed". */
export function runLine(run: Pick<Run, 'status' | 'costUsd'>, steps: number | null): { text: string; tone: 'quiet' | 'error' } {
  const parts: string[] = [];
  switch (run.status) {
    case 'done':
      parts.push('Done');
      break;
    case 'failed':
      return { text: 'Failed', tone: 'error' };
    case 'cancelled':
      parts.push('Stopped');
      break;
    case 'awaiting_approval':
      parts.push('Waiting on you');
      break;
    default:
      parts.push('Working…');
  }
  if (steps) parts.push(`${steps} ${steps === 1 ? 'step' : 'steps'}`);
  if (run.costUsd > 0) parts.push(formatCents(run.costUsd));
  return { text: parts.join(' · '), tone: 'quiet' };
}

function RunLine({ run }: { run: Run }): JSX.Element {
  const state = useAppState();
  const detail = state.runDetails[run.id];
  const steps = detail?.steps.length ?? null;
  /* A finished reply shows its receipt, as on the computer: steps · approvals · cost · time. */
  if (run.status === 'done' && detail) {
    const approvals = state.threadApprovals.filter((a) => a.runId === run.id).length;
    return <span className="ph-runline receipt">{replyReceipt(run, detail.steps, approvals)}</span>;
  }
  const line = runLine(run, steps);
  return <span className={`ph-runline${line.tone === 'error' ? ' is-error' : ''}`}>{line.text}</span>;
}

/** The card the run is stopped on, in the conversation, with its two answers. */
function InlineApproval({ approval }: { approval: Approval }): JSX.Element {
  return (
    <section className="ph-card ph-ask" aria-label="Waiting on you">
      <span className="ph-ask__head">
        <span className="ph-dot ph-dot--wait" aria-hidden="true" />
        {capitalise(asksTo(approval))} · {shortAgo(approval.createdAt)} ago
      </span>
      <p className="ph-ask__what">{approval.intention}</p>
      <Detail approval={approval} />
      <Decide approval={approval} />
    </section>
  );
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A change as lines, a command as itself, anything else as its target. */
export function Detail({ approval }: { approval: Pick<Approval, 'kind' | 'detail' | 'target'> }): JSX.Element | null {
  if (approval.kind === 'write' && /^(---|\+\+\+|@@)/m.test(approval.detail)) {
    const lines = approval.detail.split('\n').filter((l) => !/^(diff --git|index |--- )/.test(l) && l !== '');
    const shown = lines.slice(0, DIFF_LINES);
    return (
      <div className="ph-code" role="group" aria-label="The change">
        {shown.map((l, i) => {
          const cls = l.startsWith('+++') ? 'file' : l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'ctx';
          return (
            <code key={i} className={`ph-code__line is-${cls}`}>
              {cls === 'file' ? l.replace(/^\+\+\+ (b\/)?/, '') : l}
            </code>
          );
        })}
        {lines.length > shown.length ? <span className="ph-code__more">and {lines.length - shown.length} more lines</span> : null}
      </div>
    );
  }
  if (approval.kind === 'shell') {
    return (
      <div className="ph-code">
        <code className="ph-code__line">{approval.detail || approval.target}</code>
      </div>
    );
  }
  return approval.target ? <p className="ph-ask__target">{approval.target}</p> : null;
}
