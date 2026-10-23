import { useEffect, useMemo, useState } from 'react';
import { qrEncode, qrPath, type PhoneRelayView, type PhoneWindow, type TelegramApprovalsView } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { Spinner } from '../components/Icon.js';
import { Confirm } from '../components/Menu.js';
import { formatRelative } from '../lib/format.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import './phone.css';

/**
 * Settings › Phone approvals.
 *
 * Pair a phone once; after that, a card a bot is waiting on is sealed for it
 * and it can answer from anywhere. The daemon does the work (server/src/relay);
 * this is the explanation, the QR code and the code to type beside it, the
 * code to compare, the phones, whether lobstack.ai can buzz them at all, and
 * how long a card waits. docs/specs/phone-approvals.md §6.
 */

const WINDOWS: Array<{ value: PhoneWindow; label: string }> = [
  { value: '15m', label: '15 min' },
  { value: '1h', label: '1 hour' },
  { value: '4h', label: '4 hours' },
  { value: 'run', label: 'Until the run ends' },
];

export function PhoneTab(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const phone = state.phone;

  useEffect(() => {
    void actions.phone('phone.status', {});
  }, [actions]);

  if (!phone) {
    return (
      <p className="hint">
        <Spinner size={12} /> Loading…
      </p>
    );
  }

  return (
    <>
      <section className="sect">
        <p className="hint phone__lede">
          When an agent stops to ask and you’re away, answer from your phone. Each card is locked to your phone before it
          leaves this computer, so lobstack.ai carries it and can’t read it.
        </p>
        <ul className="phone__rules">
          <li>Payments show on the phone, but you approve them here.</li>
          <li>Scheduled runs never ask your phone.</li>
          <li>“Allow in this conversation” stays on this computer.</li>
          <li>Nothing is sent until you pair a phone.</li>
        </ul>
        {phone.available && phone.notifications === 'unavailable' ? <NoPush /> : null}
        {!phone.available ? (
          <div className="phone__gate">
            <p className="hint hint--strong">{phone.reason}</p>
            <button type="button" className="btn btn--sm" onClick={() => actions.setView({ kind: 'settings', tab: 'engine' })}>
              Go to AI Account
            </button>
          </div>
        ) : (
          <Pairing phone={phone} />
        )}
      </section>

      {phone.phones.length > 0 ? <Phones phone={phone} /> : null}

      {phone.telegram ? <TelegramSection telegram={phone.telegram} /> : null}

      <WindowSection value={phone.window} disabled={!phone.available && !phone.telegram?.chat} />
    </>
  );
}

/** lobstack.ai has no push keys: say so before anyone pairs, and what still works. */
function NoPush(): JSX.Element {
  return (
    <div className="phone__notice" role="status">
      <p className="phone__panel-title">Your phone won’t buzz yet: notifications aren’t switched on for lobstack.ai.</p>
      <p className="hint">Pairing still works. Open lobstack.ai/approve on your phone to see what’s waiting.</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pairing                                                             */
/* ------------------------------------------------------------------ */

function useNow(every = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(t);
  }, [every]);
  return now;
}

