import { CREATE_KINDS, CREATE_NOUN, routeLabel, type CreateKind, type Intent, type Message } from '@harness/core';
import { useActions } from '../state/app.js';
import { ChevronDown } from './Icon.js';
import { OverflowMenu, type MenuItem } from './Menu.js';
import { Tooltip } from './Tooltip.js';

/*
 * The intent chip (E6.2): how the router read a person's message -- answered
 * here, delegated, or a thing being made -- and the one click that changes it.
 *
 * Shown for a routed message. On a plain chat it is quiet, there on hover
 * like Mark as Decision, so a question that turned out to be a job can still
 * be handed off without retyping it. Changing it stops what the first choice
 * set going and does the new one (message.reroute); the change is kept on the
 * message, which is what E7 will learn from.
 */

/** "Make a Deck": title case, with the article left small. */
const makeLabel = (k: CreateKind): string => `Make ${CREATE_NOUN[k].replace(/(\w+)$/, (w) => w[0]!.toUpperCase() + w.slice(1))}`;

export function RouteChip({ message }: { message: Message }): JSX.Element {
  const actions = useActions();
  const route = message.route ?? null;
  const intent: Intent = route?.intent ?? 'chat';
  const kind = route?.kind;
  const reroute = (to: Intent, k?: CreateKind): void =>
    void actions.ask('message.reroute', { messageId: message.id, intent: to, ...(k ? { kind: k } : {}) }).then((out) => {
      if (!out) return;
      actions.store.handle('message.updated', { message: out.message });
      if (out.botMessage) actions.store.handle('message.created', { message: out.botMessage });
    });

  const items: MenuItem[] = [
    ...(intent !== 'chat' ? [{ label: 'Answer here instead', onSelect: () => reroute('chat') }] : []),
    ...(intent !== 'delegate' ? [{ label: 'Delegate it', onSelect: () => reroute('delegate') }] : []),
    ...CREATE_KINDS.filter((k) => !(intent === 'create' && k === kind)).map((k) => ({
      label: makeLabel(k),
      onSelect: () => reroute('create', k),
    })),
  ];
  /* A plain chat that was only recorded for its channel pick (`route.picked`) stays quiet, like one never routed. */
  const routed = Boolean(route && (route.intent !== 'chat' || route.source === 'person'));
  const label = routed ? routeLabel(route!) : 'Chat';
  const tip = routed ? `${route!.reason}. Change how this is handled.` : 'Handle this differently: delegate it, or make something from it';

  return (
    <Tooltip tip={tip} side="bottom">
      <span className={`msg__route${routed ? '' : ' is-quiet'}`}>
        <OverflowMenu
          items={items}
          label={`${label}. Change how this message is handled`}
          triggerClassName="msg__route-btn"
          align="left"
          trigger={
            <>
              {label}
              <ChevronDown size={11} />
            </>
          }
        />
      </span>
    </Tooltip>
  );
}
