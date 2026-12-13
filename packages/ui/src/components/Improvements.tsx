import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BATCH_KEEPABLE,
  canUndo,
  autonomyOfferText,
  confidenceWords,
  formatReplayUsd,
  IMPROVEMENT_KIND_LABEL,
  type ReplayReport,
  type EvidenceLink,
  type Id,
  type Improvement,
  type ImprovementKind,
  type MethodResults,
} from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { formatRelative } from '../lib/format.js';
import { Check, Spinner } from './Icon.js';
import { ReplayReportView } from './ReplayReport.js';
import './improvements.css';
import './autonomy.css';
import { CodeText } from './CodeText.js';

/*
 * Bots that learn, step 2: what a bot suggests it learned, with the messages
 * it learned from, and what became of each suggestion.
 *
 * Nothing on this page changes anything until a person presses Keep. A Keep
 * can be undone for 7 days from History. Plain words, no red: a suggestion is
 * a question, not an alarm.
 */

type List = MethodResults['improvements.list'];

/** Kinds in the order they are listed. Taste is last: it has its own section too. */
const ORDER: ImprovementKind[] = ['autonomy_grant', 'lesson', 'memory_add', 'memory_edit', 'memory_forget', 'skill_edit', 'taste'];

const STATUS_WORD: Record<Improvement['status'], string> = {
  proposed: 'Waiting',
  kept: 'Kept',
  edited: 'Kept, edited',
  rejected: 'Rejected',
  expired: 'Expired',
  undone: 'Undone',
};

export function useImprovements(botId: Id): { list: List | null; reload: () => void } {
  const actions = useActions();
  const [list, setList] = useState<List | null>(null);
  const reload = useCallback(() => {
    void actions.ask('improvements.list', { botId }).then((l) => l && setList(l));
  }, [actions, botId]);
  useEffect(() => {
    reload();
    const off1 = actions.listen('improvements.updated', (p) => {
      if (p.botId === botId || p.botId === null) reload();
    });
    const off2 = actions.listen('memory.changed', reload);
    return () => {
      off1();
      off2();
    };
  }, [actions, botId, reload]);
  return { list, reload };
}

/** Suggestions waiting, per bot, for Home › Needs you. Empty when Bots that learn is off. */
export function useImprovementCounts(): Record<Id, number> {
  return useImprovementCountsLoaded() ?? NO_COUNTS;
}

const NO_COUNTS: Record<Id, number> = {};

/** The same, or null while it has not been read yet (Home waits on it). */
export function useImprovementCountsLoaded(): Record<Id, number> | null {
  const actions = useActions();
  const state = useAppState();
  const on = state.workspace?.labsLearning !== false;
  useEffect(() => {
    const load = (): void => void actions.refreshImprovementCounts();
    // Fresh on every Home visit and when the switch moves; boot read the first.
    load();
    if (!on) return undefined;
    return actions.listen('improvements.updated', load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, on]);
  return state.improvementCounts;
}

/** Where a suggestion applies, when it is not just this bot. */
function scopeWord(i: Improvement, repos: ReadonlyArray<{ id: string; name: string }>): string | null {
  if (i.scope === 'client') return `For client ${i.scopeId}`;
  if (i.scope === 'repo') return `For ${repos.find((r) => r.id === i.scopeId)?.name ?? 'a repository'}`;
  if (i.scope === 'workspace') return 'For every agent here';
  if (i.scope === 'user') return 'About you';
  return null;
}

/**
 * "Learned from your corrections 1, 2, 3 and the run on Oct 11": each piece
 * of evidence is its own link to the exact message or run, and three of the
 * same kind read as one phrase rather than the same words three times.
 */
function EvidenceLinks({ i, links }: { i: Improvement; links: Record<string, EvidenceLink> }): JSX.Element | null {
  const actions = useActions();
  const shown = i.evidence.map((e) => links[e.id]).filter((l): l is EvidenceLink => l !== undefined);
  if (shown.length === 0) return null;
  const open = (l: EvidenceLink): void => {
    if (l.type === 'run' || l.type === 'approval' || (!l.threadId && l.runId)) {
      if (l.runId) actions.setView({ kind: 'run', runId: l.runId });
      return;
    }
    if (l.threadId) void actions.openThreadAt(l.threadId, l.messageId);
  };
  const groups: Array<{ label: string; items: EvidenceLink[] }> = [];
  for (const l of shown) {
    const g = groups.find((x) => x.label === l.label);
    if (g) g.items.push(l);
    else groups.push({ label: l.label, items: [l] });
  }
  const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);
  /* "Your correction" → "your corrections", "Run on Oct 11" → "runs on Oct 11", "An approval you denied" → "approvals you denied". */
  const plural = (s: string): string => {
    if (/^Your /.test(s)) return s.replace(/^Your (\S+)/, (_m, w: string) => `Your ${w.endsWith('s') ? w : `${w}s`}`);
    if (/^An? /.test(s)) return s.replace(/^An? (\S+)/, (_m, w: string) => `${w}s`);
    if (/^Run on /.test(s)) return s.replace(/^Run/, 'Runs');
    return s;
  };
  return (
    <span className="imp__evidence">
      Learned from{' '}
      {groups.map((g, n) => (
        <span key={g.label}>
          {n > 0 ? (n === groups.length - 1 ? ' and ' : ', ') : null}
          {g.items.length === 1 ? (
            <button type="button" className="imp__link" onClick={() => open(g.items[0]!)}>
              {lower(g.label)}
            </button>
          ) : (
            <>
              {lower(plural(g.label))}{' '}
              {g.items.map((l, k) => (
                <span key={l.id}>
                  {k > 0 ? ', ' : null}
                  <button type="button" className="imp__link" onClick={() => open(l)} aria-label={`${g.label} ${k + 1}`}>
                    {k + 1}
                  </button>
                </span>
              ))}
            </>
          )}
        </span>
      ))}
    </span>
  );
}

