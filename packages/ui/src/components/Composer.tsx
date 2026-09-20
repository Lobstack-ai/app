import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bot, Channel } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, channelById, presenceFor } from '../state/store.js';
import { displayChannelName } from '../lib/channel.js';
import { BotSigil } from './Sigil.js';
import { ArrowUp } from './Icon.js';
import './composer.css';

const LINE_HEIGHT = 25;
const MAX_LINES = 6;

/** Why the composer is off, in the user's terms, or null when it is on. */
function blockedReason(
  status: string,
  bot: Bot | undefined,
  paused: boolean,
): string | null {
  if (status === 'failed') return 'The daemon is not reachable. Nothing will send until it is back.';
  if (status !== 'open') return 'Reconnecting to the daemon. Your message will send once it is back.';
  if (paused && bot) {
    return `${bot.name} is paused: it has spent its monthly budget. Raise the budget in its profile to continue.`;
  }
  return null;
}

export function Composer(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [mention, setMention] = useState<{ query: string; index: number } | null>(null);

  const thread = state.thread;
  const channel: Channel | undefined = channelById(state, thread?.channelId);
  const bot = botById(state, thread?.botId);
  const paused = bot ? presenceFor(state, bot.id).budgetPaused : false;
  const blocked = blockedReason(state.status, bot, paused);
  const isChannel = channel?.kind === 'channel';

  const candidates = useMemo<Bot[]>(() => {
    if (!isChannel || !channel) return [];
    const q = (mention?.query ?? '').toLowerCase();
    return channel.memberBotIds
      .map((id) => state.bots.find((b) => b.id === id))
      .filter((b): b is Bot => Boolean(b))
      .filter((b) => b.name.toLowerCase().includes(q));
  }, [isChannel, channel, mention?.query, state.bots]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, LINE_HEIGHT * MAX_LINES + 18)}px`;
  }, [text]);

  const onChange = (value: string, caret: number): void => {
    setText(value);
    if (!isChannel) {
      setMention(null);
      return;
    }
    const before = value.slice(0, caret);
    const m = /(^|\s)@([\w-]*)$/.exec(before);
    setMention(m ? { query: m[2] ?? '', index: 0 } : null);
  };

  const pick = (chosen: Bot): void => {
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@[\w-]*$/, `@${chosen.name} `);
    const next = before + text.slice(caret);
    setText(next);
    setMention(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  };

  const submit = (): void => {
    const body = text.trim();
    if (!body) return;
    /*
     * In a channel a leading @mention names who answers; elsewhere the thread's
     * own bot does. Routing itself is the daemon's business — the server
     * re-resolves every mention in the text against channel membership
     * (`rpc.ts` message.send), so this is a hint, never the decision, and a
     * message naming two bots still reaches both.
     *
     * THE NAME IS LOOKED UP AMONG THE CHANNEL'S MEMBERS, NOT AMONG ALL BOTS.
     *
     * It used to search `state.bots`, which is every bot in the workspace. So
     * "@Ana take a look" in a channel Ana is not in resolved to Ana's id and
     * sent it as the explicit target — and the server, which checks membership
     * on that field, rejected the whole message with BAD_REQUEST. Typing a
     * real teammate's name lost what you had written. Resolving against
     * members leaves the mention as ordinary text, which is what it is.
     */
    let targetBotId: string | undefined;
    if (isChannel && channel) {
      const m = /^@([\w-]+(?: [\w-]+)*)/.exec(body);
      const wanted = (m?.[1] ?? '').toLowerCase();
      const named = wanted
        ? channel.memberBotIds
            .map((id) => state.bots.find((b) => b.id === id))
            .filter((b): b is Bot => Boolean(b))
            .find((b) => b.name.toLowerCase() === wanted)
        : undefined;
      if (named) targetBotId = named.id;
    }
    void actions.send(body, targetBotId);
    setText('');
    setMention(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (mention && candidates.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setMention({
          query: mention.query,
          index: (mention.index + delta + candidates.length) % candidates.length,
        });
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        const chosen = candidates[mention.index];
        if (chosen) {
          e.preventDefault();
          pick(chosen);
          return;
        }
      }
      if (e.key === 'Escape') {
        setMention(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const placeholder = isChannel
    ? `Message ${channel ? displayChannelName(channel.name) : 'the channel'} — @ to pick a bot`
    : `Message ${bot?.name ?? 'this bot'}`;

  return (
    <div className="composer">
      {mention && candidates.length > 0 ? (
        <ul className="mentions" role="listbox" aria-label="Bots in this channel">
          {candidates.map((candidate, i) => (
            <li key={candidate.id}>
              <button
                type="button"
                role="option"
                aria-selected={i === mention.index}
                className={`mentions__row${i === mention.index ? ' is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(candidate);
                }}
              >
                <BotSigil id={candidate.id} name={candidate.name} size={24} />
                <span className="mentions__name">{candidate.name}</span>
                <span className="mentions__role">{candidate.role}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className={`composer__box${blocked ? ' is-blocked' : ''}`}>
        <textarea
          ref={ref}
          className="composer__input"
          rows={1}
          value={text}
          disabled={Boolean(blocked)}
          placeholder={blocked ? 'Sending is paused' : placeholder}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
          aria-label="Message"
        />
        {/* Quiet until there is something to send, and never in the way of
            the text: it sits inside the box, at the bottom right. */}
        <button
          type="button"
          className="composer__send"
          aria-label="Send message"
          disabled={Boolean(blocked) || text.trim() === ''}
          onClick={submit}
        >
          <ArrowUp size={16} />
        </button>
      </div>

      <p className="composer__hint">
        <kbd>Enter</kbd> to send, <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
      </p>

      {blocked ? <p className="composer__blocked">{blocked}</p> : null}
    </div>
  );
}
