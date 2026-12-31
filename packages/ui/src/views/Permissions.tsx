import { useCallback, useEffect, useState } from 'react';
import {
  ALWAYS_ASKS_LINE,
  APPROVAL_POLICY_LABELS,
  formatUsd,
  ruleSubject,
  type ApprovalRule,
  type ApprovalRuleDecision,
  type Bot,
  type Connector,
  type ConnectorCatalogEntry,
  type FolderGrant,
  consentSentence,
  type OutsideAgentConsent,
  type StandingGrant,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { presenceFor, type AppState } from '../state/store.js';
import { shortLabel } from '../lib/ruleServers.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { Collapsible } from '../components/Collapsible.js';
import { OverflowMenu } from '../components/Menu.js';
import { ChevronDown, ChevronRight, Plus } from '../components/Icon.js';
import { Group, Pill, SectionHead } from './settings/ui.js';
import { PermissionGroups } from './PermissionGroups.js';
import { DesktopControlGroup } from './Labs.js';
import { AgentOnRuntime } from '../components/WhoDoesTheWork.js';
import { CodeText } from '../components/CodeText.js';
import { monthSoFar } from '../components/SpendLimit.js';
import { readableFolder } from '../lib/remembered.js';
import '../components/approvalRules.css';
import './settings/withoutAsking.css';

/**
 * Settings › Permissions (briefly "What agents can do"). Every agent's rules gathered into the lists people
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

/**
 * Folders on the computer agents read without asking: each one a person's
 * "Allow this folder for <agent>" on a card (server localFiles.ts). Remove is
 * the agent asking again from its next read there. Pure, for the test.
 */
export function FolderList({
  grants,
  bots,
  onRemove,
  busy = null,
}: {
  grants: readonly FolderGrant[];
  bots: readonly Pick<Bot, 'id' | 'name'>[];
  onRemove: (id: string) => void;
  busy?: string | null;
}): JSX.Element {
  return (
    <Group
      label="Folders on this computer"
      note="Agents read files in their own folders without asking, and anywhere else only after you say yes. Places where keys and passwords are kept are never read."
    >
      {grants.length === 0 ? (
        <p className="sx-empty">No folders allowed. An agent asks before it reads a file outside its own folders.</p>
      ) : (
        <ul className="sx-list" aria-label="Folders agents can read">
          {grants.map((g) => (
            <li key={g.id} className="sx-vrow">
              <span className="sx-item">
                <span className="sx-item__text">
                  <span className="sx-item__title" title={g.path}>
                    {g.path}
                  </span>
                  <span className="sx-item__sub">{bots.find((b) => b.id === g.botId)?.name ?? 'An agent'} reads it without asking</span>
                </span>
              </span>
              <Pill onClick={() => onRemove(g.id)} busy={busy === g.id} label={`Remove ${g.path} for ${bots.find((b) => b.id === g.botId)?.name ?? 'the agent'}`}>
                Remove
              </Pill>
            </li>
          ))}
        </ul>
      )}
    </Group>
  );
}

/**
 * Outside agents' remembered yeses (Brandon, 2026-11-27): each "yes" on a
 * setup card that isn't asked again, in plain words, with Forget. Forgetting
 * isn't destructive -- the agent just asks again the next time it starts
 * there -- so the buttons are the ordinary pill, not a warning. Pure, for the test.
 */
export function OutsideAgentConsentList({
  consents,
  onForget,
  onForgetAll,
  busy = null,
}: {
  consents: readonly OutsideAgentConsent[];
  onForget: (id: string) => void;
  onForgetAll: () => void;
  /** The row being forgotten, or `all`. */
  busy?: string | null;
}): JSX.Element {
  return (
    <Group
      label="Outside agents"
      action={
        consents.length > 3 ? (
          <Pill onClick={onForgetAll} busy={busy === 'all'}>
            Forget all
          </Pill>
        ) : undefined
      }
      note="Outside agents like Claude Code and Codex ask once before they start somewhere new. Forget one and it asks again next time."
    >
      {consents.length === 0 ? (
        <p className="sx-empty">Nothing remembered yet. When you say yes to an outside agent, it shows up here.</p>
      ) : (
        <ul className="sx-list" aria-label="What outside agents may do without asking again">
          {consents.map((c) => {
            const s = consentSentence(c);
            const sentence = `${s.before}${s.place}${s.after}`;
            return (
              <li key={c.id} className="sx-vrow">
                <span className="sx-item">
                  <span className="sx-item__text">
                    <span className="sx-item__title">
                      {s.before}
                      <strong>{s.place}</strong>
                      {s.after}
                    </span>
                    {c.at ? <span className="sx-item__sub">Since {new Date(c.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span> : null}
                  </span>
                </span>
                <Pill onClick={() => onForget(c.id)} busy={busy === c.id} label={`Forget: ${sentence}`}>
                  Forget
                </Pill>
              </li>
            );
          })}
        </ul>
      )}
    </Group>
  );
}

/** Settings › Permissions › Outside agents, loaded when shown. */
function OutsideAgentsGroup(): JSX.Element {
  const actions = useActions();
  const [consents, setConsents] = useState<OutsideAgentConsent[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void actions.ask('outsideAgents.consents.list', {}).then((c) => live && c && setConsents(c));
    return () => {
      live = false;
    };
  }, [actions]);
  const forget = async (ids: readonly string[], key: string): Promise<void> => {
    setBusy(key);
    let left: OutsideAgentConsent[] | null = null;
    for (const id of ids) left = (await actions.ask('outsideAgents.consents.forget', { id })) ?? left;
    setBusy(null);
    if (left) setConsents(left);
  };
  return (
    <OutsideAgentConsentList
      consents={consents}
      busy={busy}
      onForget={(id) => void forget([id], id)}
      onForgetAll={() => void forget(consents.map((c) => c.id), 'all')}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Without asking (approved design, 2026-12-15)                        */
/* ------------------------------------------------------------------ */

/** What a standing yes lets the agent do, in plain words. */
export function standingWhat(g: Pick<StandingGrant, 'kind' | 'subject'>): string {
  if (g.kind === 'folder') return `Read files in ${readableFolder(g.subject)}`;
  if (g.kind === 'login') {
    const [site, user] = g.subject.split(' · ');
    return user ? `Log in to ${site} as ${user}` : `Log in to ${site}`;
  }
  return g.subject;
}

/**
 * A standing yes kept from before 2026-12-15 that covers a delete, a send or
 * something final stays, but no longer skips the ask (core hardAsks.ts).
 */
export function stillAsksWords(h: StandingGrant['stillAsks']): string | null {
  if (h === 'delete' || h === 'send') return 'still asks before deleting or sending';
  if (h === 'share') return 'still asks before giving anyone access';
  if (h === 'irreversible') return 'still asks before anything that can’t be undone';
  return null;
}

/** "Ledger · Since Dec 9 · used 6 times": who, since when, how often. Unknown parts are left out. */
export function standingSub(botName: string, g: Pick<StandingGrant, 'since' | 'uses' | 'stillAsks'>): string {
  const parts = [botName];
  if (g.since) {
    const d = new Date(g.since);
    if (!Number.isNaN(d.getTime())) parts.push(`Since ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
  }
  if (g.uses !== null) parts.push(`used ${g.uses} ${g.uses === 1 ? 'time' : 'times'}`);
  const still = stillAsksWords(g.stillAsks ?? null);
  if (still) parts.push(still);
  return parts.join(' · ');
}

/** The toast after "Ask again": what changes, in a sentence. */
export function askAgainToast(botName: string, g: Pick<StandingGrant, 'kind' | 'subject'>): string {
  if (g.kind === 'folder') return `${botName} asks again before it reads files in ${readableFolder(g.subject)}.`;
  if (g.kind === 'login') return `${botName} asks again before it signs in to ${g.subject.split(' · ')[0]}.`;
  return `${botName} asks again before it does this.`;
}

/**
 * Every standing yes, across agents, and the box of what always asks. Pure,
 * for the test: the list a person reads and "Ask again" on each.
 */
export function WithoutAskingList({
  grants,
  bots,
  onAskAgain,
  busy = null,
}: {
  grants: readonly StandingGrant[];
  bots: readonly Bot[];
  onAskAgain: (g: StandingGrant) => void;
  busy?: string | null;
}): JSX.Element {
  const live = grants.filter((g) => bots.some((b) => b.id === g.botId));
  return (
    <>
      <section className="wa" aria-labelledby="wa-title">
        <h3 className="wa__title" id="wa-title">
          Without asking · {live.length}
        </h3>
        {live.length === 0 ? (
          <p className="wa__empty">Nothing yet. When you choose “Approve and remember” on a card, it shows up here.</p>
        ) : (
          <ul className="wa__list" aria-label="What agents do without asking">
            {live.map((g) => {
              const bot = bots.find((b) => b.id === g.botId);
              const name = bot?.name ?? 'An agent';
              const what = standingWhat(g);
              return (
                <li key={g.id} className="wa__row">
                  <AgentOnRuntime bot={bot} botId={g.botId} size={32} />
                  <span className="wa__text">
                    <span className="wa__what">{g.kind === 'earned' ? <CodeText text={what} /> : what}</span>
                    <span className="wa__sub">{standingSub(name, g)}</span>
                  </span>
                  <button
                    type="button"
                    className="btn wa__again"
                    disabled={busy === g.id}
                    aria-label={`Ask again: ${name}, ${what}`}
                    onClick={() => onAskAgain(g)}
                  >
                    Ask again
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <div className="wa-always">
        <p className="wa-always__title">Always asks, whatever you allow</p>
        <p className="wa-always__line">{ALWAYS_ASKS_LINE}</p>
      </div>
    </>
  );
}

/** Settings › Permissions › Without asking, loaded when shown and again when any of its three kinds changes. */
function WithoutAskingGroup({ bots }: { bots: readonly Bot[] }): JSX.Element {
  const actions = useActions();
  const [grants, setGrants] = useState<StandingGrant[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = (): void => void actions.ask('permissions.standing', {}).then((g) => live && g && setGrants(g));
    load();
    const offs = [
      actions.transport.on('folders.updated', load),
      actions.transport.on('autonomy.updated', load),
      actions.transport.on('logins.changed', load),
    ];
    return () => {
      live = false;
      for (const off of offs) off();
    };
  }, [actions]);
  const askAgain = (g: StandingGrant): void => {
    setBusy(g.id);
    void actions.ask('permissions.askAgain', { id: g.id }).then((r) => {
      setBusy(null);
      if (!r) return;
      setGrants((list) => list.filter((x) => x.id !== g.id));
      const name = bots.find((b) => b.id === g.botId)?.name ?? 'The agent';
      actions.store.toast('info', askAgainToast(name, g), {
        label: 'Undo',
        run: () =>
          void actions.ask('permissions.undoAskAgain', { undo: r.undo }).then((back) => {
            if (back) setGrants((list) => (list.some((x) => x.id === back.id) ? list : [...list, back].sort((a, b) => (a.since ?? '').localeCompare(b.since ?? ''))));
          }),
      });
    });
  };
  return <WithoutAskingList grants={grants} bots={bots} busy={busy} onAskAgain={askAgain} />;
}

/** Rules are written on an agent, so "Add rule" asks which one. */
function AddRule({ bots, onOpen }: { bots: readonly Bot[]; onOpen: (botId: string) => void }): JSX.Element | null {
  if (bots.length === 0) return null;
  if (bots.length === 1) {
    return (
      <Pill onClick={() => onOpen(bots[0]!.id)}>
        <Plus size={12} />
        Add rule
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
          Add rule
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
  const { connectors, catalog } = state;
  const label = useCallback(
    (server: string): string => {
      const c = connectors.find((x) => x.kind === server);
      return c ? shortLabel(c, catalog.find((e) => e.kind === server)) : server;
    },
    [connectors, catalog],
  );
  const open = (botId: string): void => actions.setDrawer({ kind: 'bot', botId, focus: 'approvals' });
  /* Against the cap: its work and the money it paid (core spendLimit.ts). */
  const spent = (id: string): number => monthSoFar(state as AppState, id);

  return (
    <>
      <SectionHead title="Permissions" />
      <p className="wa-lead">Things your agents may do without asking. You said yes to each one with “Approve and remember”. Take any back here.</p>
      {/* Every standing yes across agents, and what always asks (approved design, 2026-12-15). Folders allowed for an agent are in it. */}
      <WithoutAskingGroup bots={bots} />

      {/*
        Every rule, grouped by app (or agent) and folded, with a search and a
        filter (Brandon, 2026-12-08). It replaced three flat lists -- Always
        ask, Allow without Asking, Don't Allow -- that ran to hundreds of rows
        once a big connector had a switch set on every tool.
      */}
      <Group
        bare
        note="Payments, posting in public, your computer, setup, events and files outside an agent’s folders always ask first, whatever a rule says."
      >
        <PermissionGroups
          bots={bots}
          serverLabel={label}
          onOpen={open}
          action={<AddRule bots={bots} onOpen={open} />}
          onBulk={async (botId, approvalRules) => {
            try {
              await actions.updateBot(botId, { approvalRules });
              return true;
            } catch {
              return false;
            }
          }}
        />
      </Group>

      <Group label="Each agent">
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

      <OutsideAgentsGroup />

      {/* Desktop control: which apps agents may use on this computer, its stop
          button and its record (was under Settings › Computer). */}
      <DesktopControlGroup />

      {state.connectors.length > 0 && bots.length > 0 ? (
        <Group label="By app" bare>
          <Collapsible label="Agents and apps" count={state.connectors.length} summary="who can reach what">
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
