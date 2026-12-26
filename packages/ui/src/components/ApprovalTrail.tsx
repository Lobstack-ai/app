import { G } from '../desktop/p.js';
import { useState } from 'react';
import type { Approval } from '@harness/core';

import { approveRefusal } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { CANT_UNDO, cantUndo } from '../lib/approvalLines.js';
import { askSentence } from '../lib/stepsFold.js';
import { APPROVED_MS, ApprovalCard, needsFullCard, structuredDetail, useJustNow } from './ApprovalCard.js';
import { LobstackMark } from './LobstackMark.js';
import { ChevronDown, ChevronRight } from './Icon.js';
import { isInChatSetup, SetupCards } from './SetupCard.js';

/**
 * A run's approvals: the ones still waiting, then everything already decided,
 * folded into one line.
 *
 * WHY THIS EXISTS
 *
 * The thread rendered every approval for a run as its own row. A run that
 * reads sixteen files asks sixteen times, so the transcript ended with
 * sixteen consecutive lines reading "Approved · Run get_file_contents on
 * github · 1 min ago" — the same sentence, the same timestamp, down the whole
 * pane, pushing the answer the person was actually reading off the top of the
 * screen.
 *
 * None of those lines is worth a row on its own. Individually they say
 * nothing a reader did not already know: they pressed the button. Together
 * they are worth ONE line, because "16 approvals" is a fact about the run, and
 * the detail is worth keeping for anyone auditing what a bot was allowed to
 * do — which is this product's entire premise, so it is folded rather than
 * dropped.
 *
 * The run's own trace directly above collapses the same way ("Done · 28 steps
 * · 1m 40s · $0.495"), so this is the pattern already on the screen rather
 * than a new one.
 *
 * WHAT NEVER FOLDS
 *
 * A pending approval. It is a question addressed to the person, it blocks the
 * run until they answer, and hiding it behind a disclosure is how somebody
 * waits ten minutes for a bot that is waiting for them. Pending cards render
 * in full, above the fold line, always.
 *
 * A single decided approval does not get a disclosure either — a fold that
 * hides one line to show one line is furniture.
 */
export function ApprovalTrail({ approvals: all }: { approvals: Approval[] }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  /* An app or a skill the agent asked for (SetupCard.tsx): never folded, one per need per run, in the order asked. */
  const setup = all.filter(isInChatSetup);
  const approvals = all.filter((a) => !isInChatSetup(a));
  const pending = approvals.filter((a) => a.state === 'pending');
  const decided = approvals.filter((a) => a.state !== 'pending');
  /* A yes that just folded into the line below keeps its moment there: the
     happy Lob, for as long as the open card would have shown it. */
  const latestYes = decided
    .filter((a) => a.state === 'granted' && a.decidedAt)
    .map((a) => a.decidedAt!)
    .sort()
    .at(-1);
  const justApproved = useJustNow(latestYes, APPROVED_MS);
  if (approvals.length === 0 && setup.length === 0) return null;

  return (
    <>
      <SetupCards approvals={setup} />
      {pending.map((a) => (needsFullCard(a) ? <ApprovalCard key={a.id} approval={a} /> : <ApprovalAsk key={a.id} approval={a} />))}

      {decided.length === 1 ? (
        <ApprovalCard key={decided[0]!.id} approval={decided[0]!} />
      ) : decided.length > 1 ? (
        <div className={`aprtrail${open ? ' is-open' : ''}`}>
          <button
            type="button"
            className="aprtrail__line"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <span className="aprtrail__caret" aria-hidden="true">
              {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
            <span className="aprtrail__summary">{summarise(decided)}</span>
            {justApproved && !open ? <LobstackMark size={16} className="aprtrail__mark" /> : null}
          </button>
          {open ? (
            <div className="aprtrail__body">
              {decided.map((a) => (
                <ApprovalCard key={a.id} approval={a} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * The fold line.
 *
 * Counts by outcome rather than a bare total, because the two outcomes are not
 * interchangeable: "14 approved" is routine and "2 denied" is the thing
 * somebody scrolled back to find. A denial is never summed into a generic
 * "16 decided" where it disappears.
 *
 * "remembered" is called out for the same reason — it means a rule was left
 * behind that will approve the next one without asking, which is a standing
 * grant and the most consequential thing on this line.
 */
function summarise(decided: Approval[]): string {
  const granted = decided.filter((a) => a.state === 'granted').length;
  const denied = decided.filter((a) => a.state === 'denied').length;
  const expired = decided.filter((a) => a.state === 'expired').length;
  const remembered = decided.filter((a) => a.rememberRule).length;

  const parts: string[] = [];
  if (granted > 0) parts.push(`${granted} approved`);
  if (denied > 0) parts.push(`${denied} denied`);
  if (expired > 0) parts.push(`${expired} expired`);
  if (remembered > 0) parts.push(`${remembered} remembered`);
  return parts.join(' · ');
}

/**
 * A request in the conversation (the conversation design, approved
 * 2026-12-15): one sentence -- "Ledger wants to post “Monthly budget” to the
 * Finance team." -- one line more when there is something true to add, and
 * two answers. Approve is the only gold; Not now is a no without a reason.
 * Details opens the whole card in place: what exactly it will send, the
 * standing yes, and Deny with a reason the agent reads.
 */
function ApprovalAsk({ approval }: { approval: Approval }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const bot = botById(state, approval.botId);
  const structured = structuredDetail(approval);
  const more = typeof structured?.cameAfter === 'string' && structured.cameAfter ? structured.cameAfter : null;
  const shared = state.access?.shared === true;
  const refusal = shared && state.access ? approveRefusal(approval.startedBy ?? null, state.access.you) : null;
  const decide = (d: 'approve_once' | 'deny'): void => {
    if (busy) return;
    setBusy(true);
    void actions.decide(approval.id, d).finally(() => setBusy(false));
  };
  if (full) {
    return (
      <div className="apr-ask__full">
        <ApprovalCard approval={approval} />
        <button type="button" className="linkish apr-ask__less" aria-expanded="true" onClick={() => setFull(false)}>
          Fewer details
        </button>
      </div>
    );
  }
  return (
    <section className="apr-ask" id={`approval-${approval.id}`} aria-label="Approval request">
      <p className="apr-ask__what">
        <span className="apr-ask__lede">{askSentence(bot?.name ?? 'The agent', approval.intention)}</span>
        {more ? <span className="apr-ask__more"> {more}</span> : null}
      </p>
      {cantUndo(approval, structured?.readOnly === true) ? <p className="apr__warn"><G i="warn" s={14} />{CANT_UNDO}</p> : null}
      {shared && approval.startedBy ? <p className="apr-ask__more">Started by {approval.startedBy}</p> : null}
      {refusal ? <p className="apr__notice">{refusal}</p> : null}
      <div className="apr-ask__actions">
        <button type="button" className="btn btn--yes apr-ask__yes" disabled={busy || refusal !== null} onClick={() => decide('approve_once')}>
          {busy ? 'Deciding…' : 'Approve'}
        </button>
        <button type="button" className="btn apr-ask__no" disabled={busy} onClick={() => decide('deny')}>
          Not Now
        </button>
        <button type="button" className="btn btn--quiet apr-ask__details" aria-expanded="false" onClick={() => setFull(true)}>
          Details
        </button>
      </div>
    </section>
  );
}
