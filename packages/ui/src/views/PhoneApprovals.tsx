import { useEffect, useMemo, useState } from 'react';
import { qrEncode, qrPath, type PhoneRelayView, type PhoneWindow } from '@harness/core';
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
 * this is the explanation, the QR code, the code to compare, the phones, and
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
          When a bot stops to ask and you’re away from this computer, your phone can answer. Each waiting card is
          sealed on this computer so only your phone can open it. lobstack.ai carries it and can’t read it.
        </p>
        <ul className="phone__rules">
          <li>Payments show on the phone, but you approve them here.</li>
          <li>Scheduled runs never ask your phone.</li>
          <li>“Always allow” stays on this computer.</li>
          <li>Nothing is sent until you pair a phone.</li>
        </ul>
        {!phone.available ? (
          <div className="phone__gate">
            <p className="hint hint--strong">{phone.reason}</p>
            <button type="button" className="btn btn--sm" onClick={() => actions.setView({ kind: 'settings', tab: 'engine' })}>
              Go to AI Engine
            </button>
          </div>
        ) : (
          <Pairing phone={phone} />
        )}
      </section>

      {phone.phones.length > 0 ? <Phones phone={phone} /> : null}

      <WindowSection value={phone.window} disabled={!phone.available} />
    </>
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
      <div className="phone__actions">
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void run(() => actions.phone('phone.pair', {}))}>
          {busy ? <Spinner /> : null}
          Pair a phone
        </button>
      </div>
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

  if (p.step === 'waiting') return <QrPanel url={p.url} expiresAt={p.expiresAt} pairingId={p.pairingId} />;

  return (
    <div className="phone__panel">
      <p className="phone__panel-title">
        Pair {p.label}? Code <span className="phone__code-inline">{p.code}</span>
      </p>
      <p className="phone__code" aria-label={`Code ${p.code.split('').join(' ')}`}>
        {p.code}
      </p>
      <p className="hint">Check that your phone shows the same code. If it doesn’t, press Cancel.</p>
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

function QrPanel({ url, expiresAt, pairingId }: { url: string; expiresAt: string; pairingId: string }): JSX.Element {
  const actions = useActions();
  const now = useNow();
  const code = useMemo(() => qrEncode(url), [url]);
  const box = code.size + 8;
  return (
    <div className="phone__panel phone__panel--qr">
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
      <div className="phone__qr-side">
        <p className="phone__panel-title">Scan this with your phone’s camera</p>
        <ol className="phone__steps">
          <li>Sign in on your phone with the same Lobstack account.</li>
          <li>On iPhone, add the page to your Home Screen when it asks, so it can notify you.</li>
          <li>Compare the code your phone shows with the one that appears here.</li>
        </ol>
        <p className="hint" aria-live="off">
          This code works for {left(expiresAt, now)}.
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
  none: 'Notifications not turned on',
  unknown: '',
};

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
                {PUSH_WORDS[p.push] ? ` · ${PUSH_WORDS[p.push]}` : ''}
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
      <span className="label">How long a card waits on the phone</span>
      <div className="segmented" role="radiogroup" aria-label="How long a card waits on the phone" ref={seg}>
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
      <p className="hint">After that, the card stays here on this computer but can’t be answered from the phone.</p>
    </section>
  );
}
