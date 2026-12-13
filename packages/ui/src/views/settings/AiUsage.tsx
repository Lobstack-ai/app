import { useEffect, useState } from 'react';
import { formatUsd, resetDay, WELCOME_CREDIT_USD, type LobstackBalance } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { RuntimeList } from '../../components/RuntimeList.js';
import { openPricing, openTopUp } from '../../components/TopUp.js';
import { ArrowOut } from '../../components/Icon.js';
import { Group, Pill, Row, SectionHead } from './ui.js';

/*
 * Settings › What agents cost (what was "AI & Usage", and before that "AI
 * Account"): which AI runs your agents and who bills it, what they have used
 * this month, and the plan behind it. Model routing, web search keys and the
 * price list are in Advanced (app sweep, 2026-12-13).
 */

export function AiUsageSection(): JSX.Element {
  return (
    <>
      <SectionHead title="What agents cost" />
      <RuntimeList />
      <UsageGroup />
    </>
  );
}

/** The Lobstack account's balance, asked for once while a Lobstack key is saved. */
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
 * Null when Lobstack sent none of them.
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
            Counted at the AI companies’ own prices. Past it, usage through Lobstack is billed at their price + 50%.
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

