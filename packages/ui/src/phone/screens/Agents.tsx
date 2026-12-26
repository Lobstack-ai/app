import { astacProgram, botRuntime, type Bot, type PresenceState } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { presenceFor } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { RuntimeMark } from '../../components/RuntimeList.js';
import { runtimeOf } from '../hooks.js';
import type { LobState } from '../../components/avatars.js';
import { Group, Row, TitleHeader } from '../parts.js';
import { go } from '../router.js';

/**
 * Agents: everyone on the team and what each is doing, from presence -- the
 * same live state the desktop's sidebar reads. Lobstack's own agents first, as
 * Lob; outside agents (on Claude, Codex, Hermes...) below, each with its
 * company's own mark (RuntimeMark), on the person's own plans.
 *
 * View only: agents are made and changed on the computer (the Phase 2 spec,
 * §1.1). Tapping one opens its conversation.
 */

const WORD: Record<PresenceState, string> = {
  needs_you: 'Needs you',
  working: 'Working',
  stuck: 'Can’t work',
  idle: 'Idle',
};

const LOB: Record<PresenceState, LobState | null> = {
  needs_you: 'waiting',
  working: 'working',
  stuck: 'stuck',
  idle: null,
};

export function AgentsScreen(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const live = state.bots.filter((b) => !b.archived);
  const ours = live.filter((b) => !botRuntime(b) || astacProgram(botRuntime(b)));
  const outside = live.filter((b) => botRuntime(b) && !astacProgram(botRuntime(b)));

  const open = async (bot: Bot): Promise<void> => {
    await actions.openBot(bot.id);
    const thread = actions.store.getSnapshot().thread;
    if (thread) go({ name: 'thread', id: thread.id });
  };

  return (
    <>
      <TitleHeader title="Agents" />
      <ul className="ph-agents" aria-label="Your agents">
        {ours.map((bot) => {
          const p = presenceFor(state, bot.id).state;
          return (
            <li key={bot.id}>
              <button type="button" className="ph-card ph-card--link ph-agent" onClick={() => void open(bot)}>
                <BotSigil id={bot.id} name={bot.name} size={56} state={LOB[p]} />
                <span className="ph-agent__name">{bot.name}</span>
                <span className={`ph-agent__state is-${p}`}>{WORD[p]}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {outside.length > 0 ? (
        <section className="ph-stack" aria-labelledby="outside">
          <h2 className="ph-section ph-section--quiet" id="outside">
            Outside agents · on your own plans
          </h2>
          <Group label="Outside agents">
            {outside.map((bot) => (
              <Row
                key={bot.id}
                lead={<RuntimeMark mark={runtimeOf(state, bot.id).mark} size={36} />}
                title={bot.name}
                trail={WORD[presenceFor(state, bot.id).state]}
                onPress={() => void open(bot)}
              />
            ))}
          </Group>
        </section>
      ) : null}
    </>
  );
}
