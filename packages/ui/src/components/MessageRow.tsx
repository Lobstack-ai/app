import { useMemo } from 'react';
import type { Bot, Id } from '@harness/core';
import { useAppState, useMessage } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatClock } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { Avatar } from './Rail.js';

/**
 * One row in the thread.
 *
 * It subscribes to its own message and nothing else, which is the point: while
 * a run streams, this component re-renders and its forty siblings do not.
 *
 * Human and bot turns share one grid -- gutter, author, time, body -- because a
 * thread that alternates between a right-aligned bubble and a left-aligned
 * block is a chat app. This is a log: one column, one rhythm, and the speaker
 * is named rather than implied by which side of the page they landed on.
 */
export function MessageRow({ id }: { id: Id }): JSX.Element | null {
  const state = useAppState();
  const message = useMessage(id);
  const html = useMemo(() => renderMarkdown(message?.bodyMd ?? ''), [message?.bodyMd]);

  if (!message) return null;

  if (message.authorKind === 'system') {
    return (
      <article className="msg msg--system">
        <span className="msg--system__tag">system</span>
        <span className="msg--system__text">{message.bodyMd}</span>
      </article>
    );
  }

  const human = message.authorKind === 'human';
  const bot: Bot | undefined = human ? undefined : botById(state, message.authorId);
  const handoff = botById(state, message.handoffFromBotId);

  return (
    <article className={`msg ${human ? 'msg--human' : 'msg--bot'}`}>
      <div className="msg__gutter">
        {human ? (
          <span className="msg__you" aria-hidden="true">
            ›
          </span>
        ) : (
          <Avatar label={bot?.avatar ?? '??'} size={20} />
        )}
      </div>
      <div className="msg__main">
        <header className="msg__head">
          <span className="msg__author">{human ? 'You' : (bot?.name ?? 'Bot')}</span>
          <time className="msg__time" dateTime={message.createdAt}>
            {formatClock(message.createdAt)}
          </time>
          {handoff ? <span className="chip">via {handoff.name}</span> : null}
        </header>
        {message.bodyMd ? (
          <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="msg__thinking">
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
            working
          </p>
        )}
      </div>
    </article>
  );
}
