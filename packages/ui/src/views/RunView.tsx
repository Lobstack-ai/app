import { useCallback, useEffect, useState } from 'react';
import { formatUsd, isOutsideAgentModel, LOCAL_COST_LABEL, OWN_ACCOUNT_COST } from '@harness/core';
import type { Id, RunTimeline, TimelineEntry } from '@harness/core';
import { useActions, useSimple } from '../state/app.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatDuration, formatTokens } from '../lib/format.js';
import { STATUS, chipClass } from '../components/StatusChip.js';
import { EmptyState } from '../components/EmptyState.js';
import './views.css';
import './runs.css';

/**
 * One run, as a timeline.
 *
 * Every step in the order it happened -- model calls with their tokens and
 * price, tool calls with how long they took and whether they worked,
 * approvals with who answered and how long the run waited, handoffs -- each
 * drawn on the run's own clock, with the cost adding up down the right-hand
 * side to the figure Spend counts. For somebody who bills clients for this
 * work, this page is the receipt.
 *
 * A price is called "metered" only when it is the Lobstack Gateway's own
 * figure; everything else says "estimated", on the step and on the total.
 */

const KIND_LABEL: Record<TimelineEntry['kind'], string> = {
  model: 'Model call',
  tool: 'Tool',
  approval: 'Approval',
  handoff: 'Handoff',
  thought: 'Note',
  error: 'Error',
  reply: 'Reply',
};

/**
 * An outside agent's turn with no figure of its own (Claude Code, Codex, ...):
 * it ran on the person's own account, so "$0.00 price unknown" would read as
 * free. Its own estimate, when it gives one, is shown like any other.
 */
function ownAccount(e: Pick<TimelineEntry, 'model' | 'costUsd'>): boolean {
  return isOutsideAgentModel(e.model) && e.costUsd === 0;
}

function costWord(label: RunTimeline['costLabel'] | TimelineEntry['costLabel']): string {
  if (label === 'metered') return 'metered';
  if (label === 'unpriced') return 'price unknown';
  if (label === 'local') return LOCAL_COST_LABEL;
  if (label === 'none' || label === null) return '';
  return 'estimated';
}

/** The second line of a step: the facts that matter for its kind. */
function detailOf(e: TimelineEntry): string {
  switch (e.kind) {
    case 'model': {
      const parts = [
        `${formatTokens(e.tokensIn)} in`,
        `${formatTokens(e.tokensOut)} out`,
      ];
      if (e.tokensCached > 0) parts.push(`${formatTokens(e.tokensCached)} cached`);
      parts.push(formatDuration(e.durationMs));
      return parts.filter(Boolean).join(' · ');
    }
    case 'tool':
    case 'handoff':
      if (e.ok === null) return 'Still running';
      return `${e.ok ? 'Worked' : 'Failed'} · ${formatDuration(e.durationMs)}`;
    case 'approval':
      if (e.decision === 'pending') return `Waiting ${formatDuration(e.durationMs)} so far`;
      return `${e.decision === 'granted' ? 'Approved' : e.decision === 'denied' ? 'Denied' : 'Expired'} by ${
        e.decidedBy ?? 'someone'
      } · waited ${formatDuration(e.durationMs)}`;
    default:
      return '';
  }
}

function Step({
  entry,
  index,
  wallMs,
  stoppedHere,
}: {
  entry: TimelineEntry;
  index: number;
  wallMs: number;
  stoppedHere: boolean;
}): JSX.Element {
  const span = Math.max(wallMs, 1);
  const left = Math.min(100, Math.max(0, (entry.startMs / span) * 100));
  const width = Math.max(0.6, Math.min(100 - left, (entry.durationMs / span) * 100));
  const detail = detailOf(entry);
  const word = costWord(entry.costLabel);

  return (
    <li
      className={`tl__step tl__step--${entry.kind}${entry.failed ? ' is-failed' : ''}${
        entry.decision === 'denied' || entry.decision === 'expired' ? ' is-denied' : ''
      }`}
    >
      <span className="tl__n">{index}</span>
      <div className="tl__what">
        <span className="tl__title">
          <span className={`tl__dot tl__dot--${entry.kind}`} aria-hidden="true" />
          <span className="tl__kind">{KIND_LABEL[entry.kind]}</span>
          <span className="tl__name">{entry.title}</span>
        </span>
        {detail ? <span className="tl__detail">{detail}</span> : null}
        {entry.failed && entry.error && entry.kind !== 'error' ? <span className="tl__error">{entry.error}</span> : null}
        {stoppedHere ? <span className="tl__stopped">The run stopped here.</span> : null}
      </div>
      <span className="tl__track" aria-label={`Started at ${formatDuration(entry.startMs)}, took ${formatDuration(entry.durationMs)}`}>
        <span className="tl__bar" style={{ left: `${left}%`, width: `${width}%` }} />
      </span>
      <span className="tl__cost">
        {entry.kind === 'model' && ownAccount(entry) ? (
          <span className="tl__basis">{OWN_ACCOUNT_COST}</span>
        ) : entry.kind === 'model' && entry.costLabel === 'local' ? (
          // A true $0: the words, not "$0.00", which reads as a missing figure.
          <span className="tl__basis tl__basis--local">{LOCAL_COST_LABEL}</span>
        ) : entry.kind === 'model' ? (
          <>
            {formatUsd(entry.costUsd)}
            {word ? <span className={`tl__basis tl__basis--${entry.costLabel}`}>{word}</span> : null}
          </>
        ) : null}
      </span>
      <span className="tl__running">{formatUsd(entry.runningUsd)}</span>
    </li>
  );
}

