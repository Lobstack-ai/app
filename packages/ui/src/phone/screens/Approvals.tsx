import { useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { AgentOnRuntime } from '../../components/WhoDoesTheWork.js';
import { ChevronRight } from '../../components/Icon.js';
import { runtimeOf } from '../hooks.js';
import { Group, Row, TitleHeader } from '../parts.js';
import { decidedLine, decidedToday, kindWord, outcome, paymentFacts, shortAgo, waitingOrder } from '../words.js';

/**
 * Approvals: what is waiting, and the receipts of what was decided today.
 * The same two lists the desktop's inbox reads (`approval.list`,
 * `approval.history`), through the same `refreshApprovals`.
 *
 * Each agent wears the mark of what it runs on (Lobstack, Claude, Codex...),
 * and its row says so: "Ledger · on Lobstack · money · 3 hrs". A decided row
 * opens that run's receipt.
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
                  lead={<AgentOnRuntime bot={bot} botId={a.botId} size={40} />}
                  title={money ? `Pay ${money.amount} to ${money.to}` : a.intention}
                  sub={`${bot?.name ?? 'An agent'} · on ${runtimeOf(state, a.botId).name} · ${kindWord(a)} · ${shortAgo(a.createdAt)}`}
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
          Receipts · today
        </h2>
        {decided.length === 0 ? (
          <p className="ph-empty">Nothing decided yet today.</p>
        ) : (
          <Group label="Receipts today">
            {decided.map((a) => {
              const bot = botById(state, a.botId);
              const said = outcome(a);
              return (
                <Row
                  key={a.id}
                  lead={<AgentOnRuntime bot={bot} botId={a.botId} size={32} />}
                  title={a.intention}
                  sub={decidedLine(a)}
                  trail={<span className={`ph-outcome${said === 'Approved' ? ' is-yes' : ''}`}>{said}</span>}
                  to={{ name: 'receipt', id: a.runId }}
                />
              );
            })}
          </Group>
        )}
      </section>
    </>
  );
}
