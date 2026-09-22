import type { PresenceState } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import {
  activeBotId,
  presenceFor,
  realChannels,
  totalPending,
  waitingCount,
  type AppState,
} from '../state/store.js';
import { bareChannelName } from '../lib/channel.js';
import { Coins, Gear, Hash, Inbox, Clock, Page, Plug, Plus } from './Icon.js';
import { BotSigil } from './Sigil.js';
import { WorkspaceSwitcher } from './WorkspaceSwitcher.js';
import { DaemonWhy } from './DaemonWhy.js';
import './rail.css';

const PRESENCE_LABEL: Record<PresenceState, string> = {
  idle: 'Idle',
  working: 'Working',
  needs_you: 'Needs you',
  stuck: 'Stuck',
};

export function PresencePip({
  state,
  title,
}: {
  state: PresenceState;
  title?: string;
}): JSX.Element {
  return (
    <span
      className={`pip pip--${state}`}
      title={title ?? PRESENCE_LABEL[state]}
      role="img"
      aria-label={PRESENCE_LABEL[state]}
    />
  );
}

function RailRow({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`rail-row${active ? ' is-active' : ''}`}
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
    >
      {children}
    </button>
  );
}

function statusLine(state: AppState): { text: string; tone: string } | null {
  switch (state.status) {
    case 'open':
      return null;
    case 'connecting':
      return { text: 'Connecting…', tone: 'wait' };
    case 'reconnecting':
      return { text: 'Reconnecting…', tone: 'wait' };
    case 'failed':
      return { text: 'Can’t reach the daemon', tone: 'bad' };
    default:
      return null;
  }
}

/**
 * The rail.
 *
 * `onNavigate` fires after anything that changes what the centre shows, so the
 * phone slide-over closes itself on the way out. On a desktop it is a no-op.
 */

/**
 * A section heading with the way to add to it on the same line.
 *
 * The button used to sit under the list, which put it in a different place
 * depending on how many bots you had and, past about eight, below the fold --
 * so the way to make the ninth was the one thing you had to scroll to find.
 * A header is a fixed target, and `+` next to a heading is the affordance
 * every list in every tool this sits beside already uses.
 *
 * The label lives in `title` and `aria-label` rather than next to the glyph,
 * because "New bot" spelled out beside every heading is twice the words for
 * the same meaning -- but a bare `+` with no accessible name is a button a
 * screen reader announces as nothing at all.
 */
function SectionHead({
  title,
  addLabel,
  onAdd,
}: {
  title: string;
  addLabel: string;
  onAdd: () => void;
}): JSX.Element {
  return (
    <div className="rail-section__head">
      <h2 className="rail-section__title">{title}</h2>
      <button type="button" className="rail-section__add" onClick={onAdd} title={addLabel} aria-label={addLabel}>
        <Plus size={14} />
      </button>
    </div>
  );
}

