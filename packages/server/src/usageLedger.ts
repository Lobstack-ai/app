import { estimateCostUsd, type UsageDelta } from '@harness/core';

/**
 * The parts of an engine's usage report the request ledger keeps.
 *
 * Priced once, here, for an adapter old enough not to say what a call cost;
 * every adapter today does, and its figure is taken as given.
 */
export function ledgerFields(u: UsageDelta) {
  return {
    model: u.model,
    tokensIn: u.tokensIn,
    tokensOut: u.tokensOut,
    tokensCached: u.tokensCached,
    tokensCacheWrite: u.tokensCacheWrite ?? 0,
    costUsd:
      u.costBasis === undefined
        ? u.costUsd ||
          estimateCostUsd(u.model, u.tokensIn, u.tokensOut, u.tokensCached, u.tokensCacheWrite ?? 0, u.tokensCacheWrite1h ?? 0)
        : u.costUsd,
    costBasis: u.costBasis ?? ('estimated' as const),
    incomplete: !!u.incomplete,
  };
}
