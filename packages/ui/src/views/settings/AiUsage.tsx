import { useEffect, useState } from 'react';
import { formatUsd, ownAccountLine, resetDay, WELCOME_CREDIT_USD, type LobstackBalance } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { ProviderPanel } from '../../components/ProviderPanel.js';
import { RoutingLimits } from '../../components/RoutingControls.js';
import { WebSearchKeys } from '../../components/WebSearchKeys.js';
import { Collapsible } from '../../components/Collapsible.js';
import { openPricing, openTopUp } from '../../components/TopUp.js';
import { ArrowOut } from '../../components/Icon.js';
import { engineLabel } from '../../lib/provider.js';
import { Group, Pill, Row, SectionHead } from './ui.js';

/*
 * Settings › AI & Usage: which AI account answers your agents, what it has
 * used, and the plan behind it. What was "AI Account", with the balance lines
 * from the account card drawn as Grok's meter.
 */

export function AiUsageSection(): JSX.Element {
  const state = useAppState();
  return (
    <>
      <SectionHead title="AI & Usage" />
      <AccountGroup />
      <UsageGroup />
      {state.simple ? null : <ModelRoutingGroup />}
      <WebSearchKeys />
      {state.simple ? null : <ModelPricesGroup />}
    </>
  );
}

const capitalise = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function AccountGroup(): JSX.Element {
  const state = useAppState();
  const signedIn = state.auth?.authenticated === true;
  /* Open when there is something to fix; a working account is one line. */
  const [open, setOpen] = useState(!signedIn);
  return (
    <Group label="AI account">
      <Row
        name={capitalise(engineLabel(state.engine))}
        hint={signedIn ? 'Logged in · answers every agent' : 'Not logged in · your agents can’t answer yet'}
        lead={<span className={`sx-dot${signedIn ? ' is-on' : ''}`} aria-hidden="true" />}
        control={
          <button type="button" className="sx-pill" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Done' : 'Change'}
          </button>
        }
      >
        {open ? <ProviderPanel title="" dense /> : null}
      </Row>
    </Group>
  );
}

/** The Gateway's balance, asked for once while a Lobstack key is saved. */
function useBalance(): LobstackBalance | null {
  const state = useAppState();
  const actions = useActions();
  const hasKey = state.provider?.lobstack.hasKey === true;
  const keyHint = state.provider?.lobstack.keyHint ?? '';
  const [balance, setBalance] = useState<LobstackBalance | null>(null);
  useEffect(() => {
    setBalance(null);
    if (!hasKey) return undefined;
    let live = true;
    void actions.lobstackBalance().then((b) => {
      if (live) setBalance(b);
    });
    return () => {
      live = false;
    };
  }, [hasKey, keyHint, actions]);
  return balance;
}

const money = (usd: number): string => {
  const v = Math.max(0, usd);
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
};

export interface MeterReading {
  label: string;
  /** 0..1 of the allowance used. */
  used: number;
  detail: string;
  resets: string | null;
}

/**
 * What the meter shows, from the balance: included usage on a paid plan,
 * else the free credit, else a weekly credit granted before pricing v2.
 * Null when the Gateway sent none of them.
 */
export function meterReading(b: LobstackBalance | null): MeterReading | null {
  if (!b) return null;
  if (b.included && b.included.usd > 0) {
    const day = resetDay(b.included.resetsAt);
    return {
      label: 'Included with your plan',
      used: b.included.usedUsd / b.included.usd,
      detail: `${money(b.included.usedUsd)} of ${money(b.included.usd)}`,
      resets: day ? `Resets ${day}` : null,
    };
  }
  if (b.welcome) {
    const day = resetDay(b.welcome.expiresAt);
    return {
      label: 'Free credit',
      used: 1 - b.welcome.remainingUsd / WELCOME_CREDIT_USD,
      detail: `${money(b.welcome.remainingUsd)} of ${money(WELCOME_CREDIT_USD)} left`,
      resets: day ? `Until ${day}` : null,
    };
  }
  if (b.weekly && b.weekly.amountUsd > 0) {
    const day = resetDay(b.weekly.resetsAt);
    return {
      label: 'Weekly credit',
      used: 1 - b.weekly.remainingUsd / b.weekly.amountUsd,
      detail: `${money(b.weekly.remainingUsd)} of ${money(b.weekly.amountUsd)} left`,
      resets: day ? `Ends ${day}` : null,
    };
  }
  return null;
}

