import { useState } from 'react';
import type { Approval } from '@harness/core';

import { APPROVED_MS, ApprovalCard, useJustNow } from './ApprovalCard.js';
import { LobMascot } from './avatars.js';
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
      {pending.map((a) => (
        <ApprovalCard key={a.id} approval={a} />
      ))}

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
            {justApproved && !open ? <LobMascot size={16} colour="neutral" expression="happy" label="" className="aprtrail__lob" /> : null}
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
