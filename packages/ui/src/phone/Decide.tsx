import { useState } from 'react';
import type { Approval } from '@harness/core';
import { useActions, type Actions } from '../state/app.js';
import { FaceIdGlyph } from './parts.js';
import { isPayment } from './words.js';

/**
 * Approve and Deny, as the phone offers them.
 *
 * The one file on the phone allowed to paint gold (calm.test.ts): gold means
 * a person said yes, so it is on Approve and nowhere else. Deny is a plain
 * outline, as it is on the desktop -- saying no is as ordinary as saying yes.
 *
 * A phone may approve once or deny, never "for this session" (the sync spec,
 * §6.4), so those are the only two answers here. A payment says Face ID is
 * required; the check itself arrives with the native plugin (N2), and until
 * then the button sends the same answer the desktop's does.
 */

export type PhoneDecision = 'approve_once' | 'deny';

/** The answer, through the same action the desktop card uses. True when it went through. */
export function decideFromPhone(actions: Pick<Actions, 'decide'>, approvalId: string, decision: PhoneDecision): Promise<boolean> {
  return actions.decide(approvalId, decision);
}

/** The answering state shared by the buttons: which answer is on its way, and how to send one. */
function useAnswer(approvalId: string, onDecided?: (decision: PhoneDecision) => void): {
  busy: PhoneDecision | null;
  answer: (decision: PhoneDecision) => Promise<void>;
} {
  const actions = useActions();
  const [busy, setBusy] = useState<PhoneDecision | null>(null);
  const answer = async (decision: PhoneDecision): Promise<void> => {
    if (busy) return;
    setBusy(decision);
    const ok = await decideFromPhone(actions, approvalId, decision);
    setBusy(null);
    if (ok) onDecided?.(decision);
  };
  return { busy, answer };
}

export function Decide({
  approval,
  layout = 'row',
  onDecided,
}: {
  approval: Approval;
  /** `row`: side by side, in a card. `stack`: full width, at the foot of a screen. */
  layout?: 'row' | 'stack';
  onDecided?: (decision: PhoneDecision) => void;
}): JSX.Element {
  const { busy, answer } = useAnswer(approval.id, onDecided);
  const money = isPayment(approval);
  return (
    <div className={`ph-decide ph-decide--${layout}`}>
      <button
        type="button"
        className="btn btn--yes ph-decide__yes"
        disabled={busy !== null}
        aria-describedby={money ? `faceid-${approval.id}` : undefined}
        onClick={() => void answer('approve_once')}
      >
        {money ? <FaceIdGlyph size={20} /> : null}
        {busy === 'approve_once' ? 'Approving…' : money ? 'Approve with Face ID' : 'Approve'}
      </button>
      {money ? (
        <p className="ph-decide__note" id={`faceid-${approval.id}`}>
          Face ID required
        </p>
      ) : null}
      <button type="button" className="btn ph-decide__no" disabled={busy !== null} onClick={() => void answer('deny')}>
        {busy === 'deny' ? 'Denying…' : 'Deny'}
      </button>
    </div>
  );
}

/** Deny alone, for a notification: a yes is never given from the lock screen. */
export function DenyButton({ approval, className }: { approval: Approval; className?: string }): JSX.Element {
  const { busy, answer } = useAnswer(approval.id);
  return (
    <button type="button" className={className} disabled={busy !== null} onClick={() => void answer('deny')}>
      {busy === 'deny' ? 'Denying…' : 'Deny'}
    </button>
  );
}
