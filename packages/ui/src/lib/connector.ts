import { splitCheckMessage, type Connector, type ConnectorAuth, type ConnectorCatalogEntry } from '@harness/core';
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
  /**
   * The raw facts behind a failed start -- exit code, the last lines the
   * server printed -- for "Show details" and a report. Empty when there are none.
   */
  log: string;
  /** Which of the shared `.state--*` tones this is. */
  tone: 'ok' | 'bad' | 'quiet';
  /**
   * What to do about it, in one sentence, when there is something to do. The
   * daemon's message says what happened; this says what the person changes.
   * Null when the connector works or has simply not been tested.
   */
  fix: string | null;
  /**
   * "Last tested: 4 min ago", or "Never tested". Always present, because a
   * green without an age is exactly the thing that gets mistaken for current.
   */
  tested: string;
}

/*
 * One vocabulary, and it is the reader's. "Reachable" and "Auth failed" were
 * the check's own words, "Needs setup" meant two different things depending on
 * where it was printed, and the buttons said Check, Test and Testing on three
 * screens. These are the states; the button is always "Test connection".
 */
const HEADLINES: Record<NonNullable<Connector['checkOutcome']>, ConnectorReading['headline']> = {
  reachable: 'Connected',
  auth_failed: 'Login refused',
  unreachable: 'Can’t reach it',
  misconfigured: 'Settings incomplete',
};

const FIXES: Record<Exclude<NonNullable<Connector['checkOutcome']>, 'reachable'>, string> = {
  auth_failed:
    'The service turned the token or key down. It may have expired, been revoked, or lack the access this needs — paste a new one in Settings below.',
  unreachable:
    'Nothing answered. Check the address, your connection, and that the service is up — then test again.',
  misconfigured: 'Something it needs is missing or wrong. Fill it in under Settings below.',
};

/*
 * A connector that runs on this computer has no address and no service to be
 * down: "nothing answered" sent people to check things that were fine. The
 * message above the fix already says what stopped it.
 */
const LOCAL_UNREACHABLE =
  'It runs on this computer, so the fix is here rather than at the service. Do what the message says, then test again.';

/**
 * The headline comes from the last CHECK, not from `status`.
 *
 * `status: 'ready'` only ever meant "the configuration is accepted", and it
 * used to be printed as a green "Ready" on connectors nothing had contacted.
 * Only a check that reached the service turns this green now; a connector
 * that has never been checked says so, in the quiet tone.
 */
export function readConnector(connector: Connector, now = Date.now(), auth?: ConnectorAuth): ConnectorReading {
  const split = splitCheckMessage(connector.statusMessage?.trim() ?? '');
  const message = split.summary.trim();
  const log = split.detail.trim();
  const tested = connector.checkedAt
    ? `Last tested: ${formatRelative(connector.checkedAt, now)}`
    : 'Never tested';

  /*
   * The Browser connector is built into every bot now. A row added before
   * still runs, but there is nothing to fix or test on it -- the honest
   * reading is that it is redundant.
   */
  if (connector.kind === 'browser') {
    return {
      headline: 'Built in now',
      detail: 'Every agent can search, read and browse the web without this connector.',
      tone: 'quiet',
      fix: 'Built in now — you can remove this.',
      log: '',
      tested,
    };
  }

  if (connector.checkOutcome) {
    return {
      headline: HEADLINES[connector.checkOutcome],
      detail: message || HEADLINES[connector.checkOutcome],
      tone: connector.checkOutcome === 'reachable' ? 'ok' : 'bad',
      fix:
        connector.checkOutcome === 'reachable'
          ? null
          : connector.checkOutcome === 'auth_failed' && auth === 'signin'
            ? 'The service no longer accepts this login. Log in again under Settings below.'
            : connector.checkOutcome === 'unreachable' && connector.transport === 'stdio'
              ? LOCAL_UNREACHABLE
              : FIXES[connector.checkOutcome],
      log,
      tested,
    };
  }

  if (connector.status === 'error') {
    return {
      headline: 'Not working',
      detail: message || 'It could not be started.',
      tone: 'bad',
      fix: 'Test it to see what is wrong, or change its settings below.',
      log,
      tested,
    };
  }

  if (connector.status === 'unconfigured') {
    return {
      headline: 'Settings incomplete',
      detail: message || 'Something it needs has not been filled in.',
      tone: 'quiet',
      fix: FIXES.misconfigured,
      log,
      tested,
    };
  }

  return {
    headline: 'Not tested yet',
    detail: message || 'Set up, not tested yet.',
    tone: 'quiet',
    fix: null,
    log,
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

/**
 * A tool's name as a person would say it: `create_issue` is "Create issue",
 * `list-collections` is "List collections". The raw name is kept as a tooltip
 * for anybody matching it against a run's steps.
 */
export function toolLabel(name: string, app = ''): string {
  /* `notion-search` in Notion is "Search": an app that says its own name in every tool says nothing by it. */
  const own = app.toLowerCase().replace(/[^a-z0-9]/g, '');
  const bare = own && name.toLowerCase().startsWith(own) && /^[_\-\s.]./.test(name.slice(own.length)) ? name.slice(own.length + 1) : name;
  const words = bare
    .replace(/^browser_/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[_\-\s.]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
  if (words.length === 0) return name;
  const text = words.join(' ').replace(/\bpr\b/g, 'PR').replace(/\bsql\b/g, 'SQL').replace(/\bapi\b/g, 'API');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The entry to offer for a kind a template or an old row names.
 *
 * The local Linear, Notion, Supabase, Sentry, Stripe and Airtable packages were
 * replaced by the vendors' hosted servers (`linear-hosted`, ...). They stay in
 * the catalogue, marked `legacy`, so old rows open -- but a suggestion should
 * point at what can be added today.
 */
export function offeredEntry(
  catalog: readonly ConnectorCatalogEntry[],
  kind: string,
): ConnectorCatalogEntry | undefined {
  const entry = catalog.find((e) => e.kind === kind);
  if (!entry?.legacy) return entry;
  return catalog.find((e) => e.kind === `${kind}-hosted`) ?? entry;
}

/** Does a connected kind count as this service? A hosted replacement counts for its legacy kind and back. */
export function sameService(a: string, b: string): boolean {
  const base = (k: string): string => k.replace(/-hosted$/, '');
  return base(a) === base(b);
}

/**
 * Whose account a connector acts as, said plainly, for a server several people
 * use. A connector does everything as whoever signed it in, so on a shared
 * server "which GitHub is this?" is the first question.
 *
 * Only what is known: the account name a sign-in returned (GitHub's login),
 * then who connected it. When neither is recorded -- a connector from before
 * this was kept -- it says so rather than guessing.
 */
export function whoseAccount(connector: Pick<Connector, 'configJson' | 'addedBy'>): string {
  let owner: string | null = null;
  try {
    const config = JSON.parse(connector.configJson) as { owner?: unknown };
    if (typeof config.owner === 'string' && config.owner.trim()) owner = config.owner.trim();
  } catch {
    // An unreadable config says nothing about the account.
  }
  const by = connector.addedBy?.trim() || null;
  if (owner && by) return `Signs in as @${owner}. Connected by ${by}.`;
  if (owner) return `Signs in as @${owner}.`;
  if (by) return `Connected by ${by}, so it uses the account they logged in with.`;
  return 'Whose account this uses is not recorded. Sign it in again to record it.';
}
