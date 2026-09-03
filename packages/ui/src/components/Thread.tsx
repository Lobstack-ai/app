import { useEffect, useRef, useState } from 'react';
import type { Approval, Run } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, channelById } from '../state/store.js';
import { ApprovalCard } from './ApprovalCard.js';
import { Composer } from './Composer.js';
import { MessageRow } from './MessageRow.js';
import { RunCard } from './RunCard.js';
import { Avatar } from './Rail.js';
import { Bookmark } from './Icon.js';
import './thread.css';

function SaveAsRoutine({ threadId, title }: { threadId: string; title: string }): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(title);

  if (!open) {
    return (
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        <Bookmark />
        Save as routine
      </button>
    );
  }
  return (
    <div className="save-routine">
      <input
        className="field"
        value={name}
        autoFocus
        aria-label="Routine name"
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (e.key === 'Enter' && name.trim()) {
            void actions.saveRoutineFromThread(threadId, name.trim());
            setOpen(false);
          }
        }}
      />
      <button
        type="button"
        className="btn btn--primary"
        disabled={!name.trim()}
        onClick={() => {
          void actions.saveRoutineFromThread(threadId, name.trim());
          setOpen(false);
        }}
      >
        Save
      </button>
      <button type="button" className="btn btn--quiet" onClick={() => setOpen(false)}>
        Cancel
      </button>
    </div>
  );
}

export function ThreadView(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bottom = useRef<HTMLDivElement>(null);
  const thread = state.thread;

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [state.messageIds.length, thread?.id]);

  if (!thread) {
    return (
      <div className="centre__empty">
        <p>{state.threadLoading ? 'Opening…' : 'Pick a bot on the left to start.'}</p>
      </div>
    );
  }

  const bot = botById(state, thread.botId);
  const channel = channelById(state, thread.channelId);
  // The daemon titles a thread from its first exchange, so a fresh one has no
  // title at all until then. An empty <h1> reads as a broken header.
  const title = thread.title.trim();
  const runByMessage = new Map<string, Run>();
  for (const run of state.runs) runByMessage.set(run.messageId, run);

  const approvalsForRun = (runId: string): Approval[] =>
    state.threadApprovals
      .filter((a) => a.runId === runId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  return (
    <>
      <header className="thread-head">
        <div className="thread-head__main">
          <h1 className={`thread-head__title${title ? '' : ' thread-head__title--untitled'}`}>
            {title || 'New thread'}
          </h1>
          <div className="thread-head__meta">
            {bot ? (
              <button
                type="button"
                className="thread-head__bot"
                onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id })}
                title="Open bot profile"
              >
                <Avatar label={bot.avatar} size={18} />
                {bot.name}
              </button>
            ) : null}
            {channel && channel.kind === 'channel' ? (
              <span className="thread-head__channel">in {channel.name}</span>
            ) : null}
          </div>
        </div>
        {/* Keyed: the name field seeds from the thread's title, and a title
            that arrives later (or a switch to another thread) must reseed it. */}
        <SaveAsRoutine key={`${thread.id}:${title}`} threadId={thread.id} title={title} />
      </header>

      <div className="thread-scroll">
        <div className="thread-list">
          {state.messageIds.map((id) => {
            const run = runByMessage.get(id);
            return (
              <div className="thread-block" key={id}>
                <MessageRow id={id} />
                {run ? <RunCard run={run} /> : null}
                {run
                  ? approvalsForRun(run.id).map((approval) => (
                      <ApprovalCard key={approval.id} approval={approval} />
                    ))
                  : null}
              </div>
            );
          })}
          <div ref={bottom} />
        </div>
      </div>

      <Composer />
    </>
  );
}
