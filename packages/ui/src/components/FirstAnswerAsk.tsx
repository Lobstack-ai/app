import { useState } from 'react';
import { FIRST_ANSWER_WHATS_SENT, asksUnder, firstAnswerAskLine, type FirstAnswerView, type Message } from '@harness/core';
import { useActions } from '../state/app.js';
import './firstAnswerAsk.css';

/**
 * The one question, under the first answer (core firstAnswer.ts; founder,
 * 2026-11-03: "Ask once, right after."): how long it took, and whether to
 * share that number. Yes sends it once; No never does; either answer and the
 * line is gone for good. Ignored, it stays here and nothing is sent.
 *
 * Quiet on purpose: one line in the reply's own muted voice, Yes in the
 * normal primary style (gold is for approving an agent's work, not this) and
 * No as plain text. "What's sent" opens to the whole of it.
 */

/** Under this reply: it is the first answer, or the lead's reply the first answer was part of. */
export function asksHere(view: FirstAnswerView | null, message: Pick<Message, 'id'>, firstPart?: Pick<Message, 'id' | 'partOf'> | null): boolean {
  if (asksUnder(view, message.id)) return true;
  return !!firstPart && firstPart.partOf === message.id && asksUnder(view, firstPart.id);
}

export function FirstAnswerAsk({ view, onAnswer }: { view: FirstAnswerView; onAnswer?: (on: boolean) => void }): JSX.Element | null {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (view.seconds === null) return null;
  const answer = (on: boolean): void => {
    if (onAnswer) return onAnswer(on);
    setBusy(true);
    void actions.answerFirstAnswer(on).finally(() => setBusy(false));
  };
  return (
    <aside className="first-ask" aria-label="Your first answer">
      <p className="first-ask__line">
        {firstAnswerAskLine(view.seconds)}{' '}
        <button type="button" className="first-ask__what" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          What’s sent
        </button>
      </p>
      {open ? <p className="first-ask__detail">{FIRST_ANSWER_WHATS_SENT}</p> : null}
      <div className="first-ask__btns">
        <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => answer(true)}>
          Yes
        </button>
        <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => answer(false)}>
          No
        </button>
      </div>
    </aside>
  );
}
