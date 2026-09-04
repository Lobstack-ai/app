import { useMemo } from 'react';
import type { Bot, Id } from '@harness/core';
import { useAppState, useMessage } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatClock } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { Avatar } from './Rail.js';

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
    return (
      <article className="msg msg--system">
        <span className="msg--system__text">{message.bodyMd}</span>
      </article>
    );
  }

  const human = message.authorKind === 'human';
  const bot: Bot | undefined = human ? undefined : botById(state, message.authorId);
  const handoff = botById(state, message.handoffFromBotId);

  return (
    <article className={`msg ${human ? 'msg--human' : 'msg--bot'}`}>
      <header className="msg__head">
        {human ? null : <Avatar label={bot?.avatar ?? '??'} size={24} id={bot?.id} />}
        <span className="msg__author">{human ? 'You' : (bot?.name ?? 'Bot')}</span>
        {handoff ? <span className="chip">via {handoff.name}</span> : null}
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
