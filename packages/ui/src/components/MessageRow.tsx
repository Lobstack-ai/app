import { useMemo } from 'react';
import type { Bot, DispatchRefusal, Id, Message } from '@harness/core';
import { useAppState, useMessage } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatClock } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { BotSigil } from './Sigil.js';

/**
 * One turn in the thread.
 *
 * It subscribes to its own message and nothing else, which is the point: while
 * a run streams, this component re-renders and its forty siblings do not.
 *
 * Both turns share one left edge and one measure, because a thread that
 * alternates between a right-aligned bubble and a left-aligned block is a chat
 * toy. What separates them is weight, not geometry: the bot is announced by a
 * small round avatar and its name, and the human turn is a quiet block on a
 * barely-lifted ground with no avatar chrome at all. The timestamp is there
 * when you look for it and invisible when you are not.
 */
export function MessageRow({ id }: { id: Id }): JSX.Element | null {
  const state = useAppState();
  const message = useMessage(id);
  const html = useMemo(() => renderMarkdown(message?.bodyMd ?? ''), [message?.bodyMd]);

  if (!message) return null;

  if (message.authorKind === 'system') {
    return message.refusal ? (
      <RefusedRow message={message} />
    ) : (
      <article className="msg msg--system">
        <span className="msg--system__text">{message.bodyMd}</span>
      </article>
    );
  }

  const human = message.authorKind === 'human';
  const bot: Bot | undefined = human ? undefined : botById(state, message.authorId);
  const handoff = botById(state, message.handoffFromBotId);
  const asked = botById(state, message.askedBotId);

  return (
    <article className={`msg ${human ? 'msg--human' : 'msg--bot'}`}>
      <header className="msg__head">
        {human ? null : <BotSigil id={bot?.id} name={bot?.name} size={24} />}
        <span className="msg__author">{human ? 'You' : (bot?.name ?? 'Bot')}</span>
        {handoff ? <span className="chip">via {handoff.name}</span> : null}
        {/*
          One bot speaking to another, said once where a reader looks rather than
          left inside the sentence. `ask_teammate` writes "**@Ben** ..." into the
          body, which reads correctly and is still only prose -- a skim of the
          thread cannot tell it from Ana merely mentioning Ben. A handoff has had
          its chip from the start; this is the same courtesy for the tool the
          product is named for.
        */}
        {asked ? (
          <span className="chip">
            <BotSigil id={asked.id} name={asked.name} size={14} />
            asked {asked.name}
          </span>
        ) : null}
        <time className="msg__time" dateTime={message.createdAt}>
          {formatClock(message.createdAt)}
        </time>
      </header>
      <div className="msg__body">
        {message.bodyMd ? (
          <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="msg__thinking">
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
            Working
          </p>
        )}
      </div>
    </article>
  );
}

/**
 * What the brakes are called, where a person can see them.
 *
 * The dispatcher's six refusals are the only thing between "bots can address
 * each other" and an exchange that runs until a budget stops it. Each already
 * wrote a sentence into the thread -- deliberately, because a cap that engages
 * silently is indistinguishable from a bot that ignored its colleague -- and
 * that sentence explains its own occasion well. What it does not say is what
 * KIND of stop this was, so two people reading two different sentences cannot
 * tell they hit the same limit.
 *
 * So the reason gets a name, in the workspace's own words rather than the
 * union's: nobody watching a thread knows what `fanout` means, and everybody
 * knows what "too many at once" means.
 */
const REFUSAL_LABEL: Record<DispatchRefusal, string> = {
  depth: 'too many bot replies',
  cooldown: 'too fast',
  fanout: 'too many at once',
  self: 'addressed itself',
  unattended: 'nobody watching',
  unavailable: 'could not start',
};

/**
 * A bot was addressed and the workspace did not call it in.
 *
 * Its own row rather than the plain system line, for two reasons.
 *
 * The line was printing `**Ben was not called in**` as literal asterisks. A
 * system message is rendered as text, the dispatcher was writing markdown into
 * it, and the `\n\n` collapsed to a space -- so the one surface built to make a
 * brake visible was showing its own markup as noise. The heading is drawn here
 * now, from the bot the row names, and the body carries the sentence alone.
 *
 * And a refusal is not the same kind of event as the other system lines: it is
 * the product declining to spend money on somebody's behalf, which is worth
 * recognising at a glance rather than reading.
 */
function RefusedRow({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const refusal = message.refusal;
  const bot = botById(state, refusal?.botId ?? null);
  if (!refusal) return null;

  return (
    <article className="msg msg--refused">
      <header className="msg__head">
        <BotSigil id={bot?.id} name={bot?.name} size={20} />
        <span className="msg__author">{bot?.name ?? 'That bot'} was not called in</span>
        <span className="chip chip--wait">{REFUSAL_LABEL[refusal.reason]}</span>
      </header>
      <p className="msg--refused__why">{message.bodyMd}</p>
    </article>
  );
}