/**
 * The replay test on a card (bots that learn, the join): "Better in 2 of 3 ·
 * $0.03", which opens the side-by-side report, or Test this change. A skill
 * edit is tested as soon as it is suggested; anything else when asked.
 */
function ReplayLine({ i }: { i: Improvement }): JSX.Element {
  const actions = useActions();
  const [testing, setTesting] = useState(false);
  const [report, setReport] = useState<ReplayReport | null>(null);
  const [open, setOpen] = useState(false);
  const r = i.replay;
  const toggle = (): void => {
    if (!r) return;
    if (open) return setOpen(false);
    setOpen(true);
    if (!report || report.id !== r.reportId) void actions.ask('replay.get', { reportId: r.reportId }).then((x) => x && setReport(x));
  };
  return (
    <div className="imp__replay">
      {r ? (
        <button type="button" className="btn btn--sm btn--quiet" aria-expanded={open} onClick={toggle}>
          {r.of === 0 ? 'No past tasks to test against' : `Better in ${r.better} of ${r.of} · ${formatReplayUsd(r.costUsd)}`}
        </button>
      ) : (
        <button
          type="button"
          className="btn btn--sm btn--quiet"
          disabled={testing}
          onClick={() => {
            setTesting(true);
            void actions.ask('improvements.test', { id: i.id }).finally(() => setTesting(false));
          }}
        >
          {testing ? <Spinner /> : null}
          {testing ? 'Testing on past tasks…' : 'Test this change'}
        </button>
      )}
      {open && report ? <ReplayReportView report={report} /> : null}
    </div>
  );
}

