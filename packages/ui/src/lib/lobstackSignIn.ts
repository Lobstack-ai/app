import type { AuthStatus, EventPayloads, MethodResults, ProviderView } from '@harness/core';

/*
 * "Sign in with Lobstack", without React.
 *
 * The button's whole life is five states, and the transitions are the part
 * worth testing: a result for somebody else's claim must not move this button,
 * and a result that stored the key but could not switch engines is still a
 * success with something to say.
 */

export type SignInResult = EventPayloads['provider.signInResult'];
export type SignInStarted = MethodResults['provider.signIn'];

export type SignInPhase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  /**
   * `openFailed`: the browser could not be opened for this sign-in, so the
   * link has to be on screen to copy -- otherwise the panel waits on a page
   * nobody can reach.
   */
  | { kind: 'waiting'; claimId: string; url: string; code: string; expiresAt: string; openFailed?: boolean }
  | { kind: 'connected'; orgName: string; credit: SignInResult['credit']; note: string | null }
  | { kind: 'failed'; message: string };

export const IDLE: SignInPhase = { kind: 'idle' };

/**
 * The one line under the button. Only what the contract guarantees: a new
 * account's credit can be withheld past a daily cap, so this is phrased as
 * what new accounts get, not as a promise to this one.
 */
export const WELCOME_LINE =
  'Free to start — new accounts get $5 of AI credit for 30 days, then $1 a month on the free plan.';

export function waitingFor(started: SignInStarted): SignInPhase {
  return { kind: 'waiting', claimId: started.claimId, url: started.url, code: started.code, expiresAt: started.expiresAt };
}

/**
 * Where a sign-in the daemon announced leaves this window.
 *
 * The daemon runs one sign-in at a time and every window hears it start, so
 * a window that was showing a button shows the code instead. One already
 * waiting on that claim keeps what it has -- including whether its browser
 * failed to open.
 */
export function afterStarted(phase: SignInPhase, started: SignInStarted): SignInPhase {
  if (phase.kind === 'waiting' && phase.claimId === started.claimId) return phase;
  return waitingFor(started);
}

/**
 * Which Lobstack account this computer is on, as far as it can tell.
 *
 *   none        no key stored: offer "Sign in with Lobstack"
 *   signed-in   a key, the Gateway is the engine, and it said yes
 *   unverified  a key and the Gateway, but the check failed or has not
 *               answered -- the network, or a revoked key. NOT a reason to
 *               mint another key, which is what a bare button would invite.
 *   stored      a key, but another engine is in force
 */
export type LobstackAccount =
  | { kind: 'none' }
  | { kind: 'signed-in' | 'unverified' | 'stored'; orgName: string; keyHint: string; detail: string };

export function lobstackAccount(
  provider: ProviderView | null,
  engine: string,
  auth: AuthStatus | null,
): LobstackAccount {
  if (!provider?.lobstack.hasKey) return { kind: 'none' };
  const base = {
    orgName: provider.lobstack.orgName ?? '',
    keyHint: provider.lobstack.keyHint,
    detail: auth?.detail?.trim() ?? '',
  };
  if (engine !== 'lobstack') return { kind: 'stored', ...base };
  return { kind: auth?.authenticated === true ? 'signed-in' : 'unverified', ...base };
}

/** "Northwind", or the fallback when the key was pasted and names nobody. */
export function accountName(orgName: string): string {
  return orgName.trim() || 'your Lobstack account';
}

/** Where a key made by signing in can be seen and revoked. */
export const CONSOLE_KEYS_URL = 'https://www.lobstack.ai/dashboard/keys';

/** Where a result leaves this button. Anything for another claim leaves it alone. */
export function afterResult(phase: SignInPhase, result: SignInResult): SignInPhase {
  if (phase.kind !== 'waiting' || result.claimId !== phase.claimId) return phase;
  switch (result.status) {
    case 'cancelled':
      return IDLE;
    case 'ready':
      return {
        kind: 'connected',
        orgName: result.orgName ?? '',
        credit: result.credit ?? null,
        note: result.switched === false ? (result.message ?? null) : null,
      };
    case 'denied':
      return { kind: 'failed', message: result.message ?? 'The sign-in was cancelled in the browser.' };
    case 'expired':
      return { kind: 'failed', message: result.message ?? 'The sign-in took too long. Try again.' };
    case 'error':
      return { kind: 'failed', message: result.message ?? 'The sign-in did not finish.' };
  }
}

/** "$5 of AI credit, good until 28 Oct." — or null when there is none. */
export function creditLine(credit: SignInResult['credit'], locale?: string): string | null {
  if (!credit || !(credit.usd > 0)) return null;
  const amount = Number.isInteger(credit.usd) ? `$${credit.usd}` : `$${credit.usd.toFixed(2)}`;
  const until = new Date(credit.expiresAt);
  if (Number.isNaN(until.getTime())) return `${amount} of AI credit added.`;
  const day = until.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return `${amount} of AI credit added, good until ${day}.`;
}

/** The sentence a success is announced with. */
export function connectedLine(orgName: string, credit: SignInResult['credit']): string {
  const who = orgName.trim() ? `Connected to ${orgName.trim()}.` : 'Connected to Lobstack.';
  const extra = creditLine(credit);
  return extra ? `${who} ${extra}` : who;
}