export function RunView({ runId }: { runId: Id }): JSX.Element {
  const actions = useActions();
  const simple = useSimple();
  const [timeline, setTimeline] = useState<RunTimeline | null>(null);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const t = await actions.ask('run.timeline', { runId });
    if (t) setTimeline(t);
    else setMissing(true);
  }, [actions, runId]);

  useEffect(() => {
    setTimeline(null);
    setMissing(false);
    void load();
  }, [load]);

  // A live run keeps drawing itself as its steps land.
  useEffect(() => {
    const again = (): void => void load();
    const offs = [
      actions.listen('step.created', (d) => d.step.runId === runId && again()),
      actions.listen('step.updated', (d) => d.step.runId === runId && again()),
      actions.listen('run.updated', (d) => d.run.id === runId && again()),
      actions.listen('approval.resolved', (d) => d.approval.runId === runId && again()),
      actions.listen('approval.requested', (d) => d.approval.runId === runId && again()),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, runId, load]);

  if (missing) {
    return (
      <div className="page">
        <div className="page__body">
          <EmptyState lob="stuck" title="That run is not here." note="It may have been in another workspace." />
        </div>
      </div>
    );
  }
  if (!timeline) {
    return (
      <div className="page">
        <header className="page__head">
          <h1 className="page__title">Run</h1>
        </header>
        <div className="page__body">
          <p className="empty__note">Reading the run…</p>
        </div>
      </div>
    );
  }

  const t = timeline;
  const status = STATUS[t.status];
  const started = new Date(t.startedAt);
  const when = started.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const word = costWord(t.costLabel);
  const models = t.entries.filter((e) => e.kind === 'model');
  // Every model call was an outside agent's, on the person's own account: no "$0.00" for the run.
  const allOwnAccount = t.totalUsd === 0 && models.length > 0 && models.every(ownAccount);
  const thread = t.threadId;

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title" style={botHueStyle(t.botId)}>
          <span className="tl__bot">{t.botName}</span>
          <span className={`${chipClass(status.tone)} tl__status`}>
            {status.label}
          </span>
        </h1>
        <p className="page__sub">
          {when} · {formatDuration(t.wallMs)} · {t.entries.length} step{t.entries.length === 1 ? '' : 's'}
          {t.client ? (
            <>
              {' '}
              · billed to <strong className="tl__client">{t.client}</strong>
            </>
          ) : (
            ' · no client'
          )}
        </p>
      </header>

      <div className="page__body">
        <section className="tl__sum">
          <div className="tl__sum-total">
            {allOwnAccount ? (
              <span className="tl__basis">{OWN_ACCOUNT_COST}</span>
            ) : t.costLabel === 'local' ? (
              <span className="total__usd">{LOCAL_COST_LABEL}</span>
            ) : (
              <>
                <span className="total__usd">{formatUsd(t.totalUsd)}</span>
                {word ? <span className={`tl__basis tl__basis--${t.costLabel}`}>{word}</span> : null}
              </>
            )}
          </div>
          <dl className="tl__facts">
            {/* Token counts are for Advanced; simple keeps the cost and the time. */}
            {simple ? null : (
              <>
                <div>
                  <dt>Tokens in</dt>
                  <dd>{formatTokens(t.tokensIn)}</dd>
                </div>
                <div>
                  <dt>Tokens out</dt>
                  <dd>{formatTokens(t.tokensOut)}</dd>
                </div>
                <div>
                  <dt>Cached</dt>
                  <dd>{formatTokens(t.tokensCached)}</dd>
                </div>
              </>
            )}
            <div>
              <dt>Took</dt>
              <dd>{formatDuration(t.wallMs)}</dd>
            </div>
          </dl>
          <div className="tl__sum-actions">
            {thread ? (
              <button type="button" className="btn btn--sm" onClick={() => void actions.openThread(thread)}>
                Open the conversation
              </button>
            ) : null}
            <button type="button" className="btn btn--sm btn--quiet" onClick={() => actions.setView({ kind: 'runs' })}>
              All runs
            </button>
          </div>
        </section>

        {t.error ? <p className="tl__run-error">{t.error}</p> : null}

        {t.entries.length === 0 ? (
          <p className="empty__note">Nothing was recorded for this one.</p>
        ) : (
          <>
            <div className="tl__head" aria-hidden="true">
              <span />
              <span>Step</span>
              <span>When, on the run&rsquo;s clock</span>
              <span>This step</span>
              <span>So far</span>
            </div>
            <ol className="tl">
              {t.entries.map((e, i) => (
                <Step
                  key={e.id}
                  entry={e}
                  index={i + 1}
                  wallMs={t.wallMs}
                  stoppedHere={t.status === 'failed' && t.failedAt === i}
                />
              ))}
            </ol>
          </>
        )}

        <p className="hint hint--strong">
          {t.costLabel === 'metered'
            ? 'Every price here is your Lobstack account’s own metered figure, the same one on lobstack.ai. '
            : t.costLabel === 'local'
              ? 'Every model call here ran on this computer, so nothing was billed. '
              : 'A price marked estimated is worked out from published per-token rates. Only your Lobstack account’s own figures are marked metered. '}
          The total is the same figure Spend adds up.
        </p>
      </div>
    </div>
  );
}
