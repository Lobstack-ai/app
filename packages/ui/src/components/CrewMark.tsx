import type { Bot } from '@harness/core';
import { useAppState } from '../state/app.js';
import { presenceFor } from '../state/store.js';
import { lobForPresence } from '../lib/liveRuns.js';
import { BotSigil } from './Sigil.js';

/**
 * A team's mark: its members' Lob faces side by side, each in its live state
 * (working, waiting on you, stuck). Not an avatar stack with online dots: the
 * faces themselves say who is busy and who is looking up at you.
 */
export function CrewMark({ members, size = 28, max = 5 }: { members: Bot[]; size?: number; max?: number }): JSX.Element {
  const state = useAppState();
  const shown = members.slice(0, max);
  const more = members.length - shown.length;
  return (
    <span className="crew-mark" style={{ ['--crew-size' as string]: `${size}px` }}>
      {shown.map((bot) => (
        <BotSigil key={bot.id} id={bot.id} name={bot.name} size={size} state={lobForPresence(presenceFor(state, bot.id))} className="sigil--told" />
      ))}
      {more > 0 ? <span className="crew-mark__more">+{more}</span> : null}
    </span>
  );
}