function Proposal({ i, links, busy, onAct }: { i: Improvement; links: Record<string, EvidenceLink>; busy: boolean; onAct: (fn: () => Promise<unknown>) => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [editing, setEditing] = useState<string | null>(null);
  const where = scopeWord(i, state.repos);
  const keep = (text?: string, trial?: boolean): void =>
    onAct(() => actions.ask('improvements.keep', { id: i.id, ...(text !== undefined ? { text } : {}), ...(trial ? { trial } : {}) }));
  // An earned permission is a yes or no, not words to reword.
  const earned = i.kind === 'autonomy_grant';
  const canEdit = i.kind !== 'memory_forget' && !earned;
  const botName = state.bots.find((b) => b.id === i.botId)?.name ?? 'This agent';
  return (
    <li className="imp__card">
      <div className="imp__body">
        {editing !== null ? (
          <textarea
            className="field imp__edit"
            value={editing}
            rows={2}
            autoFocus
            aria-label="Edit before keeping"
            onChange={(e) => setEditing(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && editing.trim()) {
                e.preventDefault();
                keep(editing);
              }
              if (e.key === 'Escape') setEditing(null);
            }}
          />
        ) : i.kind === 'memory_edit' && i.beforeText ? (
          <p className="imp__text">
            <del className="imp__before">{i.beforeText}</del>
            <ins className="imp__after">{i.afterText}</ins>
          </p>
        ) : i.kind === 'skill_edit' ? (
          <p className="imp__text">
            <span className="imp__skill">In {state.skills.find((sk) => sk.id === i.targetId)?.title ?? 'a skill'}: </span>
            {i.beforeText ? <del className="imp__before">{i.beforeText}</del> : <span className="imp__skill">add </span>}
            <ins className="imp__after">{i.afterText}</ins>
          </p>
        ) : earned ? (
          <p className="imp__text"><CodeText text={autonomyOfferText(botName, i.evidence.length, i.afterText)} /></p>
        ) : i.kind === 'memory_forget' ? (
          <p className="imp__text">
            Forget: <span className="imp__forget">{i.afterText}</span>
          </p>
        ) : (
          <p className="imp__text">{i.afterText}</p>
        )}
        {i.rationale && i.kind !== 'taste' && !earned ? <p className="imp__why">{i.rationale}</p> : null}
        <p className="imp__meta">
          {/* "12 clean yeses over 4 days", for an earned permission; "Seen 3 times" otherwise. */}
          <span>{earned ? i.rationale : confidenceWords(i)}</span>
          {where ? <span>{where}</span> : null}
          <EvidenceLinks i={i} links={links} />
        </p>
        {i.kind !== 'memory_forget' && i.kind !== 'taste' && !earned ? <ReplayLine i={i} /> : null}
        {earned ? (
          <p className="hint imp__earned-hint">
            One no, correction or failure on this and {botName} asks again. Never for money, deleting, settings or new
            recipients.
          </p>
        ) : null}
      </div>
      <div className="imp__actions">
        {busy ? <Spinner /> : null}
        {editing !== null ? (
          <>
            <button type="button" className="btn btn--sm btn--primary" disabled={busy || !editing.trim()} onClick={() => keep(editing)}>
              <Check size={11} /> Keep
            </button>
            <button type="button" className="btn btn--sm btn--quiet" disabled={busy} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--sm btn--primary" disabled={busy} onClick={() => keep()}>
              <Check size={11} /> Keep
            </button>
            {canEdit ? (
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => setEditing(i.afterText)}>
                Edit and keep
              </button>
            ) : null}
            {earned ? (
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => keep(undefined, true)}>
                Keep for 7 days
              </button>
            ) : null}
            <button type="button" className="btn btn--sm btn--quiet" disabled={busy} onClick={() => onAct(() => actions.ask('improvements.reject', { id: i.id }))}>
              Reject
            </button>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * A bot's improvements: the ones waiting, grouped by kind, and History with
 * Undo inside 7 days. Mounted in the bot's Learning section, above its runs.
 */
export function BotImprovements({ botId, who }: { botId: Id; who: string }): JSX.Element {
  const state = useAppState();
  const { list, reload } = useImprovements(botId);
  const [busy, setBusy] = useState<Busy>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!list) return <p className="hint">Looking…</p>;
  const act = (id: NonNullable<Busy>, fn: () => Promise<unknown>): void => {
    setBusy(id);
    setNote(null);
    void fn().finally(() => {
      setBusy(null);
      reload();
    });
  };
  return (
    <ImprovementsView
      list={list}
      botId={botId}
      who={who}
      suggestOn={state.workspace?.labsLearningImprovements !== false}
      budgetUsd={state.bots.find((b) => b.id === botId)?.learningBudgetUsd ?? 0.05}
      busy={busy}
      note={note}
      onNote={setNote}
      act={act}
    />
  );
}

type Busy = Id | 'all' | 'review' | null;

/** The list itself, from data: what `BotImprovements` draws once it has it. */
export function ImprovementsView({
  list,
  botId,
  who,
  suggestOn,
  budgetUsd,
  busy = null,
  note = null,
  onNote = () => undefined,
  act = () => undefined,
  now = Date.now(),
}: {
  list: List;
  botId: Id;
  who: string;
  suggestOn: boolean;
  /** The bot's daily learning budget, shown next to what was spent today. */
  budgetUsd?: number;
  busy?: Busy;
  note?: string | null;
  onNote?: (note: string | null) => void;
  act?: (id: NonNullable<Busy>, fn: () => Promise<unknown>) => void;
  now?: number;
}): JSX.Element {
  const actions = useActions();
  const simple = useSimple();
  const groups = useMemo(() => {
    const by = new Map<ImprovementKind, Improvement[]>();
    for (const i of list.proposed) by.set(i.kind, [...(by.get(i.kind) ?? []), i]);
    return ORDER.filter((k) => by.has(k)).map((k) => ({ kind: k, items: by.get(k)! }));
  }, [list]);
  const batch = list.proposed.filter((i) => BATCH_KEEPABLE.has(i.kind));

  return (
    <div className="imp" aria-label={`What ${who} suggests it learned`}>
      <div className="imp__head">
        <h4 className="sub-title">Suggestions</h4>
        {batch.length >= 2 ? (
          <button
            type="button"
            className="btn btn--sm"
            disabled={busy !== null}
            onClick={() => act('all', () => actions.ask('improvements.keepAll', { botId }))}
            title="Keeps new notes and lessons. Changes to existing notes and skills each need their own Keep."
          >
            {busy === 'all' ? <Spinner /> : null} Keep all new notes and lessons
          </button>
        ) : null}
      </div>

      {groups.length === 0 ? (
        <p className="hint">
          {suggestOn
            ? `No suggestions right now. After work, ${who} looks back and suggests what to remember, with the messages it learned from. Nothing changes until you keep it.`
            : 'Agents that learn is off in Settings › Advanced › Early features.'}
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.kind} className="imp__group" aria-label={IMPROVEMENT_KIND_LABEL[g.kind]}>
            <h5 className="imp__kind">
              {IMPROVEMENT_KIND_LABEL[g.kind]} <span className="imp__n">{g.items.length}</span>
            </h5>
            <ul className="imp__list">
              {g.items.map((i) => (
                <Proposal key={i.id} i={i} links={list.links} busy={busy === i.id} onAct={(fn) => act(i.id, fn)} />
              ))}
            </ul>
          </section>
        ))
      )}

      <div className="imp__foot">
        {suggestOn ? (
          <button
            type="button"
            className="btn btn--sm btn--quiet"
            disabled={busy !== null}
            onClick={() =>
              act('review', async () => {
                const r = await actions.ask('improvements.review', { botId });
                if (r) onNote(r.skipped ?? (r.proposed === 0 ? 'Checked. Nothing new to suggest.' : `Checked. ${r.proposed} new ${r.proposed === 1 ? 'suggestion' : 'suggestions'}.`));
              })
            }
          >
            {busy === 'review' ? <Spinner /> : null} Check for suggestions now
          </button>
        ) : null}
        {/* What learning cost today: with Show advanced on (app sweep). */}
        {simple ? null : (
          <span className="hint">
            Learning cost today: ${list.spentTodayUsd.toFixed(2)}
            {budgetUsd !== undefined ? ` of $${budgetUsd.toFixed(2)}` : ''}
          </span>
        )}
        {note ? (
          <span className="hint" role="status">
            {note}
          </span>
        ) : null}
      </div>

      {list.history.length > 0 ? (
        <details className="imp__history">
          <summary>History</summary>
          <ul className="imp__hlist">
            {list.history.map((i) => (
              <li key={i.id} className="imp__hrow">
                <span className={`imp__status is-${i.status}`}>{STATUS_WORD[i.status]}</span>
                <span className="imp__htext">{i.kind === 'memory_forget' ? `Forget: ${i.afterText}` : i.afterText}</span>
                <span className="imp__when">{i.decidedAt ? formatRelative(new Date(i.decidedAt).toISOString()) : ''}</span>
                {canUndo(i, now) ? (
                  <button type="button" className="btn btn--sm btn--quiet" disabled={busy !== null} onClick={() => act(i.id, () => actions.ask('improvements.undo', { id: i.id }))}>
                    {busy === i.id ? <Spinner /> : null} Undo
                  </button>
                ) : (
                  <span />
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
