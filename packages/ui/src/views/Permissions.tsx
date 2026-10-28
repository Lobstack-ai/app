import { useEffect } from 'react';
import {
  APPROVAL_POLICY_LABELS,
  formatUsd,
  ruleSubject,
  type ApprovalRule,
  type ApprovalRuleDecision,
  type Bot,
  type Connector,
  type ConnectorCatalogEntry,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor, type AppState } from '../state/store.js';
import { shortLabel } from '../lib/ruleServers.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { Collapsible } from '../components/Collapsible.js';
import { OverflowMenu } from '../components/Menu.js';
import { ChevronDown, ChevronRight, Plus } from '../components/Icon.js';
import { Group, Pill, SectionHead } from './settings/ui.js';
import '../components/approvalRules.css';

/**
 * Settings › Permissions. Every agent's rules gathered into the lists people
 * look for -- what always asks, what goes ahead without asking -- then each
 * agent with its preset and monthly cap, then every agent against every
 * connector, folded.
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
      <p className="hint">“Given”: the agent is offered that connector. A dash: it cannot reach it.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The part in Settings                                                */
/* ------------------------------------------------------------------ */

export interface GatheredRule {
  botId: string;
  botName: string;
  rule: ApprovalRule;
  subject: string;
}

/**
 * Every agent's rules, sorted into the lists Settings shows: what always
 * asks, what goes ahead without asking, and what is never allowed. Rules
 * stay on their agent -- the first one that matches a call decides it -- so
 * this is a view across agents, and each line opens the agent it is on.
 */
export function gatherRules(
  bots: readonly Pick<Bot, 'id' | 'name' | 'approvalRules'>[],
  serverLabel: (server: string) => string,
): Record<ApprovalRuleDecision, GatheredRule[]> {
  const out: Record<ApprovalRuleDecision, GatheredRule[]> = { ask: [], allow: [], deny: [] };
  for (const bot of bots) {
    for (const rule of bot.approvalRules ?? []) {
      out[rule.decision].push({ botId: bot.id, botName: bot.name, rule, subject: ruleSubject(rule, serverLabel) });
    }
  }
  return out;
}

function RuleList({
  label,
  rules,
  empty,
  bots,
  onOpen,
}: {
  label: string;
  rules: GatheredRule[];
  empty: string;
  bots: readonly Bot[];
  onOpen: (botId: string) => void;
}): JSX.Element {
  return (
    <Group label={label} action={<AddRule bots={bots} onOpen={onOpen} />}>
      {rules.length === 0 ? (
        <p className="sx-empty">{empty}</p>
      ) : (
        <ul className="sx-list" aria-label={label}>
          {rules.map((r) => (
            <li key={`${r.botId}:${r.rule.id}`}>
              <button type="button" className="sx-item" onClick={() => onOpen(r.botId)}>
                <span className="sx-item__text">
                  <span className="sx-item__title">{r.subject}</span>
                  <span className="sx-item__sub">{r.botName}</span>
                </span>
                <ChevronRight size={14} className="sx-item__chev" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

/** Rules are written on an agent, so "Add Rule" asks which one. */
function AddRule({ bots, onOpen }: { bots: readonly Bot[]; onOpen: (botId: string) => void }): JSX.Element | null {
  if (bots.length === 0) return null;
  if (bots.length === 1) {
    return (
      <Pill onClick={() => onOpen(bots[0]!.id)}>
        <Plus size={12} />
        Add Rule
      </Pill>
    );
  }
  return (
    <OverflowMenu
      label="Add a rule to an agent"
      triggerClassName="sx-pill"
      trigger={
        <>
          <Plus size={12} />
          Add Rule
          <ChevronDown size={12} />
        </>
      }
      items={bots.map((b) => ({ label: `For ${b.name}`, onSelect: () => onOpen(b.id) }))}
    />
  );
}

export function PermissionsTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);
  const bots = state.bots.filter((b) => !b.archived);
  const label = (server: string): string => {
    const c = state.connectors.find((x) => x.kind === server);
    return c ? shortLabel(c, state.catalog.find((e) => e.kind === server)) : server;
  };
  const rules = gatherRules(bots, label);
  const open = (botId: string): void => actions.setDrawer({ kind: 'bot', botId, focus: 'approvals' });
  const spent = (id: string): number => presenceFor(state as AppState, id).spendMtdUsd;

  return (
    <>
      <SectionHead title="Permissions" />
      <RuleList label="Always Ask" rules={rules.ask} empty="No rules. Each agent’s preset decides." bots={bots} onOpen={open} />
      <RuleList
        label="Allow without Asking"
        rules={rules.allow}
        empty="No rules. Payments, posting and your computer always ask."
        bots={bots}
        onOpen={open}
      />
      {rules.deny.length > 0 ? (
        <RuleList label="Don’t Allow" rules={rules.deny} empty="" bots={bots} onOpen={open} />
      ) : null}

      <Group
        label="Each agent"
        note="Payments, posting in public, your computer, setup and triggers always ask first, whatever is set here."
      >
        {bots.length === 0 ? (
          <p className="sx-empty">No agents yet.</p>
        ) : (
          <ul className="sx-list" aria-label="Agents">
            {bots.map((bot) => {
              const n = bot.approvalRules?.length ?? 0;
              return (
                <li key={bot.id}>
                  <button type="button" className="sx-item" onClick={() => open(bot.id)}>
                    <span className="sx-item__text">
                      <span className="sx-item__title">{bot.name}</span>
                      <span className="sx-item__sub">
                        {APPROVAL_POLICY_LABELS[bot.approvalPolicy]}
                        {n ? ` · ${plural(n, 'rule')}` : ''}
                      </span>
                    </span>
                    <span className="sx-item__aside num">
                      {bot.budgetUsd > 0 ? `${formatUsd(spent(bot.id))} of ${formatUsd(bot.budgetUsd)} this month` : `No cap · ${formatUsd(spent(bot.id))} this month`}
                    </span>
                    <ChevronRight size={14} className="sx-item__chev" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Group>

      {state.connectors.length > 0 && bots.length > 0 ? (
        <Group label="By connector" bare>
          <Collapsible label="Agents and connectors" count={state.connectors.length} summary="who can reach what">
            <PermissionsView
              bots={bots}
              connectors={state.connectors}
              catalog={state.catalog}
              spent={spent}
              onOpen={open}
            />
          </Collapsible>
        </Group>
      ) : null}
    </>
  );
}
