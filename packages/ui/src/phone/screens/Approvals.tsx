import { useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { ChevronRight } from '../../components/Icon.js';
import { Group, Row, TitleHeader } from '../parts.js';
import { decidedLine, decidedToday, kindWord, outcome, paymentFacts, shortAgo, waitingOrder } from '../words.js';

/**
 * Approvals: what is waiting, and what was decided today. The same two lists
 * the desktop's inbox reads (`approval.list`, `approval.history`), through
 * the same `refreshApprovals`.
 */
export function ApprovalsScreen(): JSX.Element {
  const state = useAppState();
  const waiting = waitingOrder(state.pendingApprovals);
  const decided = state.recentDecisions.filter((a) => decidedToday(a));

  return (
    <>
      <TitleHeader title="Approvals" lede="Answer here or on your computer. Whichever you use first counts." />
      <section className="ph-stack" aria-labelledby="waiting">
        <h2 className="ph-section ph-section--quiet" id="waiting">
          Waiting · {waiting.length}
        </h2>
        {waiting.length === 0 ? (
          <p className="ph-empty">Nothing is waiting on you.</p>
        ) : (
          <Group label="Waiting">
            {waiting.map((a) => {
              const bot = botById(state, a.botId);
              const money = paymentFacts(a);
              return (
                <Row
                  key={a.id}
                  lead={<BotSigil id={a.botId} name={bot?.name} size={40} />}
                  title={money ? `Pay ${money.amount} to ${money.to}` : a.intention}
                  sub={`${bot?.name ?? 'An agent'} · ${kindWord(a)} · ${shortAgo(a.createdAt)}`}
                  trail={<ChevronRight size={16} />}
                  to={{ name: 'approval', id: a.id }}
                />
              );
            })}
          </Group>
        )}
      </section>

      <section className="ph-stack" aria-labelledby="decided">
        <h2 className="ph-section ph-section--quiet" id="decided">
          Decided today
        </h2>
        {decided.length === 0 ? (
          <p className="ph-empty">Nothing decided yet today.</p>
        ) : (
          <Group label="Decided today">
            {decided.map((a) => {
              const bot = botById(state, a.botId);
              return (
                <Row
                  key={a.id}
                  lead={<BotSigil id={a.botId} name={bot?.name} size={32} />}
                  title={a.intention}
                  sub={`${bot?.name ?? 'An agent'} · ${decidedLine(a)}`}
                  trail={<span className="ph-outcome">{outcome(a)}</span>}
                />
              );
            })}
          </Group>
        )}
      </section>
    </>
  );
}
