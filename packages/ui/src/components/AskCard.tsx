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
 * picked marked, so a thread read later shows what was asked and chosen. A
 * reply in the person's own words, matching no choice, marks the card
 * "Answered in your message" (UX 9) rather than leaving it looking unasked.
 *
 * UX 9: one look for every ask card -- this one and the first agent's intro
 * (ChatIntro) both draw `AskChoices` -- and A, B, C pick on the open one
 * while focus is on the page or the card, never while typing (lib/askKeys.ts).
 *
 * An OFFER (agent channels, step 5: `ask.offer`, "I can draft follow-ups.
 * Want me to?") is drawn quieter: no box, the line as a plain sentence, the
 * two answers as small buttons in a row. It is a teammate putting a hand up,
 * not a question the work is stuck on, so it should not look like one.
 *
 * A teammate's PART of a team answer (`partOf`) is drawn in the lead's
 * "Worked on by" card, not in the flow, and other parts and the person's
 * messages can come after it there. So for a part the card is open until the
 * person writes anything after it, and their first message after it is the
 * answer marked.
 */

import type { ReactNode } from 'react';
import type { Message } from '@harness/core';
import { useActions, useAppState, useMessage } from '../state/app.js';
import { ASK_LETTERS, askHint, useAskKeys, useLettersWork, useSingleFlight } from '../lib/askKeys.js';
import './askcard.css';

/** The body to show above the card: the reply without the question it ends with. */
export function bodyWithoutAsk(message: Message): string {
  const q = message.ask?.question.trim();
  if (!q) return message.bodyMd;
  const body = message.bodyMd.trimEnd();
  return body.endsWith(q) ? body.slice(0, body.length - q.length).trimEnd() : message.bodyMd;
}

/** How a card reads once answered: which choice, or the person's own words. */
export function askOutcome(
  choices: readonly string[],
  reply: string | null,
): { picked: number | null; ownWords: boolean } {
  if (reply === null) return { picked: null, ownWords: false };
  const said = reply.trim();
  const i = choices.findIndex((c) => c.trim() === said);
  return i >= 0 ? { picked: i, ownWords: false } : { picked: null, ownWords: said.length > 0 };
}

/**
 * The card itself, for every ask: a question (or none, when the agent's
 * message above already asked it), lettered rows, and once answered the pick
 * marked or "Answered in your message".
 */
export function AskChoices({
  question,
  label,
  choices,
  open,
  picked = null,
  ownWords = false,
  busy = false,
  offer = false,
  icons,
  typeOwn = true,
  onPick,
}: {
  question?: string | null;
  /** The group's name when there is no question line. */
  label?: string;
  choices: readonly string[];
  open: boolean;
  picked?: number | null;
  ownWords?: boolean;
  busy?: boolean;
  offer?: boolean;
  /** Something to draw before a choice's words (an app's tile). */
  icons?: readonly (ReactNode | null)[];
  /** Whether a reply in the box answers it too (not for the intro's steps). */
  typeOwn?: boolean;
  onPick: (i: number) => void;
}): JSX.Element {
  // Letters are for questions; an offer is a hand up, not a quiz.
  const keyed = open && !offer && !busy;
  useAskKeys(keyed, Math.min(choices.length, ASK_LETTERS.length), onPick);
  const keysWork = useLettersWork(keyed);
  const hint = open && !offer ? askHint(choices.length, typeOwn, keyed && keysWork) : null;
  return (
    <div
      className={`ask${offer ? ' is-offer' : ''}${open ? '' : ' is-answered'}`}
      role="group"
      aria-label={question ?? label ?? 'Your answer'}
    >
      {question ? <p className="ask__q">{question}</p> : null}
      <ol className="ask__choices">
        {choices.map((choice, i) => (
          <li key={choice}>
            <button
              type="button"
              className={`ask__choice${picked === i ? ' is-picked' : ''}`}
              disabled={!open || busy}
              aria-keyshortcuts={open && !offer ? ASK_LETTERS[i] : undefined}
              onClick={() => onPick(i)}
            >
              {offer ? null : (
                <span className="ask__letter" aria-hidden="true">
                  {ASK_LETTERS[i]}
                </span>
              )}
              {icons?.[i] ?? null}
              <span className="ask__text">{choice}</span>
            </button>
          </li>
        ))}
      </ol>
      {hint ? <p className="ask__hint">{hint}</p> : null}
      {!open && ownWords ? <p className="ask__own">Answered in your message</p> : null}
    </div>
  );
}

export function AskCard({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const at = state.messageIds.indexOf(message.id);
  const next = useMessage(at >= 0 ? (state.messageIds[at + 1] ?? '') : '');
  // One answer at a time: a second key or click waits for the first to land.
  const [sending, send] = useSingleFlight();
  const ask = message.ask;
  if (!ask || ask.choices.length < 2) return null;

  let open = at >= 0 && !next;
  let reply = next?.authorKind === 'human' ? next.bodyMd : null;
  if (message.partOf && at >= 0) {
    const r = state.messageIds
      .slice(at + 1)
      .map((id) => actions.store.getMessage(id))
      .find((m) => m?.authorKind === 'human');
    open = !r;
    reply = r ? r.bodyMd : null;
  }
  const { picked, ownWords } = askOutcome(ask.choices, reply);

  return (
    <AskChoices
      question={ask.question}
      choices={ask.choices}
      open={open}
      picked={picked}
      ownWords={ownWords}
      offer={ask.offer === true}
      busy={sending}
      onPick={(i) => void send(() => actions.send(ask.choices[i]!, message.authorKind === 'bot' ? message.authorId : undefined))}
    />
  );
}
