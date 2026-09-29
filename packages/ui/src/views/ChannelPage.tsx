import { useEffect, useState } from 'react';
import type { Channel, Id, Thread } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, channelMembers } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { displayChannelName } from '../lib/channel.js';
import { formatRelative } from '../lib/format.js';
import { BotSigil } from '../components/Sigil.js';
import { Plus, Speech, Hash } from '../components/Icon.js';
import { EmptyState } from '../components/EmptyState.js';
import { SkeletonRows } from '../components/Skeleton.js';
import './views.css';

/**
 * A channel's own page.
 *
 * It exists because `openChannel` opens the most recently active thread and
 * nothing else: every earlier conversation in a channel was unreachable, with
 * no list anywhere in the app that named one. `thread.list` was already in the
 * protocol -- nothing here needed a new method, only a screen.
 *
 * The threads are not held in the store. They are read when this page opens
 * and thrown away when it closes: the store keeps the one open thread and its
 * messages, and a second, staler list of thread rows to keep in step with
 * `thread.updated` would be a cache nobody asked for.
 */
function Threads({ channel }: { channel: Channel }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    void actions.threadsIn(channel.id).then((list) => {
      if (!live) return;
      setThreads(list);
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [actions, channel.id]);

  if (loading) return <SkeletonRows rows={3} lead="none" ruled label="Reading threads" />;

  if (!threads || threads.length === 0) {
    return (
      <EmptyState
        tight
        glyph={<Hash />}
        title="Nothing has been said here yet."
        note={
          <>
            Start a thread and address a bot in it with an <strong>@</strong> — or let the one it
            opens with answer.
          </>
        }
      />
    );
  }

  return (
    <ul className="thr-list">
      {threads.map((thread) => {
        const bot = botById(state, thread.botId);
        const open = state.thread?.id === thread.id;
        return (
          <li key={thread.id} className={`thr${open ? ' is-open' : ''}`}>
            <button
              type="button"
              className="thr__name"
              onClick={() => void actions.openThread(thread.id)}
            >
              <span className="thr__glyph">
                <Speech />
              </span>
              {thread.title.trim() || 'New thread'}
            </button>
            <span className="thr__bot" style={botHueStyle(thread.botId)}>
              <BotSigil id={thread.botId} name={bot?.name} size={20} />
              {bot?.name ?? 'Unknown'}
            </span>
            <span className="thr__when">{`Active ${formatRelative(thread.lastActiveAt)}`}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function ChannelPage({ channelId }: { channelId: Id }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const channel = state.channels.find((c) => c.id === channelId);

  if (!channel) {
    return (
      <div className="centre__empty">
        <p>That channel is gone.</p>
      </div>
    );
  }

  const members = channelMembers(state, channel);
  const first = members[0];

  return (
    <div className="page">
      <header className="page__head page__head--action">
        <div>
          <h1 className="page__title">{displayChannelName(channel.name)}</h1>
          {/*
            * The member list is the headline, not a detail.
            *
            * Who is in a channel is what decides who can be reached in it: the
            * daemon resolves an `@mention` only against this list, and a bot
            * that is not in it cannot be addressed or handed work here at all.
            */}
          <p className="page__sub">
            {members.length === 0
              ? 'Nobody is in this channel, so nothing said here can reach a bot. Add one.'
              : `${members.map((b) => b.name).join(', ')} can be reached here with an ` +
                '@mention. No other bot can.'}
          </p>
        </div>
        <div className="row-gap chan__actions">
          <button
            type="button"
            className="btn"
            onClick={() => actions.setDrawer({ kind: 'channel', channelId: channel.id })}
          >
            Members
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!first}
            title={first ? undefined : 'Add a bot to this channel first.'}
            onClick={() => {
              if (first) void actions.startThread(channel.id, first.id);
            }}
          >
            <Plus />
            New thread
          </button>
        </div>
      </header>

      <div className="page__body">
        <section className="block">
          <div className="block__bar">
            <h2 className="sect-title block__title">Threads</h2>
          </div>
          <Threads channel={channel} />
        </section>
      </div>
    </div>
  );
}