function left(expiresAt: string, now: number): string {
  const s = Math.max(0, Math.round((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function Pairing({ phone }: { phone: PhoneRelayView }): JSX.Element {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const p = phone.pairing;

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    await fn();
    setBusy(false);
  };

  if (!p) {
    return (
      <>
        <div className="phone__actions">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(() => actions.phone('phone.pair', {}))}>
            {busy ? <Spinner /> : null}
            Pair a phone
          </button>
        </div>
        <p className="hint phone__iphone">
          iPhone: notifications need iOS 16.4 or later and Lobstack on the Home Screen. Safari alone works, but won’t buzz.
        </p>
      </>
    );
  }

  if (p.step === 'failed') {
    return (
      <div className="phone__panel" role="alert">
        <p className="phone__panel-title">{p.message}</p>
        <div className="phone__actions">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(() => actions.phone('phone.pair', {}))}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (p.step === 'waiting') return <QrPanel url={p.url} expiresAt={p.expiresAt} pairingId={p.pairingId} shortCode={p.shortCode} />;

  return (
    <div className="phone__panel">
      <p className="phone__panel-title">
        Pair {p.label}? Code <span className="phone__code-inline">{p.code}</span>
      </p>
      <p className="phone__code" aria-label={`Code ${p.code.split('').join(' ')}`}>
        {p.code}
      </p>
      <p className="hint">Check that your phone shows the same code. If it doesn’t, press Cancel and pair again.</p>
      <div className="phone__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={busy}
          onClick={() => void run(() => actions.phone('phone.pairConfirm', { pairingId: p.pairingId }))}
        >
          {busy ? <Spinner /> : null}
          Pair
        </button>
        <button type="button" className="btn btn--quiet" disabled={busy} onClick={() => void actions.phone('phone.pairCancel', { pairingId: p.pairingId })}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function QrPanel({
  url,
  expiresAt,
  pairingId,
  shortCode,
}: {
  url: string;
  expiresAt: string;
  pairingId: string;
  shortCode?: string;
}): JSX.Element {
  const actions = useActions();
  const now = useNow();
  const code = useMemo(() => qrEncode(url), [url]);
  const box = code.size + 8;
  return (
    <div className="phone__panel phone__panel--qr">
      <div className="phone__qr-col">
        <svg
          className="phone__qr"
          viewBox={`0 0 ${box} ${box}`}
          role="img"
          aria-label="QR code for pairing your phone"
          shapeRendering="crispEdges"
        >
          <rect className="phone__qr-bg" width={box} height={box} />
          <path className="phone__qr-ink" d={qrPath(code)} />
        </svg>
        {shortCode ? (
          <div className="phone__short">
            <span className="phone__short-label">Or type this code</span>
            <span className="phone__short-code" aria-label={`Code ${shortCode.split('').join(' ')}`}>
              {shortCode}
            </span>
          </div>
        ) : null}
      </div>
      <div className="phone__qr-side">
        <p className="phone__panel-title">Pair your phone</p>
        <ol className="phone__steps">
          <li>{shortCode ? 'Scan the QR code, or type the code at lobstack.ai/approve.' : 'Scan the QR code with your phone’s camera.'}</li>
          <li>Log in with the same Lobstack account.</li>
          <li>iPhone: add Lobstack to the Home Screen, then pair there.</li>
          <li>Check both screens show the same code, then press Pair.</li>
        </ol>
        <p className="hint" aria-live="off">
          Works for {left(expiresAt, now)}.
        </p>
        <div className="phone__actions">
          <button type="button" className="btn btn--quiet" onClick={() => void actions.phone('phone.pairCancel', { pairingId })}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Phones                                                              */
/* ------------------------------------------------------------------ */

const PUSH_WORDS: Record<string, string> = {
  on: 'Notifications on',
  off: 'Notifications off',
  none: 'Notifications not turned on yet',
  unknown: '',
};

function pushWords(push: string, site: PhoneRelayView['notifications']): string {
  if (site === 'unavailable') return 'Won’t buzz: notifications are off at lobstack.ai';
  if (push === 'off') return 'Notifications off: turn them on again on the phone';
  return PUSH_WORDS[push] ?? '';
}

function Phones({ phone }: { phone: PhoneRelayView }): JSX.Element {
  const actions = useActions();
  const [removing, setRemoving] = useState<string | null>(null);
  return (
    <section className="sect">
      <h3 className="sect__title">Paired phones</h3>
      <ul className="phone__list">
        {phone.phones.map((p) => (
          <li key={p.phoneId} className="phone__row">
            <div className="phone__row-text">
              <span className="phone__row-name">{p.label}</span>
              <span className="phone__row-meta">
                Paired {formatRelative(p.pairedAt)}
                {pushWords(p.push, phone.notifications) ? ` · ${pushWords(p.push, phone.notifications)}` : ''}
              </span>
            </div>
            {removing === p.phoneId ? (
              <Confirm
                text="It stops getting cards straight away."
                confirmLabel="Remove"
                onConfirm={() => {
                  setRemoving(null);
                  void actions.phone('phone.remove', { phoneId: p.phoneId });
                }}
                onCancel={() => setRemoving(null)}
              />
            ) : (
              <button type="button" className="btn btn--sm btn--quiet" onClick={() => setRemoving(p.phoneId)}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function WindowSection({ value, disabled }: { value: PhoneWindow; disabled: boolean }): JSX.Element {
  const actions = useActions();
  const seg = useSlidingIndicator<HTMLDivElement>(value);
  return (
    <section className="sect">
      <span className="label">How long a card waits on the phone or in Telegram</span>
      <div className="segmented" role="radiogroup" aria-label="How long a card waits on the phone or in Telegram" ref={seg}>
        {WINDOWS.map((w) => (
          <button
            key={w.value}
            type="button"
            role="radio"
            aria-checked={value === w.value}
            disabled={disabled}
            className={`segmented__btn${value === w.value ? ' is-on' : ''}`}
            onClick={() => void actions.phone('phone.setWindow', { window: w.value })}
          >
            {w.label}
          </button>
        ))}
      </div>
      <p className="hint">After that, the card stays here on this computer but can’t be answered from the phone or Telegram.</p>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Telegram                                                            */
/* ------------------------------------------------------------------ */

/**
 * Telegram next to the phone app: the person's own bot, a code sent to it
 * from the chat to pair, then Approve and Deny buttons in that chat. The
 * daemon does the work (server/src/relay/telegram.ts); the token goes in once
 * and is never shown again, only the bot's @name.
 */
function TelegramSection({ telegram }: { telegram: TelegramApprovalsView }): JSX.Element {
  const actions = useActions();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const now = useNow();

  const connect = async (value: string) => {
    setBusy(true);
    const ok = await actions.phone('phone.telegramConnect', { token: value });
    setBusy(false);
    if (ok) setToken('');
  };

  const p = telegram.pairing;
  const waiting = p && new Date(p.expiresAt).getTime() > now ? p : null;

  return (
    <section className="sect">
      <h3 className="sect__title">Telegram</h3>
      <p className="hint phone__lede">
        Prefer Telegram? Approval requests can go to a Telegram chat instead of, or as well as, the phone app, with
        Approve and Deny buttons under each one.
      </p>
      <ul className="phone__rules">
        <li>Only the person who pairs the chat can answer. In a group, nobody else’s press counts.</li>
        <li>Payments show in Telegram, but you approve them here.</li>
        <li>Use a new bot made just for this, not one your bots post through.</li>
      </ul>

      {telegram.problem ? (
        <div className="phone__notice" role="status">
          <p className="phone__panel-title">{telegram.problem}</p>
        </div>
      ) : null}

      {telegram.chat ? (
        <ul className="phone__list">
          <li className="phone__row">
            <div className="phone__row-text">
              <span className="phone__row-name">
                {telegram.bot ?? 'Telegram'} · {telegram.chat.name}
              </span>
              <span className="phone__row-meta">
                Paired {formatRelative(telegram.chat.pairedAt)} · answered by {telegram.chat.person}
              </span>
            </div>
            {removing ? (
              <Confirm
                text="Requests stop going to Telegram straight away, and buttons already sent stop working."
                confirmLabel="Turn off"
                onConfirm={() => {
                  setRemoving(false);
                  void actions.phone('phone.telegramRemove', {});
                }}
                onCancel={() => setRemoving(false)}
              />
            ) : (
              <div className="phone__actions phone__actions--row">
                <button type="button" className="btn btn--sm btn--quiet" disabled={busy || !!waiting} onClick={() => void connect('')}>
                  Pair another chat
                </button>
                <button type="button" className="btn btn--sm btn--quiet" onClick={() => setRemoving(true)}>
                  Turn off
                </button>
              </div>
            )}
          </li>
        </ul>
      ) : null}

      {waiting ? (
        <div className="phone__panel">
          <p className="phone__panel-title">Send this code to {telegram.bot ?? 'your bot'}</p>
          <p className="phone__code" aria-label={`Code ${waiting.code.split('').join(' ')}`}>
            {waiting.code}
          </p>
          <ol className="phone__steps">
            <li>
              Open{' '}
              <a href={waiting.link} target="_blank" rel="noreferrer">
                {waiting.link.replace(/^https:\/\//, '')}
              </a>{' '}
              and press Start. The code goes with it.
            </li>
            <li>
              Or, in a group with the bot, send <span className="phone__code-inline">/start {waiting.code}</span>. Only you
              will be able to answer there.
            </li>
          </ol>
          <p className="hint" aria-live="off">
            Works for {left(waiting.expiresAt, now)}.
          </p>
          <div className="phone__actions">
            <button type="button" className="btn btn--quiet" onClick={() => void actions.phone('phone.telegramCancel', {})}>
              Cancel
            </button>
          </div>
        </div>
      ) : !telegram.chat && telegram.bot ? (
        <div className="phone__actions">
          <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void connect('')}>
            {busy ? <Spinner /> : null}
            Pair a chat with {telegram.bot}
          </button>
          {!removing ? (
            <button type="button" className="btn btn--quiet" onClick={() => setRemoving(true)}>
              Use another bot
            </button>
          ) : (
            <Confirm
              text="The saved bot token is forgotten."
              confirmLabel="Forget it"
              onConfirm={() => {
                setRemoving(false);
                void actions.phone('phone.telegramRemove', {});
              }}
              onCancel={() => setRemoving(false)}
            />
          )}
        </div>
      ) : !telegram.chat ? (
        <form
          className="phone__telegram-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (token.trim()) void connect(token);
          }}
        >
          <label className="stack">
            <span className="label">Bot token</span>
            <input
              className="field field--mono"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              placeholder="123456789:AA…"
              value={token}
              disabled={busy}
              onChange={(e) => setToken(e.target.value)}
            />
          </label>
          <p className="hint">
            In Telegram, message @BotFather, send /newbot, and paste the token it gives you. It stays on this computer.
          </p>
          <div className="phone__actions">
            <button type="submit" className="btn btn--primary" disabled={busy || !token.trim()}>
              {busy ? <Spinner /> : null}
              Connect Telegram
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
