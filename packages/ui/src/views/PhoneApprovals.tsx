import { useEffect, useMemo, useState } from 'react';
import { qrEncode, qrPath, type PhoneRelayView, type PhoneWindow, type TelegramApprovalsView } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { PhoneIcon, Spinner } from '../components/Icon.js';
import { Confirm } from '../components/Menu.js';
import { formatRelative } from '../lib/format.js';
import type { SelectOption } from '../components/Select.js';
import { Group, Pill, PillSelect, Row } from './settings/ui.js';
import './phone.css';

/**
 * Settings › Devices › Phone approvals.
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
      <Group id="phone" label="Phone approvals">
        <p className="sx-empty">
          <Spinner size={12} /> Loading…
        </p>
      </Group>
    );
  }

  return (
    <>
      <Group
        id="phone"
        label="Phone approvals"
        note="Payments show on the phone, but you approve them here. Scheduled runs never ask your phone."
      >
        {phone.phones.length > 0 ? <Phones phone={phone} /> : null}
        {!phone.available ? (
          <Row
            name="Phone approvals"
            hint={phone.reason}
            lead={<PhoneIcon size={15} />}
            control={<Pill onClick={() => actions.store.openSettings('general')}>Go to General</Pill>}
          />
        ) : (
          <Pairing phone={phone} />
        )}
        {phone.available && phone.notifications === 'unavailable' ? <NoPush /> : null}
        <WindowRow value={phone.window} disabled={!phone.available && !phone.telegram?.chat} />
        {phone.telegram ? <TelegramRow telegram={phone.telegram} /> : null}
      </Group>
    </>
  );
}

/**
 * Telegram approvals are set up in Apps & Skills, beside the Telegram app
 * (app sweep, 2026-12-13); Settings only says whether a chat answers and
 * where to change it. The setup itself is `TelegramApprovals` below.
 */
function TelegramRow({ telegram }: { telegram: TelegramApprovalsView }): JSX.Element {
  const actions = useActions();
  return (
    <Row
      name="Telegram"
      hint={
        telegram.problem
          ? telegram.problem
          : telegram.chat
            ? `Answers in ${telegram.chat.name}, by ${telegram.chat.person}`
            : 'Approve and Deny buttons in a Telegram chat'
      }
      lead={telegram.chat ? <span className="sx-dot is-on" aria-hidden="true" /> : undefined}
      control={
        <Pill
          onClick={() => {
            actions.store.closeSettings();
            actions.setDrawer({ kind: 'connector_add', connectorKind: 'telegram' });
          }}
        >
          Set up in Apps &amp; Skills
        </Pill>
      }
    />
  );
}

/** lobstack.ai has no push keys: say so before anyone pairs, and what still works. */
function NoPush(): JSX.Element {
  return (
    <div className="phone__notice sx-card__msg" role="status">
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
      <Row
        name="Answer from your phone"
        hint="Each card is locked to your phone, so lobstack.ai carries it and can’t read it."
        lead={<PhoneIcon size={15} />}
        control={
          <Pill primary busy={busy} onClick={() => void run(() => actions.phone('phone.pair', {}))}>
            Pair a phone
          </Pill>
        }
      />
    );
  }

  if (p.step === 'failed') {
    return (
      <div className="phone__panel sx-card__msg" role="alert">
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
    <div className="phone__panel sx-card__msg">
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
    <div className="phone__panel phone__panel--qr sx-card__msg">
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
          <li>iPhone: add Lobstack to the Home Screen, then pair there. Notifications need iOS 16.4 or later.</li>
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
    <ul className="sx-list" aria-label="Paired phones">
      {phone.phones.map((p) => {
        const words = pushWords(p.push, phone.notifications);
        return (
          <li key={p.phoneId}>
            <Row
              name={p.label}
              hint={`Paired ${formatRelative(p.pairedAt)}${words ? ` · ${words}` : ''}`}
              lead={<span className={`sx-dot${p.push === 'on' && phone.notifications !== 'unavailable' ? ' is-on' : ''}`} aria-hidden="true" />}
              control={removing === p.phoneId ? null : <Pill onClick={() => setRemoving(p.phoneId)}>Remove</Pill>}
            >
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
              ) : null}
            </Row>
          </li>
        );
      })}
    </ul>
  );
}

const WINDOW_OPTIONS: SelectOption<PhoneWindow>[] = WINDOWS.map((w) => ({ value: w.value, label: w.label }));

function WindowRow({ value, disabled }: { value: PhoneWindow; disabled: boolean }): JSX.Element {
  const actions = useActions();
  return (
    <Row
      name="A card waits"
      hint="On the phone or in Telegram; after that, answer it here"
      control={
        <PillSelect<PhoneWindow>
          value={value}
          options={WINDOW_OPTIONS}
          ariaLabel="How long a card waits on the phone or in Telegram"
          disabled={disabled}
          onChange={(w) => void actions.phone('phone.setWindow', { window: w })}
        />
      }
    />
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
export function TelegramApprovals({ telegram }: { telegram: TelegramApprovalsView }): JSX.Element {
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
    <Group
      label="Telegram"
      note="Only the person who pairs the chat can answer. Payments show in Telegram, but you approve them here."
    >
      {telegram.problem ? (
        <div className="phone__notice sx-card__msg" role="status">
          <p className="phone__panel-title">{telegram.problem}</p>
        </div>
      ) : null}

      {telegram.chat ? (
        <Row
          name={`${telegram.bot ?? 'Telegram'} · ${telegram.chat.name}`}
          hint={`Paired ${formatRelative(telegram.chat.pairedAt)} · answered by ${telegram.chat.person}`}
          lead={<span className="sx-dot is-on" aria-hidden="true" />}
          control={
            removing ? null : (
              <>
                <Pill disabled={busy || !!waiting} onClick={() => void connect('')}>
                  Pair another chat
                </Pill>
                <Pill onClick={() => setRemoving(true)}>Turn off</Pill>
              </>
            )
          }
        >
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
          ) : null}
        </Row>
      ) : null}

      {waiting ? (
        <div className="phone__panel sx-card__msg">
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
        <Row
          name={`Pair a chat with ${telegram.bot}`}
          hint="Approve and Deny buttons under each request"
          control={
            removing ? null : (
              <>
                <Pill primary busy={busy} onClick={() => void connect('')}>
                  Pair a chat
                </Pill>
                <Pill onClick={() => setRemoving(true)}>Use another bot</Pill>
              </>
            )
          }
        >
          {removing ? (
            <Confirm
              text="The saved bot token is forgotten."
              confirmLabel="Forget it"
              onConfirm={() => {
                setRemoving(false);
                void actions.phone('phone.telegramRemove', {});
              }}
              onCancel={() => setRemoving(false)}
            />
          ) : null}
        </Row>
      ) : !telegram.chat ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (token.trim()) void connect(token);
          }}
        >
          <Row
            name="Bot token"
            hint="From @BotFather: send /newbot, paste the token. A new bot just for this."
            control={
              <>
                <input
                  className="field field--mono sx-field sx-field--narrow"
                  type="password"
                  aria-label="Bot token"
                  autoComplete="new-password"
                  spellCheck={false}
                  placeholder="123456789:AA…"
                  value={token}
                  disabled={busy}
                  onChange={(e) => setToken(e.target.value)}
                />
                <Pill type="submit" primary busy={busy} disabled={!token.trim()}>
                  Connect Telegram
                </Pill>
              </>
            }
          />
        </form>
      ) : null}
    </Group>
  );
}
