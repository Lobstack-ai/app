import { useState } from 'react';
import type { Id, Message, Relay, RelayStep } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { orbForRun } from '../lib/liveRuns.js';
import { BotSigil } from './Sigil.js';
import { LiveOrb } from './LiveOrb.js';
import { Spinner } from './Icon.js';
import './relay.css';
import { scrollMotion } from '../lib/presence.js';

/*
 * A relay, under the message that set it going: several agents named in one
 * message, taking turns (server relay.ts).
 *
 * The queue is the point. Before relays, two agents named together both
 * started, and the only sign of the order work was meant to happen in was the
 * person's own sentence. Now the thread says who is working, who is next and
 * what each one is doing, and when a step does not finish it says so here,
 * where the decision belongs: carry on without it, try it again, or stop.
 */

const HEAD: Record<Relay['state'], string> = {
  running: 'Taking turns',
  held: 'Paused: needs you',
  done: 'Done',
  stopped: 'Stopped',
};

function stepWord(step: RelayStep, index: number, relay: Relay): string {
  switch (step.status) {
    case 'working':
      return 'Working';
    case 'done':
      return 'Done';
    case 'failed':
      return 'Didn’t finish';
    case 'asked':
      return 'Asked you';
    case 'skipped':
      return 'Skipped';
    case 'waiting':
    default: {
      if (relay.state !== 'running') return 'Waiting';
      const firstWaiting = relay.steps.findIndex((s) => s.status === 'waiting');
      return firstWaiting === index ? 'Up next' : 'Waiting';
    }
  }
}

function stepTone(step: RelayStep): string {
  if (step.status === 'done') return 'chip--ok';
  if (step.status === 'failed') return 'chip--bad';
  if (step.status === 'asked') return 'chip--wait';
  return '';
}

/** Bring a reply into view, the way a link to it would. */
function showReply(messageId: Id | null): void {
  if (!messageId) return;
  const el = document.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
  el?.scrollIntoView({ behavior: scrollMotion(), block: 'start' });
}

export function RelayStrip({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState<'next' | 'retry' | 'stop' | null>(null);
  const relay = message.relay;
  if (!relay || relay.steps.length < 2) return null;

  const name = (id: Id): string => botById(state, id)?.name ?? 'An agent';
  const failedAt = relay.steps.findIndex((s) => s.status === 'failed');
  const failed = failedAt >= 0 ? relay.steps[failedAt] : undefined;
  const asked = relay.steps.find((s) => s.status === 'asked');
  const next = relay.steps.find((s) => s.status === 'waiting');
  const live = relay.state === 'running' || relay.state === 'held';

  const act = (kind: 'next' | 'retry' | 'stop'): void => {
    setBusy(kind);
    const call =
      kind === 'stop'
        ? actions.ask('relay.stop', { messageId: message.id })
        : actions.ask('relay.continue', { messageId: message.id, ...(kind === 'retry' ? { retry: true } : {}) });
    void call
      .then((out) => {
        if (out) actions.store.handle('message.updated', { message: out });
      })
      .finally(() => setBusy(null));
  };

  return (
    <section className={`relay relay--${relay.state}`} aria-label="Agents taking turns">
      <header className="relay__head">
        <span className="relay__title">{HEAD[relay.state]}</span>
        <span className="relay__how">
          {relay.plannedBy === 'model' && relay.why ? relay.why : `${relay.steps.length} agents, one after another`}
        </span>
        {live ? (
          <button
            type="button"
            className="relay__stop"
            onClick={() => act('stop')}
            disabled={busy !== null}
            title="Stop the agent working now; the rest never start"
          >
            {busy === 'stop' ? <Spinner /> : null}
            Stop
          </button>
        ) : null}
      </header>

      <ol className="relay__steps">
        {relay.steps.map((step, i) => {
          const run = step.runId ? state.runs.find((r) => r.id === step.runId) : undefined;
          const orb = step.status === 'working' ? orbForRun(run) : null;
          const clickable = Boolean(step.messageId);
          const body = (
            <>
              <span className="relay__n" aria-hidden="true">
                {i + 1}
              </span>
              <BotSigil id={step.botId} name={name(step.botId)} size={18} />
              <span className="relay__who">{name(step.botId)}</span>
              <span className="relay__part">{step.part}</span>
              <span className={`chip relay__status ${stepTone(step)}`}>
                {orb ? <LiveOrb state={orb} size={10} seedId={step.runId ?? undefined} /> : null}
                {stepWord(step, i, relay)}
              </span>
            </>
          );
          return (
            <li key={`${step.botId}-${i}`} className={`relay__step is-${step.status}`}>
              {clickable ? (
                <button
                  type="button"
                  className="relay__row"
                  onClick={() => showReply(step.messageId)}
                  title={`Go to ${name(step.botId)}’s reply`}
                >
                  {body}
                </button>
              ) : (
                <span className="relay__row">{body}</span>
              )}
              {step.status === 'failed' && step.error ? <p className="relay__why">{step.error}</p> : null}
            </li>
          );
        })}
      </ol>

      {relay.state === 'held' ? (
        <footer className="relay__held">
          <p className="relay__held-text">
            {failed
              ? next
                ? `${name(failed.botId)} didn’t finish, so ${name(next.botId)} hasn’t started.`
                : `${name(failed.botId)} didn’t finish.`
              : asked && next
                ? `${name(asked.botId)} asked you something. Answer it in this conversation, then start ${name(next.botId)}.`
                : next
                  ? `${name(next.botId)} is waiting to start.`
                  : 'Nothing is left to run.'}
          </p>
          <div className="relay__actions">
            {failed ? (
              <button type="button" className="btn btn--sm" onClick={() => act('retry')} disabled={busy !== null}>
                {busy === 'retry' ? <Spinner /> : null}
                Try {name(failed.botId)} again
              </button>
            ) : null}
            {next ? (
              <button
                type="button"
                className={`btn btn--sm${failed ? '' : ' btn--primary'}`}
                onClick={() => act('next')}
                disabled={busy !== null}
              >
                {busy === 'next' ? <Spinner /> : null}
                {failed ? `Start ${name(next.botId)} anyway` : `Start ${name(next.botId)}`}
              </button>
            ) : null}
          </div>
        </footer>
      ) : null}
    </section>
  );
}

/**
 * "Step 2 of 2 · after Prospecting" on a reply that is one turn of a relay, so
 * a reader scrolling the thread knows this reply was built on the one above.
 */
export function relayPlaceOf(parent: Message | undefined, messageId: Id): { index: number; total: number; after: Id | null } | null {
  const relay = parent?.relay;
  if (!relay) return null;
  const index = relay.steps.findIndex((s) => s.messageId === messageId);
  if (index < 0) return null;
  return { index, total: relay.steps.length, after: index > 0 ? relay.steps[index - 1]!.botId : null };
}
