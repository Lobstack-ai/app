import { useEffect, useRef, useState } from 'react';
import type { Account, LobstackBalance } from '@harness/core';
import { useActions, useAppState, useSimple } from '../state/app.js';
import { openUrl } from '../lib/openUrl.js';
import { copyText } from '../lib/clipboard.js';
import { isDesktopShell } from '../lib/platform.js';
import { engineLabel } from '../lib/provider.js';
import {
  CONSOLE_KEYS_URL,
  WELCOME_LINE,
  accountName,
  balanceLines,
  connectedLine,
  creditLine,
  lobstackAccount,
  type LobstackAccount,
  type SignInPhase,
} from '../lib/lobstackSignIn.js';
import { ArrowOut, Check, Refresh, Spinner } from './Icon.js';
import { Confirm } from './Menu.js';
import { TopUpButton } from './TopUp.js';
import { LobMascot } from './avatars.js';
import './signin.css';

/*
 * "SIGN IN WITH LOBSTACK" -- THE ENGINE, IN ONE CLICK.
 *
 * The Gateway is the default engine, and the old way to reach it was to find
 * the Console, mint a key with the right scope and paste it into a field. This
 * is the connector sign-in's shape (ConnectorSignIn.tsx) pointed at the
 * engine: the browser opens on lobstack.ai, the person signs in or signs up,
 * checks the code matches, and presses Connect. The daemon collects the key,
 * stores it and switches engines; this window never sees the key.
 *
 * Shared by the sign-in gate (large, with the welcome line), Settings › AI engine
 * and the Home checklist.
 *
 * ONE SIGN-IN, EVERYWHERE, AND NOT A BUTTON WHEN YOU ARE ALREADY IN
 *
 * The first person to use this signed in four times: the button looked the
 * same before and after, so it got pressed again, and every press minted a
 * key. So the button is only for someone with no key. With one, this is a
 * card that says which account and which key, with quiet ways to switch or
 * sign out. And the pending sign-in is the store's (state.engineSignIn), not
 * this component's, so every place that shows it shows the same code, and a
 * second press -- here, in another view, in another window -- joins the first.
 */

/**
 * `row`: Settings › General › Account -- an avatar, who, in one plain
 * sentence, and pill buttons on the right. The balance lives in the meter
 * in Spend › Plan and usage.
 */
type Variant = 'hero' | 'inline' | 'compact' | 'row';

export function LobstackSignIn({
  variant = 'inline',
  onUseKey,
}: {
  variant?: Variant;
  /** Where "Use an API key instead" goes. Absent means the offer is not made. */
  onUseKey?: () => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const account = lobstackAccount(state.provider, state.engine, state.auth);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /*
   * The balance, on the card (0.11.9). Asked once per signed-in key, and not
   * on the Home checklist's one-line form, which has no room for it. A
   * failed read leaves it null and the card shows no balance lines.
   */
  const [balance, setBalance] = useState<LobstackBalance | null>(null);
  const balanceKey = account.kind === 'signed-in' && variant !== 'compact' && variant !== 'row' ? account.keyHint || 'key' : '';
  useEffect(() => {
    setBalance(null);
    if (!balanceKey) return;
    let live = true;
    void actions.lobstackBalance().then((b) => {
      if (live) setBalance(b);
    });
    return () => {
      live = false;
    };
  }, [balanceKey, actions]);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  const open = (url: string): void => void openUrl(url).catch(() => undefined);

  const handlers: SignInHandlers = {
    onStart: () => {
      setProblem(null);
      void actions.engineSignIn();
    },
    onOpen: open,
    onCopy: (url) => {
      void copyText(url).then((ok) => {
        setCopied(ok);
        if (copiedTimer.current) clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopied(false), 2000);
      });
    },
    onCancel: () => actions.engineSignInCancel(),
    onRetry: () => {
      setChecking(true);
      setProblem(null);
      void actions.testProvider().then((r) => {
        setChecking(false);
        if (!r.ok) setProblem(r.message);
      });
    },
    onUseGateway: () => {
      setProblem(null);
      void actions.setProvider({ engine: 'lobstack' }).then((r) => {
        if (!r.ok) setProblem(r.message);
      });
    },
    onSignOut: () => {
      setProblem(null);
      setConfirmingSignOut(true);
    },
    onSignOutCancel: () => setConfirmingSignOut(false),
    onSignOutConfirm: () => {
      setSigningOut(true);
      void actions.engineSignOut().then((r) => {
        setSigningOut(false);
        setConfirmingSignOut(false);
        if (!r.ok) setProblem(r.message);
      });
    },
    onUseKey,
  };

  return (
    <LobstackSignInView
      phase={state.engineSignIn}
      account={account}
      variant={variant}
      desktop={isDesktopShell()}
      engineName={engineLabel(state.engine)}
      confirmingSignOut={confirmingSignOut}
      signingOut={signingOut}
      checking={checking}
      copied={copied}
      problem={problem}
      balance={balance}
      identity={state.account?.status === 'ready' ? state.account.account : null}
      {...handlers}
    />
  );
}

