import { useState } from 'react';
import { FIRST_ANSWER_WHATS_SENT, firstAnswerAskLine, type FirstAnswerView } from '@harness/core';
import { useActions } from '../../state/app.js';
import { p } from '../p.js';
import { Btn, Link } from '../parts.js';

/** Asked once, under the first answer: may its time be shared. */
export function FirstAnswer({ view }: { view: FirstAnswerView }): JSX.Element | null {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (view.seconds === null) return null;
  const say = (yes: boolean): void => {
    setBusy(true);
    void actions.answerFirstAnswer(yes).finally(() => setBusy(false));
  };
  return (
    <aside className="lob-ask" aria-label="Your first answer">
      <p className={p('muted')}>
        {firstAnswerAskLine(view.seconds)}{' '}
        <Link aria-expanded={open} onClick={() => setOpen(!open)}>
          What’s Sent
        </Link>
      </p>
      {open ? <p className={p('muted sm')}>{FIRST_ANSWER_WHATS_SENT}</p> : null}
      <div className={p('row g8')}>
        <Btn kind="white" disabled={busy} onClick={() => say(true)}>
          Yes
        </Btn>
        <Btn kind="ghost" disabled={busy} onClick={() => say(false)}>
          No
        </Btn>
      </div>
    </aside>
  );
}
