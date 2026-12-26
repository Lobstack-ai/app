import { useEffect, useState } from 'react';
import { BRAND_LABELS, cardBrand, digitsOnly, luhnValid, normalizeSecretName, type LoginRequest, type SavedSecret, type SecureRequest, type ToolCall } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { groupCardNumber } from '../../components/CredentialForms.js';
import { finishedLoginRequest, loginRequests, useLoginRequests } from '../../lib/loginRequests.js';
import { finishedSecureRequest, isSecureRequestTool, secureRequests, useSecureRequests } from '../../lib/secureRequests.js';
import type { Glyph } from '../glyphs.js';
import { G, p } from '../p.js';
import { Btn, Toggle } from '../parts.js';
import { FormSheet } from './Over.js';

/** A password, a key, a card or a bank account an agent needs. You type it here; the agent never sees it. */

function Need({ icon, title, note, reason, onOpen, onSkip }: { icon: Glyph; title: string; note: string; reason?: string | null; onOpen: () => void; onSkip: () => Promise<unknown> }): JSX.Element {
  const [busy, setBusy] = useState(false);
  return (
    <div className={p('card apr')} role="group" aria-label={title}>
      <div className={p('apr-h')}>
        <G i={icon} s={14} />
        <span>{note}</span>
      </div>
      <div className={p('apr-b')}>
        <div className={p('apr-t')}>{title}</div>
        {reason ? <div className={p('apr-x')}>{reason}</div> : null}
      </div>
      <div className={p('row g8 apr-f')}>
        <Btn kind="white" onClick={onOpen}>
          Open the Form
        </Btn>
        <Btn
          kind="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onSkip().finally(() => setBusy(false));
          }}
        >
          Not Now
        </Btn>
      </div>
    </div>
  );
}
const Kept = ({ ok, children, note }: { ok: boolean; children: string; note: string }): JSX.Element => (
  <div className={p('card done')} role="status">
    <span style={{ color: 'var(--t2)' }}>
      <G i={ok ? 'check' : 'x'} s={14} />
    </span>
    <span>{children}</span>
    <span className={p('muted')} style={{ marginLeft: 'auto' }}>
      {note}
    </span>
  </div>
);

function Login({ r }: { r: LoginRequest }): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [subs, setSubs] = useState(false);
  const [alone, setAlone] = useState(false);
  return (
    <>
      <Need icon="key" title={`Log in to ${r.site}`} note="Needs a login" reason={r.reason} onOpen={() => setOpen(true)} onSkip={() => actions.skipLogin(r.id)} />
      {open ? (
        <FormSheet
          title={`Log In to ${r.site}`}
          lede={`Your agent never sees the password. It’s kept encrypted on this computer and typed in on ${r.site} only, after you say yes`}
          fields={[
            { key: 'username', label: 'Name or email' },
            { key: 'password', label: 'Password', secret: true },
          ]}
          onClose={() => setOpen(false)}
          onSave={async (v) => {
            const sent = await actions.submitLogin({ requestId: r.id, site: r.site, username: v.username!.trim(), password: v.password!, includeSubdomains: subs, allowUnattended: alone });
            if (sent.ok) {
              loginRequests.drop(r.id);
              setOpen(false);
            }
            return sent;
          }}
        >
          <Switch name="Its other addresses too" note={`Like shop.${r.site}`} on={subs} onChange={setSubs} />
          <Switch name="When a schedule runs it" note={alone ? 'It can log in while nobody is watching' : 'Only while you’re here to say yes'} on={alone} onChange={setAlone} />
        </FormSheet>
      ) : null}
    </>
  );
}
const Switch = ({ name, note, on, onChange }: { name: string; note: string; on: boolean; onChange: (on: boolean) => void }): JSX.Element => (
  <div className={p('ws-tg')}>
    <span className={p('two grow')}>
      <span>{name}</span>
      <small className={p('muted')}>{note}</small>
    </span>
    <Toggle label={name} on={on} onChange={onChange} />
  </div>
);

const TITLE = { secret: 'Add a key', card: 'Add a card', bank: 'Add a bank account' } as const;
const ICON: Record<SecureRequest['kind'], Glyph> = { secret: 'key', card: 'card', bank: 'receipt' };

