import type { PresenceState } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import {
  activeBotId,
  presenceFor,
  totalPending,
  waitingCount,
  type AppState,
} from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { Coins, Gear, Hash, Inbox, Clock, Plug, Plus } from './Icon.js';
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

/**
 * A bot's monogram.
 *
 * Pass `id` and the avatar takes that bot's identity hue, which is the same
 * hue it has in the thread, in the inbox and on its spend row. Without an id
 * -- a placeholder, a bot that has not been created yet -- it falls back to
 * the neutral surface it always had.
 */
export function Avatar({
  label,
  size = 24,
  muted = false,
  id,
}: {
  label: string;
  size?: number;
  muted?: boolean;
  id?: string | null;
}): JSX.Element {
  const text = label.trim().slice(0, 2) || '?';
  return (
    <span
      className={`avatar${muted ? ' avatar--muted' : ''}${id ? ' avatar--hue' : ''}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.42),
        ...(id ? botHueStyle(id) : null),
      }}
      aria-hidden="true"
    >
      {text}
    </span>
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
export function Rail({ onNavigate }: { onNavigate?: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const active = activeBotId(state);
  const pending = totalPending(state);
  const conn = statusLine(state);
  const initial = (state.product?.shortName ?? state.product?.displayName ?? '?')
    .trim()
    .charAt(0)
    .toUpperCase();
  const channels = state.channels.filter((c) => c.kind === 'channel');
  const go = (fn: () => void) => (): void => {
    fn();
    onNavigate?.();
  };

  return (
    <nav className="rail" aria-label="Workspace">
      <header className="rail-head">
        {/* Where a logo will go. Until branding lands, the initial and nothing else. */}
        <span className="mark" aria-hidden="true">
          {initial}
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

      <div className="rail-scroll">
        <section className="rail-section">
          <h2 className="rail-section__title">Bots</h2>
          {state.bots.length === 0 ? (
            <p className="rail-empty">No bots yet.</p>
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
                  <Avatar label={bot.avatar} size={22} id={bot.id} />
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
          <button
            type="button"
            className="rail-add"
            onClick={go(() => actions.setView({ kind: 'first_bot' }))}
          >
            <Plus size={14} />
            New bot
          </button>
        </section>

        {channels.length > 0 ? (
          <section className="rail-section">
            <h2 className="rail-section__title">Channels</h2>
            {channels.map((channel) => (
              <RailRow
                key={channel.id}
                active={state.thread?.channelId === channel.id && state.view.kind === 'thread'}
                onClick={go(() => void actions.openChannel(channel.id))}
              >
                <span className="rail-row__glyph">
                  <Hash />
                </span>
                <span className="rail-row__name">{channel.name.replace(/^#/, '')}</span>
              </RailRow>
            ))}
          </section>
        ) : null}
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
