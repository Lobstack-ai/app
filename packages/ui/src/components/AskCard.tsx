/**
 * An agent's question with choices, under its reply.
 *
 * `ask_human` with choices writes the question into the agent's own reply
 * and puts the choices on that message (`Message.ask`). This shows them as
 * a card: the question, then one row per answer, lettered like a quiz so
 * they read as options rather than buttons to be careful with. Clicking one
 * sends it as your reply to that agent; typing in the box still works.
 *
 * Once anybody has replied the card stays, quiet, with the answer that was
 * picked marked, so a thread read later shows what was asked and chosen.
 *
 * An OFFER (agent channels, step 5: `ask.offer`, "I can draft follow-ups.
 * Want me to?") is drawn quieter: no box, the line as a plain sentence, the
 * two answers as small buttons in a row. It is a teammate putting a hand up,
 * not a question the work is stuck on, so it should not look like one.
 */

import type { Message } from '@harness/core';
import { useActions, useAppState, useMessage } from '../state/app.js';
import './askcard.css';

const LETTERS = ['A', 'B', 'C', 'D'];

/** The body to show above the card: the reply without the question it ends with. */
export function bodyWithoutAsk(message: Message): string {
  const q = message.ask?.question.trim();
  if (!q) return message.bodyMd;
  const body = message.bodyMd.trimEnd();
  return body.endsWith(q) ? body.slice(0, body.length - q.length).trimEnd() : message.bodyMd;
}

export function AskCard({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const at = state.messageIds.indexOf(message.id);
  const next = useMessage(at >= 0 ? (state.messageIds[at + 1] ?? '') : '');
  const ask = message.ask;
  if (!ask || ask.choices.length < 2) return null;

  const open = at >= 0 && !next;
  const picked = next?.authorKind === 'human' ? next.bodyMd.trim() : null;
  const offer = ask.offer === true;

  return (
    <div className={`ask${offer ? ' is-offer' : ''}${open ? '' : ' is-answered'}`} role="group" aria-label={ask.question}>
      <p className="ask__q">{ask.question}</p>
      <ol className="ask__choices">
        {ask.choices.map((choice, i) => (
          <li key={choice}>
            <button
              type="button"
              className={`ask__choice${picked === choice ? ' is-picked' : ''}`}
              disabled={!open}
              onClick={() => void actions.send(choice, message.authorKind === 'bot' ? message.authorId : undefined)}
            >
              {offer ? null : <span className="ask__letter" aria-hidden="true">{LETTERS[i]}</span>}
              <span className="ask__text">{choice}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
