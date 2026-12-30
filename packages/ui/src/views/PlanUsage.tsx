import { useEffect, useState } from 'react';
import { resetDay, WELCOME_CREDIT_USD, type LobstackBalance } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { openPricing, openTopUp } from '../components/TopUp.js';
import { ArrowOut } from '../components/Icon.js';

/*
 * Spend › Plan and usage: the Lobstack account's allowance, bought credit and
 * the plan behind them. It sat in Settings (as "What agents cost") until
 * 2026-12-13; it lives beside the month's spend now, so everything an agent
 * costs is on one page. Drawn in Spend's own rows -- a name, a line, the
 * figure or the button on the right -- not Settings' cards.
 */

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

function MeterRow({ reading }: { reading: MeterReading }): JSX.Element {
  const pct = Math.round(Math.min(1, Math.max(0, reading.used)) * 100);
  return (
    <li className="plan__row plan__row--meter">
      <span className="plan__name">{reading.label}</span>
      <span className="plan__meter">
        <span
          className="plan__track"
          role="meter"
          aria-label={reading.label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span className="plan__fill" style={{ width: `${Math.max(1.5, pct)}%` }} />
        </span>
        <span className="plan__figures">
          {reading.detail}
          {reading.resets ? ` · ${reading.resets}` : ''}
        </span>
      </span>
      <span className="plan__end plan__pct">{pct}% used</span>
    </li>
  );
}

export function PlanUsage(): JSX.Element {
  const balance = useBalance();
  const reading = meterReading(balance);
  return (
    <section className="block plan">
      <h2 className="sect-title block__title">Plan and usage</h2>
      <ul className="plan__rows">
        {reading ? <MeterRow reading={reading} /> : null}
        {balance && (balance.creditUsd !== null || balance.topUps) ? (
          <li className="plan__row">
            <span className="plan__name">Additional credit</span>
            <span className="plan__line">
              {balance.creditUsd !== null ? `${money(balance.creditUsd)} left · does not expire` : 'Bought credit does not expire'}
            </span>
            <span className="plan__end">
              {balance.topUps ? (
                <button type="button" className="btn btn--sm" onClick={openTopUp}>
                  Top up
                  <ArrowOut size={11} />
                </button>
              ) : null}
            </span>
          </li>
        ) : null}
        <li className="plan__row">
          <span className="plan__name">Lobstack plan</span>
          <span className="plan__line">Plans, billing and included usage on lobstack.ai</span>
          <span className="plan__end">
            <button type="button" className="btn btn--sm" onClick={openPricing}>
              Manage plan
              <ArrowOut size={11} />
            </button>
          </span>
        </li>
      </ul>
      {reading?.label === 'Included with your plan' ? (
        /* Two numbers that measure different things sit on one page here: say
           which is which, so "$3.20 of $10" under "$19.23" is not a contradiction. */
        <p className="hint plan__note">
          Included usage is counted at the AI companies’ own prices. Past it, usage through Lobstack is billed at their
          price + 50%. The total above also counts agents on your own keys.
        </p>
      ) : null}
    </section>
  );
}
