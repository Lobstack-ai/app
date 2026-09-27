import type { Connector, ConnectorCatalogEntry } from '@harness/core';
import { formatRelative } from './format.js';

/**
 * One reading of a connector's state, used everywhere it is shown.
 *
 * The status column used to print the enum -- a row that said `ready`, or, on a
 * fresh connector, `unconfigured`. Those are words for the database. This turns
 * them into a headline you can scan a list by and a sentence that says what the
 * daemon last found, and the two are always rendered together: the headline
 * alone would over-claim, because "Ready" on a connector nobody has contacted
 * means the configuration parses, not that the server answered.
 *
 * Nothing here invents a verdict. `detail` is the daemon's own message when
 * there is one, and the fallbacks below are only for rows written before a
 * message was ever recorded.
 */
export interface ConnectorReading {
  /** A word or two, for scanning. */
  headline: string;
  /** What the daemon last said, qualifying the headline. */
  detail: string;
  /** Which of the shared `.state--*` tones this is. */
  tone: 'ok' | 'bad' | 'quiet';
  /**
   * "Last tested: 4 min ago", or "Never tested". Always present, because a
   * green without an age is exactly the thing that gets mistaken for current.
   */
  tested: string;
}

const HEADLINES: Record<NonNullable<Connector['checkOutcome']>, ConnectorReading['headline']> = {
  reachable: 'Reachable',
  auth_failed: 'Auth failed',
  unreachable: 'Unreachable',
  misconfigured: 'Needs setup',
};

/**
 * The headline comes from the last CHECK, not from `status`.
 *
 * `status: 'ready'` only ever meant "the configuration is accepted", and it
 * used to be printed as a green "Ready" on connectors nothing had contacted.
 * Only a check that reached the service turns this green now; a connector
 * that has never been checked says so, in the quiet tone.
 */
export function readConnector(connector: Connector, now = Date.now()): ConnectorReading {
  const message = connector.statusMessage?.trim() ?? '';
  const tested = connector.checkedAt
    ? `Last tested: ${formatRelative(connector.checkedAt, now)}`
    : 'Never tested';

  if (connector.checkOutcome) {
    return {
      headline: HEADLINES[connector.checkOutcome],
      detail: message || HEADLINES[connector.checkOutcome],
      tone: connector.checkOutcome === 'reachable' ? 'ok' : 'bad',
      tested,
    };
  }

  if (connector.status === 'error') {
    return {
      headline: 'Not working',
      detail: message || 'The daemon could not start it.',
      tone: 'bad',
      tested,
    };
  }

  if (connector.status === 'unconfigured') {
    return {
      headline: 'Needs setup',
      detail: message || 'Something it needs has not been filled in.',
      tone: 'quiet',
      tested,
    };
  }

  return {
    headline: 'Not checked yet',
    detail: message || 'Set up. Not checked yet.',
    tone: 'quiet',
    tested,
  };
}

/**
 * Does this catalogue entry match what somebody typed?
 *
 * Tool names are in the haystack on purpose: the person who wants to file
 * issues searches "issue", not "GitHub", and the entry that brings
 * `create_issue` is the answer to both.
 */
export function matchesQuery(entry: ConnectorCatalogEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [entry.label, entry.blurb, entry.kind, entry.transport, ...entry.sampleTools]
    .join(' ')
    .toLowerCase();
  // Every word, in any order: "github issues" should find GitHub.
  return q.split(/\s+/).every((word) => hay.includes(word));
}
