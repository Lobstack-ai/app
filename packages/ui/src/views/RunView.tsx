import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { botRuntime, formatUsd, isOutsideAgentModel, LOCAL_COST_LABEL, monthAgainstLimit, OWN_ACCOUNT_COST, paidLine } from '@harness/core';
import type { Id, RunDetail, RunTimeline, TimelineEntry } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { botById, teamChannelOf } from '../state/store.js';
import { formatCents, formatDuration, formatTokens } from '../lib/format.js';
import { displayChannelName } from '../lib/channel.js';
import { escapeHtml } from '../lib/markdown.js';
import { printDocument } from '../lib/attachmentUrl.js';
import { runRuntime, workMark, workName, workPlan, workspaceRuntime } from '../lib/runtimes.js';
import { approvalsLine, changedLine, decisionLine, longDuration, receiptPageSteps, teamReceiptSteps, whenOf, type ReceiptWho } from '../lib/receiptPage.js';
import { STATUS, chipClass } from '../components/StatusChip.js';
import { EmptyState } from '../components/EmptyState.js';
import { RuntimeMark } from '../components/RuntimeList.js';
import { UndoChanges } from '../components/UndoChanges.js';
import { ShareReceipt } from '../components/ShareReceipt.js';
import { receiptSnapshot } from '../lib/receiptShare.js';
import { Check, Cross } from '../components/Icon.js';
import { monthSoFar } from '../components/SpendLimit.js';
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
  if (label === 'local') return LOCAL_COST_LABEL;
  if (label === 'metered') return 'metered';
  if (label === 'unpriced') return 'price unknown';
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

/** One row of the summary card: a muted label on the left, the fact on the right. */
function Fact({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className="rcpt__fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The receipt as a printable page, for "Download PDF": the same words, escaped. */
function receiptHtml(r: {
  title: string;
  intro: string;
  steps: ReturnType<typeof receiptPageSteps>;
  facts: Array<[string, string]>;
  you: string | null;
}): string {
  const steps = r.steps
    .map((s, i) => {
      const said = s.approval ? decisionLine(s.approval, r.you).text : null;
      return `<li><strong>${i + 1}. ${s.who ? `${escapeHtml(s.who.name)}: ` : ''}${escapeHtml(s.title)}</strong>${s.detail ? `<br>${escapeHtml(s.detail)}` : ''}${said ? `<br><em>${escapeHtml(said)}</em>` : ''}</li>`;
    })
    .join('');
  const facts = r.facts.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('');
  return `<p>Receipt</p><h1>${escapeHtml(r.title)}</h1><p>${escapeHtml(r.intro)}</p><ol>${steps}</ol><table><tbody>${facts}</tbody></table>`;
}

/**
 * One run's receipt (approved design, 2026-12-15): what the agent did, in
 * numbered plain steps with who said yes under the ones that asked, and a
 * summary card -- the agent, what it ran on, what it changed, the approvals,
 * the cost and the time. Opened from the line under a reply, from Approvals
 * and from Spend. Advanced keeps the full timeline under it, with each
 * model call and what it cost.
 *
 * Its buttons are only what the app can do: Download PDF prints the receipt
 * alone (the same print path documents use), Undo this run is the run's own
 * Undo changes, there only when it changed files it can put back, and Copy
 * link is there only in a workspace shared with a team: the link opens a
 * read-only copy on lobstack.ai for people in it, sealed with a key that
 * stays in the link (components/ShareReceipt.tsx).
 */
export function RunView({ runId }: { runId: Id }): JSX.Element {
  const actions = useActions();
  const [timeline, setTimeline] = useState<RunTimeline | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [parts, setParts] = useState<TeamPart[]>([]);
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const [t, d] = await Promise.all([actions.ask('run.timeline', { runId }), actions.ask('run.get', { runId })]);
    if (t) setTimeline(t);
    else setMissing(true);
    if (d) setDetail(d);
    // A team's answer: each teammate's part, read the same way, so every step can say who did it.
    const asked = t?.parts ?? [];
    const read = await Promise.all(
      asked.map(async (p) => {
        const [pt, pd] = await Promise.all([actions.ask('run.timeline', { runId: p.runId }), actions.ask('run.get', { runId: p.runId })]);
        return pt && pd ? { ...p, timeline: pt, detail: pd } : null;
      }),
    );
    setParts(read.filter((x): x is TeamPart => x !== null));
  }, [actions, runId]);

  useEffect(() => {
    setTimeline(null);
    setDetail(null);
    setParts([]);
    setMissing(false);
    void load();
  }, [load]);

  // A live run keeps drawing itself as its steps land -- and a team's, as its parts' do.
  const watched = new Set([runId, ...(timeline?.parts ?? []).map((p) => p.runId)]);
  const watchKey = [...watched].join(',');
  useEffect(() => {
    const ids = new Set(watchKey.split(','));
    const again = (): void => void load();
    const offs = [
      actions.listen('step.created', (d) => ids.has(d.step.runId) && again()),
      actions.listen('step.updated', (d) => ids.has(d.step.runId) && again()),
      actions.listen('run.updated', (d) => ids.has(d.run.id) && again()),
      actions.listen('approval.resolved', (d) => ids.has(d.approval.runId) && again()),
      actions.listen('approval.requested', (d) => ids.has(d.approval.runId) && again()),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, watchKey, load]);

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
      <div className="page page--reading">
        <header className="page__head">
          <p className="rcpt__label">Receipt</p>
          <h1 className="page__title">Reading the receipt…</h1>
        </header>
      </div>
    );
  }

  return <Receipt t={timeline} detail={detail} parts={parts} />;
}