function Secret({ r }: { r: SecureRequest }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<SavedSecret | null>(null);
  const [iban, setIban] = useState(false);
  const agent = botById(state, r.botId)?.name ?? 'your agent';
  const named = r.kind === 'secret' && r.name ? r.name : null;
  const title = named ? `Add ${named}` : TITLE[r.kind];
  useEffect(() => {
    if (!open || !named) return;
    const n = normalizeSecretName(named);
    void actions.listCredentials('secret.list').then((l) => setSaved((l ?? []).find((s) => n.ok && s.name === n.name) ?? null));
  }, [open, named, actions]);
  const done = (sent: { ok: true } | { ok: false; message: string }): typeof sent => {
    if (sent.ok) {
      secureRequests.drop(r.id);
      setOpen(false);
    }
    return sent;
  };
  const nick = { key: 'nickname', label: 'What agents call it', optional: true, hint: 'They see this and the last 4 digits, nothing else' };
  return (
    <>
      <Need icon={ICON[r.kind]} title={title} note={r.kind === 'secret' ? 'Needs a key' : r.kind === 'card' ? 'Needs a card' : 'Needs a bank account'} reason={r.reason} onOpen={() => setOpen(true)} onSkip={() => actions.skipSecure(r.id)} />
      {!open ? null : r.kind === 'secret' ? (
        <FormSheet
          title={title}
          lede={`${agent} never sees it. It’s kept encrypted on this computer and handed to its commands by name`}
          fields={[
            { key: 'name', label: 'Name', value: named ?? '', placeholder: 'STRIPE_KEY' },
            { key: 'value', label: 'Key', secret: true, hint: r.whereFrom ? `Where to find it: ${r.whereFrom}` : undefined },
            { key: 'description', label: 'What it’s for', optional: true },
          ]}
          ready={(v) => normalizeSecretName(v.name ?? '').ok}
          onClose={() => setOpen(false)}
          onSave={async (v) => done(await actions.submitSecure({ requestId: r.id, secret: { name: v.name!.trim(), value: v.value!, description: (v.description ?? '').trim() } }))}
        >
          {saved ? (
            <div className={p('ws-tg')}>
              <span className={p('two grow')}>
                <span>{saved.name} is already saved</span>
                <small className={p('muted')}>Give {agent} the same one</small>
              </span>
              <Btn onClick={() => void actions.submitSecure({ requestId: r.id, secret: { name: saved.name, useSaved: true } }).then(done)}>Use It</Btn>
            </div>
          ) : null}
        </FormSheet>
      ) : r.kind === 'card' ? (
        <FormSheet
          title={title}
          lede={`${agent} never sees the number. It’s kept encrypted here and filled in only after you say yes at the checkout`}
          fields={[
            { key: 'number', label: 'Card number', numeric: true, placeholder: '1234 1234 1234 1234', shape: groupCardNumber },
            { key: 'expiry', label: 'Expires', numeric: true, placeholder: 'MM/YY' },
            { key: 'postcode', label: 'Billing ZIP', half: true, optional: true },
            { key: 'cardholder', label: 'Name on the card', optional: true },
            nick,
          ]}
          ready={(v) => luhnValid(digitsOnly(v.number ?? ''))}
          onClose={() => setOpen(false)}
          onSave={async (v) => done(await actions.submitSecure({ requestId: r.id, card: { number: digitsOnly(v.number ?? ''), expiry: v.expiry!.trim(), postcode: (v.postcode ?? '').trim(), cardholder: (v.cardholder ?? '').trim(), nickname: (v.nickname ?? '').trim() || nameCard(v.number ?? '') } }))}
        >
          <small className={p('muted')}>The security code is never saved. A checkout that wants it asks on the payment’s own card</small>
        </FormSheet>
      ) : (
        <FormSheet
          key={String(iban)}
          title={title}
          lede={`${agent} never sees the numbers. They’re kept encrypted here and filled in only after you say yes`}
          fields={
            iban
              ? [{ key: 'holder', label: 'Account holder' }, { key: 'iban', label: 'IBAN' }, { key: 'swift', label: 'SWIFT or BIC', optional: true }, nick]
              : [{ key: 'holder', label: 'Account holder' }, { key: 'routing', label: 'Routing number', numeric: true }, { key: 'account', label: 'Account number', numeric: true, secret: true, half: true }, nick]
          }
          onClose={() => setOpen(false)}
          onSave={async (v) => done(await actions.submitSecure({ requestId: r.id, bank: { holder: v.holder!.trim(), routing: (v.routing ?? '').trim(), account: (v.account ?? '').trim(), iban: (v.iban ?? '').trim(), swift: (v.swift ?? '').trim(), nickname: (v.nickname ?? '').trim() } }))}
        >
          <button type="button" className={p('link')} style={{ alignSelf: 'flex-start' }} onClick={() => setIban(!iban)}>
            {iban ? 'Use a Routing Number' : 'Use an IBAN'}
          </button>
        </FormSheet>
      )}
    </>
  );
}
function nameCard(number: string): string {
  const d = digitsOnly(number);
  const b = cardBrand(d);
  return `${b && b !== 'card' ? BRAND_LABELS[b] : 'Card'} ${d.slice(-4)}`;
}

/** What one job asked you to type: still waiting, or how it ended. */
export function SecureCards({ runId, calls }: { runId: string; calls: readonly ToolCall[] }): JSX.Element | null {
  const logins = useLoginRequests().filter((r) => r.runId === runId);
  const secure = useSecureRequests().filter((r) => r.runId === runId);
  return (
    <>
      {calls.map((c) => {
        const tool = c.tool.split(/[/.]/).pop();
        if (tool === 'request_login') {
          const d = finishedLoginRequest(c.argsJson, c.resultJson);
          return d ? (
            <Kept key={c.id} ok={d.state === 'saved'} note={d.state === 'saved' ? 'Saved' : d.state === 'skipped' ? 'Not saved' : d.state === 'expired' ? 'Not filled in' : 'Stopped'}>
              {`Log in to ${d.site}${d.state === 'saved' && d.username ? `, as ${d.username}` : ''}`}
            </Kept>
          ) : null;
        }
        if (!isSecureRequestTool(c.tool)) return null;
        const d = finishedSecureRequest(c.tool, c.argsJson, c.resultJson);
        if (!d) return null;
        const last4 = d.state === 'saved' && d.kind !== 'secret' ? ` ending ${d.last4}` : '';
        return (
          <Kept key={c.id} ok={d.state === 'saved'} note={d.state === 'saved' ? 'Saved' : d.state === 'skipped' ? 'Not saved' : d.state === 'expired' ? 'Not filled in' : 'Stopped'}>
            {d.state === 'saved' ? (d.kind === 'secret' ? `${d.name}. Your agent uses it by name` : `${d.nickname || (d.kind === 'card' ? d.brand || 'Card' : 'Bank account')}${last4}`) : TITLE[d.kind]}
          </Kept>
        );
      })}
      {logins.map((r) => (
        <Login key={r.id} r={r} />
      ))}
      {secure.map((r) => (
        <Secret key={r.id} r={r} />
      ))}
    </>
  );
}
