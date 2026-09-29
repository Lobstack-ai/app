import { useEffect, useMemo, useState } from 'react';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor, waitingCount } from '../state/store.js';
import { displayChannelName } from '../lib/channel.js';
import { PresencePip } from './Rail.js';
import { BotSigil } from './Sigil.js';
import { Hash, Search } from './Icon.js';
import { usePresence } from '../lib/presence.js';
import './palette.css';

interface Entry {
  id: string;
  label: string;
  hint: string;
  run: () => void;
  glyph: JSX.Element;
  badge?: number;
}

/** Cmd/Ctrl+K. Bots first, then channels, then the other views. */
export function CommandPalette(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (state.paletteOpen) {
      setQuery('');
      setIndex(0);
    }
  }, [state.paletteOpen]);

  const entries = useMemo<Entry[]>(() => {
    const list: Entry[] = [];
    for (const bot of state.bots) {
      const waiting = waitingCount(state, bot.id);
      list.push({
        id: bot.id,
        label: bot.name,
        hint: bot.role,
        glyph: <BotSigil id={bot.id} name={bot.name} size={24} />,
        ...(waiting > 0 ? { badge: waiting } : {}),
        run: () => void actions.openBot(bot.id),
      });
    }
    for (const channel of state.channels.filter((c) => c.kind === 'channel')) {
      list.push({
        id: channel.id,
        label: displayChannelName(channel.name),
        hint: `${channel.memberBotIds.length} bots`,
        glyph: (
          <span className="palette__glyph">
            <Hash />
          </span>
        ),
        run: () => void actions.openChannel(channel.id),
      });
    }
    const views: Array<[string, string, () => void]> = [
      ['Home', 'What is running and what needs you', () => actions.setView({ kind: 'home' })],
      ['Library', 'Every document your bots have written', () => actions.setView({ kind: 'library' })],
      ['Approvals', 'Everything waiting on you', () => actions.setView({ kind: 'approvals' })],
      ['Routines', 'Scheduled work', () => actions.setView({ kind: 'routines' })],
      ['Connectors', 'Tools your bots can reach', () => actions.setView({ kind: 'connectors' })],
      /* Skills was a real view with no way to reach it from here, which only
         showed up when the rail's bottom menu learned to fold: this list is the
         keyboard route to anything behind that fold, so a destination missing
         from it is now a destination with no keyboard route at all. */
      ['Skills', 'What your bots have been taught', () => actions.setView({ kind: 'skills' })],
      ['Spend', 'Month to date', () => actions.setView({ kind: 'spend' })],
      ['Settings', 'Workspace and engine', () => actions.setView({ kind: 'settings' })],
      ['New channel', 'A room for several bots', () => actions.setView({ kind: 'new_channel' })],
    ];
    for (const [label, hint, run] of views) {
      list.push({
        id: `view-${label}`,
        label,
        hint,
        glyph: (
          <span className="palette__glyph">
            <Search />
          </span>
        ),
        run,
      });
    }
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (e) => e.label.toLowerCase().includes(q) || e.hint.toLowerCase().includes(q),
    );
  }, [state, query, actions]);

  const presence = usePresence(state.paletteOpen);
  if (!presence.mounted) return null;

  const choose = (i: number): void => {
    const entry = entries[i];
    if (!entry) return;
    entry.run();
    actions.store.setPalette(false);
  };

  return (
    <>
      <div
        className="palette__scrim"
        data-state={presence.state}
        onClick={() => actions.store.setPalette(false)}
        aria-hidden="true"
      />
      <div
        className="palette"
        role="dialog"
        aria-label="Go to"
        data-state={presence.state}
        onAnimationEnd={presence.onAnimationEnd}
      >
        <div className="palette__field">
          <Search />
          <input
            autoFocus
            className="palette__input"
            placeholder="Go to a bot, a channel, a view…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setIndex((i) => (i + 1) % Math.max(entries.length, 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setIndex((i) => (i - 1 + entries.length) % Math.max(entries.length, 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(index);
              } else if (e.key === 'Escape') {
                actions.store.setPalette(false);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette__list">
          {entries.length === 0 ? <li className="palette__empty">Nothing matches.</li> : null}
          {entries.map((entry, i) => (
            <li key={entry.id}>
              <button
                type="button"
                className={`palette__row${i === index ? ' is-active' : ''}`}
                onMouseEnter={() => setIndex(i)}
                onClick={() => choose(i)}
              >
                {entry.glyph}
                <span className="palette__label">{entry.label}</span>
                <span className="palette__hint">{entry.hint}</span>
                {state.bots.some((b) => b.id === entry.id) ? (
                  <PresencePip state={presenceFor(state, entry.id).state} />
                ) : null}
                {entry.badge ? <span className="badge">{entry.badge}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