/** One teammate's part of a team's answer, read whole. */
export interface TeamPart {
  runId: Id;
  botId: Id;
  botName: string;
  timeline: RunTimeline;
  detail: RunDetail;
}

/** The receipt itself, from a run's timeline and its steps (`run.get`, null while it loads). */
export function Receipt({ t, detail, parts = [] }: { t: RunTimeline; detail: RunDetail | null; parts?: readonly TeamPart[] }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const own = workspaceRuntime(state.engine, state.provider);
  const steps = detail?.steps ?? [];
  const toolCalls = detail?.toolCalls ?? [];
  const you = state.access?.shared ? (state.access.you?.name ?? null) : null;
  const bot = botById(state, t.botId);
  const runtimeOf = (botId: Id, s: RunDetail['steps'], route: RunDetail['run']['route'] | undefined): string | null => {
    const b = botById(state, botId);
    return runRuntime(s, b ? botRuntime(b) : null, route);
  };
  const runtime = runtimeOf(t.botId, steps, detail?.run.route);
  const plan = workPlan(runtime, own);
  const ranOn = workName(runtime, state.models, own);
  const team = teamOf(state, t.botId, t.threadId);
  const title = t.threadTitle?.trim() || (detail?.run.prompt.split('\n')[0] ?? '').trim() || `${t.botName}’s run`;
  /*
   * A team's answer: the lead and each teammate, every one on its own
   * runtime (its `runtime` setting), each step saying who did it.
   */
  const lead: ReceiptWho = { botId: t.botId, name: t.botName, runtime };
  const crew = parts.map((p) => ({
    who: { botId: p.botId, name: p.botName, runtime: runtimeOf(p.botId, p.detail.steps, p.detail.run.route) } satisfies ReceiptWho,
    p,
  }));
  const isTeam = crew.length > 0;
  const approvals = [...(t.approvals ?? []), ...crew.flatMap((c) => c.p.timeline.approvals ?? [])];
  const allSteps = [...steps, ...crew.flatMap((c) => c.p.detail.steps)];
  const allCalls = [...toolCalls, ...crew.flatMap((c) => c.p.detail.toolCalls)];
  const firstLine = isTeam
    ? `What ${t.botName} and the team did, who did each step, what changed, and who said yes.`
    : `What ${t.botName} did, what it changed, and who said yes.`;
  // True on screen; a printed or shared copy says only the first sentence.
  const intro = `${firstLine} Only you can see this until you share a link.`;
  const shown = isTeam
    ? teamReceiptSteps([
        { who: lead, steps, toolCalls, approvals: t.approvals ?? [] },
        // A part's own reply is its answer to the lead, which the lead's reply puts together.
        ...crew.map((c) => ({ who: c.who, steps: c.p.detail.steps.filter((s) => s.kind !== 'message'), toolCalls: c.p.detail.toolCalls, approvals: c.p.timeline.approvals ?? [] })),
      ])
    : receiptPageSteps(steps, toolCalls, approvals);
  // In cents, as the receipt under the answer says it; the exact figure is in Advanced mode's steps below.
  const billedHere = (usd: number): string => `${formatCents(usd)} · ${own === 'byok' ? 'billed by the key’s provider' : 'billed through Lobstack'}`;
  const onPlan = (p: string): string => `On your ${p === OWN_ACCOUNT_COST ? 'own account' : p}`;
  const cost = !isTeam
    ? plan
      ? onPlan(plan)
      : t.costLabel === 'local'
        ? `${LOCAL_COST_LABEL} · ran on this computer`
        : billedHere(t.totalUsd)
    : [lead, ...crew.map((c) => c.who)]
        .map((w, i) => {
          const p = workPlan(w.runtime, own);
          const usd = i === 0 ? t.totalUsd : crew[i - 1]!.p.timeline.totalUsd;
          return `${w.name}: ${p ? onPlan(p).replace(/^On your/, 'on your') : billedHere(usd)}`;
        })
        .join(' · ');
  const time = `${longDuration(t.wallMs)} · ${whenOf(t.endedAt ?? t.startedAt)}`;
  /*
   * Money that moved, apart from what the work cost (approved design,
   * 2026-12-15): "Paid" names the amount and the card, "Agent cost" is the
   * run's own price, and the agent's month against its limit when it has one.
   */
  const paid = paidLine(approvals);
  const month = paid && bot ? monthAgainstLimit(monthSoFar(state, bot.id), bot.budgetUsd) : null;
  const facts: Array<[string, string]> = [
    ['Agent', isTeam ? `${t.botName} with ${crew.map((c) => c.who.name).join(', ')}${team ? ` · ${team}` : ''}` : team ? `${t.botName} · ${team}` : t.botName],
    ['Ran on', isTeam ? [lead, ...crew.map((c) => c.who)].map((w) => `${w.name} on ${workName(w.runtime, state.models, own)}`).join(' · ') : ranOn],
    ['Changed', changedLine(allSteps, allCalls)],
    ['Approvals', approvalsLine(approvals, you)],
    ...(paid ? ([['Paid', paid]] as Array<[string, string]>) : []),
    [paid ? 'Agent cost' : 'Cost', cost],
    ...(month ? ([[`${t.botName} this month`, month]] as Array<[string, string]>) : []),
    ['Time', time],
  ];
  const ranOnRows = isTeam ? [lead, ...crew.map((c) => c.who)] : null;

  return (
    <div className="page page--reading rcpt">
      <header className="page__head rcpt__head">
        {t.threadId ? (
          <button type="button" className="rcpt__back" onClick={() => void actions.openThread(t.threadId)}>
            <span aria-hidden="true">←</span> Back to the conversation
          </button>
        ) : null}
        <p className="rcpt__label">Receipt</p>
        <h1 className="page__title">{title}</h1>
        <p className="page__sub">{intro}</p>
      </header>

      <div className="page__body">
        {t.error ? <p className="tl__run-error">{t.error}</p> : null}
        <div className="rcpt__body">
          {shown.length === 0 ? (
            <p className="rcpt__none">{detail ? 'It answered straight away, without any steps.' : 'Reading the steps…'}</p>
          ) : (
            <ol className="rcpt__steps" aria-label="What it did">
              {shown.map((s) => {
                const said = s.approval ? decisionLine(s.approval, you) : null;
                return (
                  <li key={s.id} className={`rcpt__step${s.failed ? ' is-failed' : ''}`}>
                    <span className="rcpt__check" aria-hidden="true">
                      {s.failed ? <Cross size={12} /> : <Check size={12} />}
                    </span>
                    <div className="rcpt__what">
                      {isTeam && s.who ? (
                        <p className="rcpt__who">
                          <RuntimeMark mark={workMark(s.who.runtime, state.models, own)} size={14} />
                          <span>
                            {s.who.name}
                            <span className="rcpt__who-on"> · {workName(s.who.runtime, state.models, own)}</span>
                          </span>
                        </p>
                      ) : null}
                      <p className="rcpt__title">{s.title}</p>
                      {s.detail ? <p className="rcpt__detail">{s.detail}</p> : null}
                      {said ? <p className={`rcpt__said${said.yes ? ' is-yes' : ''}`}>{said.text}</p> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          <section className="rcpt__sum" aria-label="Summary">
            <dl>
              {facts.map(([k, v]) =>
                k === 'Ran on' && ranOnRows ? (
                  <Fact key={k} label={k}>
                    <span className="rcpt__ran-list">
                      {ranOnRows.map((w) => (
                        <span key={w.botId} className="rcpt__ran">
                          <RuntimeMark mark={workMark(w.runtime, state.models, own)} size={18} />
                          {w.name} on {workName(w.runtime, state.models, own)}
                        </span>
                      ))}
                    </span>
                  </Fact>
                ) : k === 'Ran on' ? (
                  <Fact key={k} label={k}>
                    <span className="rcpt__ran">
                      <RuntimeMark mark={workMark(runtime, state.models, own)} size={18} />
                      {v}
                    </span>
                  </Fact>
                ) : (
                  <Fact key={k} label={k}>
                    {v}
                  </Fact>
                ),
              )}
            </dl>
          </section>
        </div>

        <div className="rcpt__actions">
          <button
            type="button"
            className="btn"
            onClick={() => void printDocument(receiptHtml({ title, intro: firstLine, steps: shown, facts, you }), `Receipt — ${title}`, state.workspace?.logo)}
          >
            Download PDF
          </button>
          {state.sharing.shared ? (
            <ShareReceipt
              runId={t.runId}
              workspace={state.sharing.shared.name}
              snapshot={() =>
                receiptSnapshot({
                  title,
                  botName: t.botName,
                  steps: shown,
                  approvals,
                  agent: facts[0]![1],
                  runtime: ranOn,
                  changed: facts[2]![1],
                  cost,
                  took: longDuration(t.wallMs),
                  ranAt: t.endedAt ?? t.startedAt,
                  me: state.access?.you?.name ?? null,
                  workspace: state.sharing.shared?.name ?? '',
                })
              }
            />
          ) : null}
          {detail ? <UndoChanges run={detail.run} toolCalls={toolCalls} label="Undo this run" /> : null}
        </div>

        {simple ? null : <FullTimeline t={t} />}
      </div>
    </div>
  );
}

/** Which team an agent works in, for "Ledger · Finance": the conversation's own team, else the first it is in. */
function teamOf(state: ReturnType<typeof useAppState>, botId: Id, threadId: Id | null): string | null {
  const channelId = threadId && state.thread?.id === threadId ? state.thread.channelId : null;
  const team = teamChannelOf(state, botId, channelId);
  return team ? displayChannelName(team.name) : null;
}

/** Advanced: every step on the run's clock, with what each model call cost. */
function FullTimeline({ t }: { t: RunTimeline }): JSX.Element {
  const actions = useActions();
  const status = STATUS[t.status];
  const word = costWord(t.costLabel);
  const models = t.entries.filter((e) => e.kind === 'model');
  // Every model call was an outside agent's, on the person's own account: no "$0.00" for the run.
  const allOwnAccount = t.totalUsd === 0 && models.length > 0 && models.every(ownAccount);

  return (
    <section className="rcpt__full" aria-label="Every step">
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
          <span className={`${chipClass(status.tone)} tl__status`}>{status.label}</span>
        </div>
        <dl className="tl__facts">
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
          <div>
            <dt>Took</dt>
            <dd>{formatDuration(t.wallMs)}</dd>
          </div>
        </dl>
        <div className="tl__sum-actions">
          {t.client ? (
            <span className="tl__basis">
              billed to <strong className="tl__client">{t.client}</strong>
            </span>
          ) : null}
          <button type="button" className="btn btn--sm btn--quiet" onClick={() => actions.setView({ kind: 'runs' })}>
            All runs
          </button>
        </div>
      </section>

      {t.entries.length === 0 ? null : (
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
              <Step key={e.id} entry={e} index={i + 1} wallMs={t.wallMs} stoppedHere={t.status === 'failed' && t.failedAt === i} />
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
    </section>
  );
}
