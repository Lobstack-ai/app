import { useState } from 'react';
import { MAIL_PRESETS, MICROSOFT_MAIL, isMicrosoftMail, mailKindOf, mailKindOfHost, type MailAccount, type MailAccountInput, type MailKind, type MailServer } from '@harness/core';
import { useActions } from '../../state/app.js';
import { openUrl } from '../../lib/openUrl.js';
import { G, p } from '../p.js';
import { Btn, Link, Pick } from '../parts.js';

/** Adding a mail account, or giving one a new password. The password goes to the vault and is never shown again. */

type Security = MailServer['security'];
const SECURITY: ReadonlyArray<readonly [Security, string]> = [
  ['tls', 'SSL/TLS'],
  ['starttls', 'STARTTLS'],
  ['none', 'None, on this computer only'],
];
const KINDS: ReadonlyArray<readonly [MailKind, string]> = [...Object.entries(MAIL_PRESETS).map(([k, x]) => [k as MailKind, x.name] as const), ['other', 'Other']];

export function MailAccountSheet({ had, kind: asked, onDone, onClose }: { /** Only its password is asked for. */ had?: MailAccount; /** The provider that was pressed. */ kind?: MailKind; onDone: (a: MailAccount) => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [address, setAddress] = useState(had?.address ?? '');
  const [name, setName] = useState(had?.name ?? '');
  const [password, setPassword] = useState('');
  const [chosen, setChosen] = useState<MailKind | null>(asked ?? null);
  const [username, setUsername] = useState('');
  const domain = address.includes('@') ? address.slice(address.lastIndexOf('@') + 1).trim() : '';
  const [imap, setImap] = useState<{ host: string | null; port: string; security: Security }>({ host: null, port: '993', security: 'tls' });
  const [smtp, setSmtp] = useState<{ host: string | null; port: string; security: Security }>({ host: null, port: '465', security: 'tls' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kind = had?.kind ?? chosen ?? (mailKindOf(address) !== 'other' ? mailKindOf(address) : username.trim() ? 'other' : mailKindOfHost(imap.host ?? ''));
  const preset = kind === 'other' ? null : MAIL_PRESETS[kind];
  const microsoft = isMicrosoftMail(address) || isMicrosoftMail(imap.host ?? '');
  const hostOf = (s: typeof imap, first: string): string => s.host ?? (domain ? `${first}.${domain}` : '');

  const save = async (): Promise<void> => {
    if (busy || microsoft) return;
    setBusy(true);
    setProblem(null);
    try {
      if (had) onDone((await actions.transport.request('mail.password', { accountId: had.id, password })).account);
      else {
        const account: MailAccountInput = {
          kind,
          name,
          address,
          password,
          ...(kind === 'other'
            ? {
                ...(username.trim() ? { username } : {}),
                imap: { host: hostOf(imap, 'imap'), port: Number(imap.port), security: imap.security },
                smtp: { host: hostOf(smtp, 'smtp'), port: Number(smtp.port), security: smtp.security },
              }
            : {}),
        };
        onDone((await actions.transport.request('mail.add', { account })).account);
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  const server = (label: string, s: typeof imap, set: (to: typeof imap) => void, first: string, ports: Record<Security, string>): JSX.Element => (
    <div className={p('cxe-r3')}>
      <label className={p('fld')}>
        <span>{label}</span>
        <input value={hostOf(s, first)} placeholder={`${first}.example.com`} spellCheck={false} autoComplete="off" onChange={(e) => set({ ...s, host: e.target.value })} />
      </label>
      <label className={p('fld')}>
        <span>Port</span>
        <input value={s.port} inputMode="numeric" onChange={(e) => set({ ...s, port: e.target.value })} />
      </label>
      <div className={p('fld')}>
        <span>Encryption</span>
        <Pick label={`${label}: encryption`} value={s.security} options={SECURITY} onPick={(security) => set({ ...s, security, port: Object.values(ports).includes(s.port) ? ports[security] : s.port })} />
      </div>
    </div>
  );

  return (
    <div className={p('mr-w')}>
      <div className={p('st-scrim')} onClick={onClose} />
      <form
        className={p('st-sheet cxe')}
        role="dialog"
        aria-label={had ? `New password for ${had.address}` : 'Add your email'}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className={p('cxe-h')}>
          <b className={p('cx-t')}>{had ? 'New Password' : 'Add Your Email'}</b>
          <button type="button" className={p('cx-ib')} aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </button>
        </div>
        <div className={p('cxe-b')}>
          <label className={p('fld')}>
            <span>Email address</span>
            <input type="email" value={address} disabled={Boolean(had)} autoFocus={!had} autoComplete="off" spellCheck={false} placeholder="dana@example.com" onChange={(e) => setAddress(e.target.value)} />
          </label>
          {microsoft ? (
            <small className={p('amb cxe-n')}>{MICROSOFT_MAIL}</small>
          ) : (
            <>
              {had ? null : (
                <div className={`${p('cxe-r3')} os-two`}>
                  <label className={p('fld')}>
                    <span>Your name, as others see it</span>
                    <input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
                  </label>
                  <div className={p('fld')}>
                    <span>Kind of account</span>
                    <Pick label="Kind of account" value={kind} options={KINDS} onPick={setChosen} />
                  </div>
                </div>
              )}
              <label className={p('fld')}>
                <span>{preset ? 'App password' : 'Password'}</span>
                <input type="password" value={password} autoFocus={Boolean(had)} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
              </label>
              {preset ? (
                <div className={p('cxe-n')}>
                  <small className={p('muted')}>{preset.password}.</small>
                  <Link onClick={() => void openUrl(preset.help).catch(() => undefined)}>Make One at {preset.name}</Link>
                </div>
              ) : null}
              {!preset && !had ? (
                <>
                  {server('Incoming server (IMAP)', imap, setImap, 'imap', { tls: '993', starttls: '143', none: '143' })}
                  {server('Outgoing server (SMTP)', smtp, setSmtp, 'smtp', { tls: '465', starttls: '587', none: '25' })}
                  <label className={p('fld')}>
                    <span>User name, if it isn’t your address</span>
                    <input value={username} autoComplete="off" spellCheck={false} onChange={(e) => setUsername(e.target.value)} />
                  </label>
                </>
              ) : null}
            </>
          )}
          {problem ? (
            <small className={p('cxe-n')} role="alert" style={{ color: 'var(--danger)' }}>
              {problem}
            </small>
          ) : null}
          <small className={p('muted cxe-n')}>Your password is kept in the vault on this computer. Your mail stays with your provider, and an agent sees only what one of your rules gives it</small>
        </div>
        <div className={p('cxe-f')}>
          <span className={p('grow')} />
          <Btn onClick={onClose}>Cancel</Btn>
          <button type="submit" className={p('btn white')} disabled={busy || microsoft || !address.trim() || !password.trim()}>
            {busy ? 'Logging In…' : had ? 'Log In' : 'Add'}
          </button>
        </div>
      </form>
    </div>
  );
}
