import { LOBSTACK_TOP_UP_URL } from '@harness/core';
import { openUrl } from '../lib/openUrl.js';
import { ArrowOut } from './Icon.js';

/**
 * Top up (0.11.9): lobstack.ai's Billing tab with the amounts already showing,
 * in the person's OWN browser -- `openUrl`, never Lobstack's browser, because
 * their lobstack.ai session and Stripe Checkout live there (lib/openUrl.ts,
 * `needsYourBrowser`). Shown on the account card and beside the error a run
 * fails with when the account is out of money.
 */
export function openTopUp(): void {
  void openUrl(LOBSTACK_TOP_UP_URL).catch(() => undefined);
}

export function TopUpButton({ onClick = openTopUp }: { onClick?: () => void }): JSX.Element {
  return (
    <button type="button" className="btn btn--sm" onClick={onClick}>
      Top up
      <ArrowOut size={11} />
    </button>
  );
}