export interface SignInHandlers {
  onStart: () => void;
  onOpen: (url: string) => void;
  onCopy: (url: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onUseGateway: () => void;
  onSignOut: () => void;
  onSignOutCancel: () => void;
  onSignOutConfirm: () => void;
  onUseKey?: (() => void) | undefined;
}

/** The same thing, with its state handed in. Rendered on its own by the tests. */
export function LobstackSignInView({
  phase,
  account = { kind: 'none' },
  variant = 'inline',
  desktop = false,
  engineName = '',
  confirmingSignOut = false,
  signingOut = false,
  checking = false,
  copied = false,
  problem = null,
  balance = null,
  identity = null,
  ...h
}: {
  phase: SignInPhase;
  account?: LobstackAccount;
  variant?: Variant;
  desktop?: boolean;
  engineName?: string;
  confirmingSignOut?: boolean;
  signingOut?: boolean;
  checking?: boolean;
  copied?: boolean;
  problem?: string | null;
  /** The account's balance (provider.balance), when it was read. */
  balance?: LobstackBalance | null;
  /** Who, from lobstack.ai (`account.get`), when the site has said. */
  identity?: Account | null;
} & SignInHandlers): JSX.Element {
  if (variant === 'row' && phase.kind !== 'waiting') {
    return (
      <AccountRow
        account={account}
        phase={phase}
        engineName={engineName}
        confirmingSignOut={confirmingSignOut}
        signingOut={signingOut}
        checking={checking}
        problem={problem}
        identity={identity}
        {...h}
      />
    );
  }

  if (phase.kind === 'waiting') {
    return (
      <Waiting
        phase={phase}
        desktop={desktop}
        switching={account.kind !== 'none'}
        copied={copied}
        mark={variant !== 'hero'}
        {...h}
      />
    );
  }

  if (account.kind !== 'none') {
    return (
      <Account
        account={account}
        phase={phase}
        variant={variant}
        engineName={engineName}
        confirmingSignOut={confirmingSignOut}
        signingOut={signingOut}
        checking={checking}
        problem={problem}
        balance={balance}
        {...h}
      />
    );
  }

  if (phase.kind === 'connected') {
    return (
      <div className="signin lsi" role="status">
        <p className="signin__lead">{connectedLine(phase.orgName, phase.credit)}</p>
        {phase.note ? <p className="hint err">{phase.note}</p> : null}
      </div>
    );
  }

  const starting = phase.kind === 'starting';
  const failed = phase.kind === 'failed';
  return (
    <div className={`signin lsi lsi--${variant === 'compact' ? 'inline' : variant}`}>
      <div className="signin__row">
        <button
          type="button"
          className={variant === 'hero' ? 'btn btn--primary btn--tall lsi__main' : 'btn btn--primary'}
          disabled={starting}
          onClick={h.onStart}
        >
          {starting ? <Spinner /> : null}
          {failed ? 'Try again' : 'Log In with Lobstack'}
        </button>
        {failed && h.onUseKey ? (
          <button type="button" className="btn btn--quiet" onClick={h.onUseKey}>
            Use an API key instead
          </button>
        ) : null}
      </div>
      {failed ? (
        <p className="err" role="alert">
          {phase.message}
        </p>
      ) : (
        <p className="hint">
          {variant === 'hero'
            ? WELCOME_LINE
            : 'Opens lobstack.ai in your browser. The key it makes is saved on this computer; no pasting.'}
        </p>
      )}
    </div>
  );
}

/**
 * The account row's line (UX 15, app sweep 2026-12-13): who you are logged in
 * as, in words, never the state of a key. A Lobstack login that another AI
 * account is answering for is still a login, so it says so, and which one
 * answers.
 */
export function accountLineSimple(kind: 'signed-in' | 'stored', engineName = ''): string {
  return kind === 'signed-in'
    ? 'Logged in · your agents use Lobstack'
    : `Logged in · your agents use ${engineName || 'another AI account'} right now`;
}

/** "key ending a1b2": the last characters of a key, in words, for matching it on lobstack.ai. */
export function keyEnding(keyHint: string): string {
  const tail = keyHint.replace(/[^A-Za-z0-9]/g, '');
  return tail ? `key ending ${tail}` : '';
}

/** "dan@example.com · Team plan": who, from lobstack.ai, once the site has said. */
export function accountLineIdentity(identity: Pick<Account, 'email' | 'plan'>): string {
  return `${identity.email} · ${identity.plan === 'team' ? 'Team plan' : 'Free plan'}`;
}

/** The first letter of who, for the avatar. */
export function accountInitial(orgName: string): string {
  const name = orgName.trim();
  return name ? name[0]!.toUpperCase() : 'L';
}

/**
 * Settings' account row. The same states as the card, said in one line each:
 * nobody (Log In), signed in, holding a key another engine is not using, or
 * holding one the Gateway did not answer for.
 */
function AccountRow({
  account,
  phase,
  engineName,
  confirmingSignOut,
  signingOut,
  checking,
  problem,
  identity,
  onStart,
  onRetry,
  onUseGateway,
  onSignOut,
  onSignOutCancel,
  onSignOutConfirm,
}: {
  account: LobstackAccount;
  phase: SignInPhase;
  engineName: string;
  confirmingSignOut: boolean;
  signingOut: boolean;
  checking: boolean;
  problem: string | null;
  identity: Account | null;
} & SignInHandlers): JSX.Element {
  const starting = phase.kind === 'starting';
  const simple = useSimple();
  const signedOut = account.kind === 'none';
  const name = signedOut || !account.orgName.trim() ? 'Lobstack account' : accountName(account.orgName);
  const status = signedOut
    ? phase.kind === 'failed'
      ? phase.message
      : 'Not logged in. Opens lobstack.ai in your browser.'
    : account.kind === 'signed-in'
      ? identity?.email
        ? `Logged in as ${accountLineIdentity(identity)}`
        : accountLineSimple('signed-in')
      : account.kind === 'stored'
        ? accountLineSimple('stored', engineName)
        : account.detail || 'Logged in, but Lobstack didn’t answer';

  return (
    <div className={`lsi-row${signedOut ? ' lsi-row--out' : ''}`}>
      <div className="lsi-row__line">
        <span className="lsi-row__avatar" aria-hidden="true">
          {signedOut ? <LobstackGlyph /> : accountInitial(account.orgName)}
        </span>
        <span className="lsi-row__text">
          <span className="lsi-row__name">{name}</span>
          <span className="lsi-row__sub">
            {status}
            {/* The key's last characters, in words, for someone matching it on lobstack.ai: Advanced's. */}
            {!signedOut && !simple && keyEnding(account.keyHint) ? (
              <span className="lsi-row__key">{keyEnding(account.keyHint)}</span>
            ) : null}
          </span>
        </span>
        {confirmingSignOut ? null : (
          <span className="lsi-row__actions">
            {signedOut ? (
              <button type="button" className="sx-pill sx-pill--primary" disabled={starting} onClick={onStart}>
                {starting ? <Spinner size={12} /> : null}
                {phase.kind === 'failed' ? 'Try again' : 'Log In'}
              </button>
            ) : (
              <>
                {account.kind === 'unverified' ? (
                  <button type="button" className="sx-pill" disabled={checking} onClick={onRetry}>
                    {checking ? <Spinner size={12} /> : null}
                    Retry
                  </button>
                ) : null}
                {account.kind === 'stored' ? (
                  <button
                    type="button"
                    className="sx-pill"
                    title={`Your agents use ${engineName || 'another AI account'} now; this switches them to Lobstack`}
                    onClick={onUseGateway}
                  >
                    Use Lobstack for AI
                  </button>
                ) : null}
                <button type="button" className="sx-pill" disabled={starting} onClick={onStart}>
                  {starting ? <Spinner size={12} /> : null}
                  {account.kind === 'unverified' ? 'Log In again' : 'Switch account'}
                </button>
                <button type="button" className="sx-pill" onClick={onSignOut}>
                  Log Out
                </button>
              </>
            )}
          </span>
        )}
      </div>
      {confirmingSignOut ? (
        <Confirm
          text="Log Out on this computer? Lobstack forgets its key here. It stays on your account at lobstack.ai until you remove it there."
          confirmLabel="Log Out"
          working={signingOut}
          onCancel={onSignOutCancel}
          onConfirm={onSignOutConfirm}
        />
      ) : null}
      {phase.kind === 'connected' && phase.note ? <p className="hint err">{phase.note}</p> : null}
      {problem ? (
        <p className="err" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** The mark in the avatar before anyone is logged in: a plain person glyph. */
function LobstackGlyph(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true" focusable="false">
      <circle cx="8" cy="5.8" r="2.6" />
      <path d="M3 13.6c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
    </svg>
  );
}

/** Waiting on the browser. Shown everywhere the sign-in is offered, in every window. */
function Waiting({
  phase,
  desktop,
  switching,
  copied,
  mark,
  onOpen,
  onCopy,
  onCancel,
}: {
  phase: Extract<SignInPhase, { kind: 'waiting' }>;
  desktop: boolean;
  switching: boolean;
  copied: boolean;
  /**
   * The working Lob beside the wait. Not on the gate, whose own Lob over the
   * heading is already working: one mark per screen.
   */
  mark: boolean;
} & SignInHandlers): JSX.Element {
  return (
    <div className="signin signin--waiting lsi lsi--waiting" role="status">
      {mark ? <LobMascot size={24} state="working" label="" className="lsi__lob" /> : null}
      <div className="signin__wait">
        <p className="signin__lead">
          {desktop
            ? 'Approve in your browser — this window comes back when you’re done.'
            : 'Approve in your browser, then come back to this tab.'}
        </p>
        {/* Labelled where it is shown: the page has its own box for a
            different code (the one it emails), and an unlabelled code
            gets typed into it. */}
        <span className="label">Code on the page</span>
        <p className="lsi__code" aria-label={`Code ${phase.code}`}>
          {phase.code}
        </p>
        <p className="signin__note">If the page shows a different code, close it: that request isn’t yours.</p>
        {phase.openFailed ? (
          <div className="lsi__link">
            <p className="hint err">Your browser didn’t open. Open this link to finish:</p>
            <code className="lsi__url">{phase.url}</code>
          </div>
        ) : null}
        {switching ? (
          <p className="signin__note">
            Your current key stays listed in the{' '}
            <button type="button" className="btn btn--quiet btn--inline" onClick={() => onOpen(CONSOLE_KEYS_URL)}>
              Console
            </button>{' '}
            until you revoke it.
          </p>
        ) : null}
        <div className="signin__row">
          <button type="button" className="btn btn--sm" onClick={() => onOpen(phase.url)}>
            {phase.openFailed ? 'Try opening it again' : 'Open the page again'}
            <ArrowOut size={11} />
          </button>
          <button type="button" className="btn btn--sm btn--quiet" onClick={() => onCopy(phase.url)}>
            {copied ? <Check size={12} /> : null}
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <button type="button" className="btn btn--sm btn--quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** Already signed in (or holding a key): who, which key, and quiet ways out. */
function Account({
  account,
  phase,
  variant,
  engineName,
  confirmingSignOut,
  signingOut,
  checking,
  problem,
  balance,
  onStart,
  onRetry,
  onUseGateway,
  onSignOut,
  onSignOutCancel,
  onSignOutConfirm,
}: {
  account: Exclude<LobstackAccount, { kind: 'none' }>;
  phase: SignInPhase;
  variant: Variant;
  engineName: string;
  confirmingSignOut: boolean;
  signingOut: boolean;
  checking: boolean;
  problem: string | null;
  balance: LobstackBalance | null;
} & SignInHandlers): JSX.Element {
  const who = accountName(account.orgName);

  // The Home checklist: a line, not a card. Its step already says "done".
  if (variant === 'compact' && account.kind === 'signed-in') {
    return (
      <p className="lsi-line">
        <Check size={12} />
        Logged in to Lobstack as <strong>{who}</strong>
        <span className="lsi-line__key">{account.keyHint}</span>
      </p>
    );
  }

  const justConnected = phase.kind === 'connected' && account.kind === 'signed-in';
  const credit = justConnected ? creditLine(phase.credit) : null;
  const lead = justConnected
    ? `Connected to ${phase.orgName.trim() || 'Lobstack'}`
    : account.kind === 'signed-in'
      ? 'Logged in to Lobstack'
      : account.kind === 'unverified'
        ? 'Logged in, but Lobstack didn’t answer'
        : 'Lobstack key saved';

  return (
    <div className={`lsi-acct lsi-acct--${account.kind}${variant === 'hero' ? ' lsi--hero' : ''}`} role="status">
      <p className="lsi-acct__lead">
        {account.kind === 'signed-in' ? <Check size={13} /> : null}
        {lead}
      </p>
      {credit ? <p className="lsi-acct__credit">{credit}</p> : null}
      {account.kind === 'signed-in'
        ? balanceLines(balance).map((line) => (
            <p key={line} className="lsi-acct__credit">
              {line}
            </p>
          ))
        : null}
      <p className="lsi-acct__who">
        {who}
        <span className="lsi-acct__key">{account.keyHint}</span>
      </p>
      {account.kind === 'unverified' ? (
        <p className="hint err">{account.detail || 'The check did not finish.'}</p>
      ) : null}
      {account.kind === 'stored' ? (
        <p className="hint">Not in use while {engineName || 'another AI account'} runs your agents.</p>
      ) : null}
      {phase.kind === 'connected' && phase.note ? <p className="hint err">{phase.note}</p> : null}
      {phase.kind === 'failed' ? (
        <p className="err" role="alert">
          {phase.message}
        </p>
      ) : null}
      {problem ? (
        <p className="err" role="alert">
          {problem}
        </p>
      ) : null}

      {confirmingSignOut ? (
        <Confirm
          text={
            <>
              Log out on this computer? The key is forgotten here and stays listed in the Console until you revoke it.
            </>
          }
          confirmLabel="Log Out"
          working={signingOut}
          onCancel={onSignOutCancel}
          onConfirm={onSignOutConfirm}
        />
      ) : (
        <div className="lsi-acct__actions">
          {account.kind === 'signed-in' && balance?.topUps ? <TopUpButton /> : null}
          {account.kind === 'unverified' ? (
            <button type="button" className="btn btn--sm" disabled={checking} onClick={onRetry}>
              {checking ? <Spinner /> : <Refresh />}
              {checking ? 'Checking…' : 'Retry'}
            </button>
          ) : null}
          {account.kind === 'stored' ? (
            <button type="button" className="btn btn--sm" onClick={onUseGateway}>
              Use the Lobstack Gateway
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn--sm btn--quiet"
            disabled={phase.kind === 'starting'}
            onClick={onStart}
          >
            {phase.kind === 'starting' ? <Spinner /> : null}
            {account.kind === 'unverified' ? 'Log In again' : 'Switch account'}
          </button>
          <button type="button" className="btn btn--sm btn--quiet" onClick={onSignOut}>
            Log Out
          </button>
        </div>
      )}
    </div>
  );
}