export function Rail({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const active = activeBotId(state);
  const pending = totalPending(state);
  const conn = statusLine(state);
  const channels = realChannels(state);
  const go = (fn: () => void) => (): void => {
    fn();
    onNavigate?.();
  };

  return (
    <nav className="rail" aria-label="Workspace">
      <header className="rail-head">
        {/* Both marks ship and CSS picks, so the right one is there on the
            first paint and no JavaScript is in the path. See rail.css. */}
        <span className="mark" aria-hidden="true">
          <img className="mark__dark" src="/brand/lobstack-mark-128.png" alt="" width={18} height={22} />
          <img className="mark__light" src="/brand/lobstack-mark-light-128.png" alt="" width={18} height={22} />
        </span>
        <span className="rail-head__name">{state.product?.displayName ?? ' '}</span>
        <kbd className="rail-head__key" title="Command palette">
          ⌘K
        </kbd>
      </header>

      {conn ? (
        <button
          type="button"
          className={`rail-conn rail-conn--${conn.tone}`}
          onClick={() => actions.transport.retry()}
        >
          <span className="rail-conn__dot" />
          {conn.text}
          <span className="rail-conn__cta">retry</span>
        </button>
      ) : null}

      {/*
        * The reason, not just the symptom.
        *
        * A daemon that came up, served this window, and then died left the
        * user with this line and nothing else -- while the shell was holding
        * the daemon's own output the whole time, read by exactly one screen
        * the app can never return to once it has booted. This is the way back
        * to it, folded shut so it costs nothing when nobody opens it.
        */}
      {state.status === 'failed' ? <DaemonWhy compact /> : null}

      <div className="rail-scroll">
        {/* Above Bots, because every list below it belongs to the workspace
            this names -- and to no other. */}
        <WorkspaceSwitcher onNavigate={onNavigate} />

        <section className="rail-section">
          <SectionHead
            title="Bots"
            addLabel="New bot"
            onAdd={go(() => actions.setView({ kind: 'first_bot' }))}
          />
          {state.bots.length === 0 ? (
            <button
              type="button"
              className="rail-empty rail-empty--btn"
              onClick={go(() => actions.setView({ kind: 'first_bot' }))}
            >
              No bots yet — add one.
            </button>
          ) : (
            state.bots.map((bot) => {
              const p = presenceFor(state, bot.id);
              const waiting = waitingCount(state, bot.id);
              return (
                <RailRow
                  key={bot.id}
                  active={active === bot.id && state.view.kind === 'thread'}
                  onClick={go(() => void actions.openBot(bot.id))}
                >
                  <BotSigil id={bot.id} name={bot.name} size={22} />
                  <span className="rail-row__name">{bot.name}</span>
                  <PresencePip
                    state={p.state}
                    title={`${PRESENCE_LABEL[p.state]}${
                      p.budgetPaused ? ' — paused, over budget' : ''
                    }`}
                  />
                  {waiting > 0 ? (
                    <span className="badge" title={`${waiting} waiting on you`}>
                      {waiting}
                    </span>
                  ) : null}
                </RailRow>
              );
            })
          )}
        </section>

        {/*
          * Always here, even with nothing in it.
          *
          * This section used to disappear when the workspace had no channels,
          * which made "you can have channels" a fact you could only learn by
          * already having one. Now that one can be made from here, an empty
          * list with a way out of it is the more useful state.
          */}
        <section className="rail-section">
          <SectionHead
            title="Channels"
            addLabel="New channel"
            onAdd={go(() => actions.setView({ kind: 'new_channel' }))}
          />
          {channels.length === 0 ? (
            <button
              type="button"
              className="rail-empty rail-empty--btn"
              onClick={go(() => actions.setView({ kind: 'new_channel' }))}
            >
              No channels yet — make one.
            </button>
          ) : (
            channels.map((channel) => (
              <RailRow
                key={channel.id}
                active={
                  (state.view.kind === 'thread' && state.thread?.channelId === channel.id) ||
                  (state.view.kind === 'channel' && state.view.channelId === channel.id)
                }
                onClick={go(() => void actions.openChannel(channel.id))}
              >
                <span className="rail-row__glyph">
                  <Hash />
                </span>
                <span className="rail-row__name">{bareChannelName(channel.name)}</span>
              </RailRow>
            ))
          )}
        </section>
      </div>

      <footer className="rail-foot">
        <RailRow
          active={state.view.kind === 'approvals'}
          onClick={go(() => actions.setView({ kind: 'approvals' }))}
        >
          <span className="rail-row__glyph">
            <Inbox />
          </span>
          <span className="rail-row__name">Approvals</span>
          {pending > 0 ? (
            <span className="badge" title={`${pending} pending`}>
              {pending}
            </span>
          ) : null}
        </RailRow>
        <RailRow
          active={state.view.kind === 'routines'}
          onClick={go(() => actions.setView({ kind: 'routines' }))}
        >
          <span className="rail-row__glyph">
            <Clock />
          </span>
          <span className="rail-row__name">Routines</span>
        </RailRow>
        <RailRow
          active={state.view.kind === 'connectors'}
          onClick={go(() => actions.setView({ kind: 'connectors' }))}
        >
          <span className="rail-row__glyph">
            <Plug />
          </span>
          <span className="rail-row__name">Connectors</span>
        </RailRow>
        <RailRow
          active={state.view.kind === 'repos'}
          onClick={go(() => actions.setView({ kind: 'repos' }))}
        >
          <span className="rail-row__glyph">
            <Page />
          </span>
          <span className="rail-row__name">Repositories</span>
        </RailRow>
        <RailRow
          active={state.view.kind === 'skills'}
          onClick={go(() => actions.setView({ kind: 'skills' }))}
        >
          <span className="rail-row__glyph">
            <Page />
          </span>
          <span className="rail-row__name">Skills</span>
        </RailRow>
        <RailRow
          active={state.view.kind === 'spend'}
          onClick={go(() => actions.setView({ kind: 'spend' }))}
        >
          <span className="rail-row__glyph">
            <Coins />
          </span>
          <span className="rail-row__name">Spend</span>
        </RailRow>
        <RailRow
          active={state.view.kind === 'settings'}
          onClick={go(() => actions.setView({ kind: 'settings' }))}
        >
          <span className="rail-row__glyph">
            <Gear />
          </span>
          <span className="rail-row__name">Settings</span>
        </RailRow>
      </footer>
    </nav>
  );
}
