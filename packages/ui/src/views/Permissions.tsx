import { useEffect } from 'react';
import { APPROVAL_POLICY_LABELS, formatUsd, type Bot, type Connector, type ConnectorCatalogEntry } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor, type AppState } from '../state/store.js';
import { shortLabel } from '../lib/ruleServers.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import '../components/approvalRules.css';

/**
 * Settings → Permissions: every agent against every connector, on one page.
 *
 * The question it answers is the one a reviewer asked for -- "who can do what,
 * and who asks first" -- without opening each agent. It is a map, not a
 * second editor: each agent's name opens that agent's Approvals, where the
 * rules and tool switches are changed, so there is one place to edit and one
 * place to look.
 */

export interface PermissionCell {
  given: boolean;
  /** Rules about this connector, and its tools turned off, on this agent. */
  rules: number;
  off: number;
}

export function permissionCell(bot: Pick<Bot, 'connectorIds' | 'approvalRules' | 'toolsOff'>, c: Connector): PermissionCell {
  return {
    given: bot.connectorIds.includes(c.id),
    rules: (bot.approvalRules ?? []).filter((r) => r.server === c.kind).length,
    off: (bot.toolsOff ?? []).filter((t) => t.startsWith(`${c.kind}/`)).length,
  };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function PermissionsView({
  bots,
  connectors,
  catalog,
  spent,
  onOpen,
}: {
  bots: readonly Bot[];
  connectors: readonly Connector[];
  catalog: readonly ConnectorCatalogEntry[];
  /** Month-to-date spend per agent. */
  spent: (botId: string) => number;
  onOpen: (botId: string) => void;
}): JSX.Element {
  if (bots.length === 0) {
    return <p className="hint hint--strong">No agents yet. Each one you add shows here with what it can reach.</p>;
  }
  return (
    <div className="perms">
      <div className="table-scroll">
        <table className="table table--dense perms__table">
          <thead>
            <tr>
              <th scope="col">Agent</th>
              <th scope="col">Approvals</th>
              <th scope="col">Monthly cap</th>
              {connectors.map((c) => (
                <th key={c.id} scope="col" title={c.label}>
                  <span className="perms__conn">
                    <ConnectorTile kind={c.kind} size={16} /> {shortLabel(c, catalog.find((e) => e.kind === c.kind))}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bots.map((bot) => {
              const rules = bot.approvalRules?.length ?? 0;
              const spend = spent(bot.id);
              return (
                <tr key={bot.id}>
                  <th scope="row">
                    <button type="button" className="linkish perms__agent" onClick={() => onOpen(bot.id)}>
                      {bot.name}
                    </button>
                  </th>
                  <td>
                    <span className="perms__cell">
                      <span className="perms__on">{APPROVAL_POLICY_LABELS[bot.approvalPolicy]}</span>
                      <span className="perms__sub">{rules ? `then ${plural(rules, 'rule')}` : 'no rules'}</span>
                    </span>
                  </td>
                  <td>
                    <span className="perms__cell">
                      <span className="perms__on num">{bot.budgetUsd > 0 ? formatUsd(bot.budgetUsd) : 'No cap'}</span>
                      <span className="perms__sub num">{formatUsd(spend)} this month</span>
                    </span>
                  </td>
                  {connectors.map((c) => {
                    const cell = permissionCell(bot, c);
                    if (!cell.given) {
                      return (
                        <td key={c.id}>
                          <span className="perms__none" aria-label="Not given">
                            —
                          </span>
                        </td>
                      );
                    }
                    const sub = [cell.rules ? plural(cell.rules, 'rule') : null, cell.off ? `${cell.off} off` : null].filter(Boolean).join(' · ');
                    return (
                      <td key={c.id}>
                        <span className="perms__cell">
                          <span className="perms__on">Given</span>
                          <span className="perms__sub">{sub || 'preset decides'}</span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="hint">
        “Given” means the agent is offered that connector; a dash means it cannot reach it at all. Open an agent to change
        its preset, its rules, or which of a connector’s tools it may use. Payments, posting in public, your computer,
        setup and triggers always ask first, whatever is set here.
      </p>
    </div>
  );
}

export function PermissionsTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);
  return (
    <PermissionsView
      bots={state.bots.filter((b) => !b.archived)}
      connectors={state.connectors}
      catalog={state.catalog}
      spent={(id) => presenceFor(state as AppState, id).spendMtdUsd}
      onOpen={(botId) => actions.setDrawer({ kind: 'bot', botId, focus: 'approvals' })}
    />
  );
}
