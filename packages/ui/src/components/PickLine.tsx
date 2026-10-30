import { joinNames, type Bot, type Message } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, channelById } from '../state/store.js';
import { OverflowMenu, type MenuItem } from './Menu.js';
import { Tooltip } from './Tooltip.js';

/*
 * Who is answering, under a person's message in a channel that picked
 * (agent channels, step 1): "Ledger is taking this · Switch".
 *
 * Nobody was named, so the person did not choose who answers; this line is
 * how they find out, and Switch is how they change it without retyping the
 * message. Quiet on purpose: most picks are right, and a line that shouted
 * would make every message look like a question about routing.
 *
 * Switch is offered on the latest message from the person only, which is the
 * one rule `message.reassign` enforces. An earlier message has been talked
 * past, and the line there just says who took it. Nor on a message that was
 * handed off as a job (`intent: 'delegate'`): reassign refuses those, and the
 * job's own card is where it is changed.
 *
 * A <div>, not a <p>: the Switch menu's popover is block content, and a <div>
 * inside a <p> is invalid nesting React warns about.
 */
export function PickLine({ message }: { message: Message }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const picked = message.route?.picked;
  if (!picked) return null;
  const bot = botById(state, picked.botId);
  const thread = state.thread;
  const channel = thread ? channelById(state, thread.channelId) : undefined;

  let latest = true;
  for (let i = state.messageIds.length - 1; i >= 0; i -= 1) {
    const m = actions.store.getMessage(state.messageIds[i]!);
    if (m?.authorKind !== 'human') continue;
    latest = m.id === message.id;
    break;
  }
  const others = (channel?.memberBotIds ?? [])
    .filter((id) => id !== picked.botId)
    .map((id) => botById(state, id))
    .filter((b): b is Bot => Boolean(b) && !b!.archived);

  const switchTo = (botId: string): void =>
    void actions.ask('message.reassign', { messageId: message.id, botId }).then((out) => {
      if (!out) return;
      actions.store.handle('message.updated', { message: out.message });
      if (out.botMessage) actions.store.handle('message.created', { message: out.botMessage });
    });
  const items: MenuItem[] = message.route?.intent === 'delegate' ? [] : others.map((b) => ({ label: b.name, onSelect: () => switchTo(b.id) }));
  const name = bot?.name ?? 'An agent';
  /* The pick said several, together (step 2): the lead takes it with them. */
  const withThem = picked.together
    ? (picked.agents ?? []).filter((id) => id !== picked.botId).map((id) => botById(state, id)?.name).filter((n): n is string => Boolean(n))
    : [];
  const tip = picked.source === 'person' ? 'You chose who answers this' : `${picked.why}. Picked because nobody was named.`;

  return (
    <div className="msg__pick">
      <Tooltip tip={tip} side="bottom">
        <span className="msg__pick-who" tabIndex={0}>
          <b>{name}</b> {latest ? 'is taking this' : 'took this'}
          {withThem.length > 0 ? ` with ${joinNames(withThem)}` : ''}
        </span>
      </Tooltip>
      {latest && items.length > 0 ? (
        <>
          <span className="msg__pick-dot" aria-hidden="true">
            ·
          </span>
          <OverflowMenu
            items={items}
            label={`Switch: someone else answers instead of ${name}`}
            triggerClassName="msg__pick-switch"
            align="left"
            trigger="Switch"
          />
        </>
      ) : null}
    </div>
  );
}