export function UsageMeter({ reading }: { reading: MeterReading }): JSX.Element {
  const pct = Math.round(Math.min(1, Math.max(0, reading.used)) * 100);
  return (
    <div className="sx-meter">
      <div className="sx-meter__top">
        <span className="sx-row__name">{reading.label}</span>
        <span className="sx-row__hint">{reading.detail}</span>
      </div>
      <p className="sx-meter__big">
        <span className="num">{pct}%</span> used
      </p>
      <div
        className="sx-meter__bar"
        role="meter"
        aria-label={reading.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      {reading.resets ? <p className="sx-row__hint sx-meter__resets">{reading.resets}</p> : null}
    </div>
  );
}

function UsageGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const balance = useBalance();
  const reading = meterReading(balance);
  const spend = state.spend;
  const agents = spend?.byBot.filter((b) => b.usd > 0).length ?? 0;

  useEffect(() => {
    void actions.refreshSpend();
  }, [actions]);

  const openSpend = (): void => {
    actions.store.closeSettings();
    actions.setView({ kind: 'spend' });
  };

  return (
    <>
      <Group label="Usage">
        {reading ? <UsageMeter reading={reading} /> : null}
        {reading?.label === 'Included with your plan' ? (
          /* Two numbers that measure different things sit next to each other here:
             say which is which, so "$3.20 of $10" beside "$19.23" is not a contradiction. */
          <p className="sx-row__hint">
            Counted at provider prices. Past it, Gateway usage is billed at provider price + 50%.
          </p>
        ) : null}
        <Row
          name="All agents this month"
          hint={
            spend
              ? `${formatUsd(spend.totalUsd)} across ${agents} ${agents === 1 ? 'agent' : 'agents'}, including any on your own keys`
              : 'Adding it up…'
          }
          control={<Pill onClick={openSpend}>Open Spend</Pill>}
        />
        {balance && (balance.creditUsd !== null || balance.topUps) ? (
          <Row
            name="Additional credit"
            hint={balance.creditUsd !== null ? `${money(balance.creditUsd)} left · does not expire` : 'Bought credit does not expire'}
            control={
              balance.topUps ? (
                <Pill onClick={openTopUp}>
                  Top up
                  <ArrowOut size={11} />
                </Pill>
              ) : null
            }
          />
        ) : null}
      </Group>
      <Group label="Plan">
        <Row
          name="Lobstack plan"
          hint="Plans, billing and included usage on lobstack.ai"
          control={
            <Pill onClick={openPricing}>
              Manage plan
              <ArrowOut size={11} />
            </Pill>
          }
        />
      </Group>
    </>
  );
}

/**
 * Model routing for the whole workspace: the limits every agent starts from.
 * An agent's own settings can narrow these and never widen them.
 */
function ModelRoutingGroup(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  return (
    <Group id="model-routing" label="Model routing" note="Each agent can narrow these in its own settings, never widen them.">
      <div className="sx-card__body">
        <RoutingLimits
          scope="workspace"
          value={state.workspace?.modelRouting ?? null}
          engine={state.engine}
          models={state.models}
          onChange={(modelRouting) => void actions.updateWorkspace({ modelRouting })}
        />
      </div>
    </Group>
  );
}

/** A read-only price list of unbounded height: folded, with the count showing. */
function ModelPricesGroup(): JSX.Element {
  const state = useAppState();
  return (
    <Group label="Model prices" bare>
      <Collapsible label="Models" count={state.models.length} summary="the prices Spend is worked out from">
        <div className="table-scroll">
          <table className="table table--dense">
            <thead>
              <tr>
                <th scope="col">Model</th>
                <th scope="col">Tier</th>
                <th scope="col" className="table__right">
                  In / Mtok
                </th>
                <th scope="col" className="table__right">
                  Out / Mtok
                </th>
                <th scope="col" className="table__right">
                  Cached in
                </th>
              </tr>
            </thead>
            <tbody>
              {state.models.length === 0 ? (
                <tr>
                  <td colSpan={5} className="table__empty">
                    The AI account hasn’t said which models it offers.
                  </td>
                </tr>
              ) : (
                state.models.map((model) => (
                  <tr key={model.id}>
                    <td>
                      <span className="cell-model">{model.name}</span>
                      <span className="cell-id mono">{model.id}</span>
                    </td>
                    {model.outsideAgent ? (
                      // Not billed by Lobstack, so no tier and no $0.00 rate: whose account it runs on instead.
                      <td colSpan={4} className="table__muted">
                        {ownAccountLine(model.ownAccountVendor)}
                      </td>
                    ) : (
                      <>
                        <td>
                          <span className="chip">{model.tier}</span>
                        </td>
                        <td className="table__right num">{formatUsd(model.inputUsdPerMTok)}</td>
                        <td className="table__right num">{formatUsd(model.outputUsdPerMTok)}</td>
                        <td className="table__right num">{formatUsd(model.cachedInputUsdPerMTok)}</td>
                      </>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <p className="hint">Published prices per million tokens. Cached input costs about a tenth of fresh input.</p>
      </Collapsible>
    </Group>
  );
}
