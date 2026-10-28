import { useEffect, useId, useState } from 'react';
import {
  BRAND_LABELS,
  cardBrand,
  digitsOnly,
  luhnValid,
  normalizeSecretName,
  type SavedBankAccount,
  type SavedCard,
  type SavedSecret,
  type SecureRequest,
  type ToolCall,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { finishedSecureRequest, isSecureRequestTool, secureRequests, useSecureRequests, type FinishedSecureRequest } from '../lib/secureRequests.js';
import { BankIcon, CardIcon, Check, Eye, EyeOff, KeyIcon, Lock, Spinner } from './Icon.js';
import { SharedModal } from './SharedModal.js';
import './logins.css';
import './credentials.css';

/*
 * THE SECURE FORMS FOR KEYS, CARDS AND BANK ACCOUNTS (server/src/credentials.ts).
 *
 * An agent that needs one asks with one short line, and its run waits. Under
 * that run, a card: "Add STRIPE_KEY — Opens a secure form — Open". The form
 * is a small dialog in this window; Save sends the value to the daemon
 * (`secure.submit`), which puts it in the encrypted vault. It is never a
 * message in the thread, never part of the run, and cleared from this window
 * the moment it is sent. The agent hears back a name, or a nickname and the
 * last 4 digits, and carries on.
 *
 * The same forms are Settings › Passwords & keys' New and Edit.
 *
 * Neutral all the way through, like the login form: the person is handing
 * the agent something, not approving an act, so none of the gold approvals use.
 */

/** Mounted once beside the app: keeps the waiting requests, for every window and workspace switch. */
export function SecureRequestsListener(): null {
  const actions = useActions();
  const state = useAppState();
  const workspace = state.activeWorkspaceId;
  useEffect(() => {
    let live = true;
    void actions.secureRequests().then((list) => {
      if (live) secureRequests.set(list);
    });
    /* On a server several people use the event carries nothing; each window asks for its own requests. */
    const off = actions.listen('secure.requests', () => {
      void actions.secureRequests().then((list) => {
        if (live) secureRequests.set(list);
      });
    });
    return () => {
      live = false;
      off();
    };
  }, [actions, workspace]);
  return null;
}

/* ------------------------------------------------------------------ */
/* The cards in the conversation                                       */
/* ------------------------------------------------------------------ */

const TITLE: Record<SecureRequest['kind'], (r: { name: string | null }) => string> = {
  secret: (r) => (r.name ? `Add ${r.name}` : 'Add a key'),
  card: () => 'Add a card',
  bank: () => 'Add a bank account',
};

function Tile({ kind }: { kind: SecureRequest['kind'] }): JSX.Element {
  return (
    <span className="sfc__tile" aria-hidden="true">
      {kind === 'secret' ? <KeyIcon size={15} /> : kind === 'card' ? <CardIcon size={15} /> : <BankIcon size={15} />}
    </span>
  );
}

/** The cards for one run: the requests still waiting, then the ones that ended. */
export function SecureRequestCards({ runId, toolCalls }: { runId: string; toolCalls: readonly ToolCall[] }): JSX.Element | null {
  const waiting = useSecureRequests().filter((r) => r.runId === runId);
  const ended = toolCalls
    .filter((c) => isSecureRequestTool(c.tool))
    .map((c) => ({ id: c.id, done: finishedSecureRequest(c.tool, c.argsJson, c.resultJson) }))
    .filter((c): c is { id: string; done: FinishedSecureRequest } => c.done !== null);
  if (waiting.length === 0 && ended.length === 0) return null;
  return (
    <div className="sfc-list">
      {ended.map((c) => (
        <EndedCard key={c.id} done={c.done} />
      ))}
      {waiting.map((r) => (
        <WaitingCard key={r.id} request={r} />
      ))}
    </div>
  );
}

function WaitingCard({ request }: { request: SecureRequest }): JSX.Element {
  const actions = useActions();
  const [open, setOpen] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const title = TITLE[request.kind](request);
  const done = (): void => {
    secureRequests.drop(request.id);
    setOpen(false);
  };
  const lede = (
    <>Your agent never sees it. It is kept encrypted on this computer{request.kind === 'secret' ? ', and passed to this agent’s commands by name.' : ', and filled in only after you say yes at the checkout.'}</>
  );
  return (
    <section className="sfc" aria-label={title}>
      <Tile kind={request.kind} />
      <div className="sfc__text">
        <h3 className="sfc__title">{title}</h3>
        <p className="sfc__sub">Opens a secure form</p>
        {request.reason ? <p className="sfc__reason">{request.reason}</p> : null}
      </div>
      <div className="sfc__actions">
        <button
          type="button"
          className="btn btn--quiet btn--sm"
          disabled={skipping}
          onClick={() => {
            setSkipping(true);
            void actions.skipSecure(request.id).finally(() => setSkipping(false));
          }}
        >
          Not now
        </button>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => setOpen(true)}>
          Open
        </button>
      </div>
      {open && request.kind === 'secret' ? (
        <SecretForm
          title={title}
          lede={lede}
          initial={{ name: request.name ?? '' }}
          {...(request.whereFrom ? { whereFrom: request.whereFrom } : {})}
          offerSaved
          forAgentId={request.botId}
          onClose={() => setOpen(false)}
          onSave={async (form) => {
            const sent = await actions.submitSecure({
              requestId: request.id,
              secret: form.useSaved ? { name: form.name, useSaved: true } : { name: form.name, value: form.value, description: form.description },
            });
            if (sent.ok) done();
            return sent;
          }}
        />
      ) : null}
      {open && request.kind === 'card' ? (
        <CardForm
          title={title}
          lede={lede}
          initial={{}}
          onClose={() => setOpen(false)}
          onSave={async (form) => {
            const sent = await actions.submitSecure({ requestId: request.id, card: form });
            if (sent.ok) done();
            return sent;
          }}
        />
      ) : null}
      {open && request.kind === 'bank' ? (
        <BankForm
          title={title}
          lede={lede}
          initial={{}}
          onClose={() => setOpen(false)}
          onSave={async (form) => {
            const sent = await actions.submitSecure({ requestId: request.id, bank: form });
            if (sent.ok) done();
            return sent;
          }}
        />
      ) : null}
    </section>
  );
}

function EndedCard({ done }: { done: FinishedSecureRequest }): JSX.Element {
  const title =
    done.state === 'saved'
      ? done.kind === 'secret'
        ? done.name
        : done.nickname || (done.kind === 'card' ? 'Card' : 'Bank account')
      : TITLE[done.kind]({ name: done.name });
  const line =
    done.state === 'saved'
      ? done.kind === 'secret'
        ? 'Saved · your agent uses it by name'
        : done.kind === 'card'
          ? `Saved · ${done.brand || 'Card'} •••• ${done.last4}`
          : `Saved · •••• ${done.last4}`
      : done.state === 'skipped'
        ? 'Not saved'
        : done.state === 'expired'
          ? 'Not filled in'
          : 'Stopped';
  return (
    <section className={`sfc sfc--done${done.state === 'saved' ? ' sfc--saved' : ''}`} aria-label={title}>
      <Tile kind={done.kind} />
      <div className="sfc__text">
        <h3 className={`sfc__title${done.kind === 'secret' && done.state === 'saved' ? ' sfc__title--mono' : ''}`}>{title}</h3>
        <p className="sfc__sub">
          {done.state === 'saved' ? <Check size={12} /> : null}
          {line}
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* The forms                                                           */
/* ------------------------------------------------------------------ */

type SaveResult = { ok: true } | { ok: false; message: string };

function FormFooter({ error, busy, ready, onClose, onSave, label = 'Save' }: { error: string | null; busy: boolean; ready: boolean; onClose: () => void; onSave: () => void; label?: string }): JSX.Element {
  return (
    <>
      {error ? <p className="shm__status shm__status--bad">{error}</p> : null}
      <button type="button" className="btn btn--quiet" onClick={onClose}>
        Cancel
      </button>
      <button type="button" className="btn btn--primary" disabled={!ready || busy} onClick={onSave}>
        {busy ? <Spinner /> : <Lock size={13} />}
        {busy ? 'Saving…' : label}
      </button>
    </>
  );
}

/** A value box that shows dots until the eye is pressed. */
function HiddenField({ value, onChange, placeholder, label, mono = true, autoFocus = false }: { value: string; onChange: (v: string) => void; placeholder?: string; label: string; mono?: boolean; autoFocus?: boolean }): JSX.Element {
  const [shown, setShown] = useState(false);
  return (
    <span className="lgf__pw">
      <input
        className={`field${mono ? ' crf__mono' : ''}`}
        type={shown ? 'text' : 'password'}
        value={value}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        placeholder={placeholder}
        aria-label={label}
        data-autofocus={autoFocus ? '' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className="btn btn--quiet btn--sm lgf__eye" aria-label={shown ? `Hide the ${label.toLowerCase()}` : `Show the ${label.toLowerCase()}`} aria-pressed={shown} onClick={() => setShown((v) => !v)}>
        {shown ? <EyeOff /> : <Eye />}
      </button>
    </span>
  );
}

export interface SecretFormValues {
  name: string;
  value: string;
  description: string;
  agents?: string[];
  allCommands?: boolean;
  connectors?: string[];
  useSaved?: boolean;
}

export function SecretForm({
  title,
  lede,
  initial,
  editing,
  whereFrom,
  offerSaved,
  forAgentId,
  agentPicker,
  onSave,
  onClose,
  extra,
}: {
  title: string;
  lede?: JSX.Element | string;
  initial: Partial<Pick<SavedSecret, 'name' | 'description' | 'agents' | 'allCommands' | 'connectors'>>;
  editing?: boolean;
  /** Where the agent said to get one. */
  whereFrom?: string;
  /** In a request: a key with this name already saved can be given to the agent without typing it again. */
  offerSaved?: boolean;
  /** In a request: the agent asking, so "Use the saved one" can say who gets it. */
  forAgentId?: string;
  /** Settings: which agents may use it. */
  agentPicker?: boolean;
  onSave: (values: SecretFormValues) => Promise<SaveResult>;
  onClose: () => void;
  extra?: JSX.Element | null;
}): JSX.Element {
  const id = useId();
  const actions = useActions();
  const state = useAppState();
  const [name, setName] = useState(initial.name ?? '');
  const [value, setValue] = useState('');
  const [description, setDescription] = useState(initial.description ?? '');
  const [agents, setAgents] = useState<string[]>(initial.agents ?? []);
  const [allCommands, setAllCommands] = useState(initial.allCommands === true);
  const [connectors, setConnectors] = useState<string[]>(initial.connectors ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedSecret[]>([]);

  useEffect(() => {
    if (!offerSaved) return;
    void actions.listCredentials('secret.list').then((list) => setSaved(list ?? []));
  }, [actions, offerSaved]);

  const named = normalizeSecretName(name);
  const existing = offerSaved && named.ok ? saved.find((s) => s.name === named.name) : undefined;
  const ready = name.trim() !== '' && (editing || value !== '');
  const send = async (values: SecretFormValues): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await onSave(values);
    setBusy(false);
    if (result.ok) setValue('');
    else setError(result.message);
  };
  const save = (): void => {
    if (!ready) return;
    void send({ name: name.trim(), value, description: description.trim(), ...(agentPicker ? { agents, allCommands, connectors } : {}) });
  };

  return (
    <SharedModal title={title} lede={lede} labelId={`${id}-title`} width="narrow" onClose={onClose} footer={<FormFooter error={error} busy={busy} ready={ready} onClose={onClose} onSave={save} />}>
      <form
        className="lgf"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {existing ? (
          <div className="crf__saved">
            <span>
              {(() => {
                const others = existing.agents.filter((a) => a !== forAgentId).map((a) => state.bots.find((b) => b.id === a)?.name ?? 'another agent');
                const to = state.bots.find((b) => b.id === forAgentId)?.name ?? 'this agent';
                return (
                  <>
                    <span className="crf__mono">{existing.name}</span> is already saved
                    {others.length ? ` and used by ${others.join(', ')}` : ''}. “Use the saved one” gives it to {to} too.
                  </>
                );
              })()}
            </span>
            <button type="button" className="btn btn--quiet btn--sm" disabled={busy} onClick={() => void send({ name: existing.name, value: '', description: '', useSaved: true })}>
              Use the saved one
            </button>
          </div>
        ) : null}
        <label className="stack">
          <span className="label">Name</span>
          <input className="field crf__mono" value={name} spellCheck={false} autoCapitalize="characters" placeholder="STRIPE_KEY" onChange={(e) => setName(e.target.value)} />
          {name.trim() && !named.ok ? <span className="hint">{named.reason}</span> : name.trim() && named.ok && named.name !== name.trim() ? <span className="hint">Saved as {named.name}</span> : null}
        </label>
        <label className="stack">
          <span className="label">Value</span>
          <HiddenField value={value} onChange={setValue} label="Value" placeholder={editing ? 'Unchanged' : 'Paste it here'} autoFocus={Boolean(initial.name) && !editing} />
          {whereFrom ? <span className="hint">Where to find it: {whereFrom}</span> : null}
        </label>
        <label className="stack">
          <span className="label">What it is for</span>
          <input className="field" value={description} placeholder="Optional" onChange={(e) => setDescription(e.target.value)} />
        </label>
        {agentPicker && state.bots.length > 0 ? (
          <fieldset className="crf__agents">
            <legend className="label">Agents that can use it</legend>
            {state.bots.map((b) => (
              <label key={b.id} className="check check--wide">
                <input type="checkbox" checked={agents.includes(b.id)} onChange={(e) => setAgents((list) => (e.target.checked ? [...list, b.id] : list.filter((a) => a !== b.id)))} />
                <span className="check__label">{b.name}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {agentPicker ? (
          <>
            <label className="check check--wide crf__every">
              <input type="checkbox" checked={allCommands} onChange={(e) => setAllCommands(e.target.checked)} />
              <span className="check__label">Pass it to every command</span>
            </label>
            <p className="hint">
              {allCommands
                ? 'Every command these agents run gets it, even one that does not name it, and each such command asks you first.'
                : 'Off: a command gets it only when it names it, like $' + (named.ok ? named.name : 'NAME') + '. Each one asks you first.'}
            </p>
          </>
        ) : null}
        {agentPicker && state.connectors.some((c) => c.transport === 'stdio') ? (
          <fieldset className="crf__agents">
            <legend className="label">Connectors that get it</legend>
            {[...new Map(state.connectors.filter((c) => c.transport === 'stdio').map((c) => [c.kind, c.label])).entries()].map(([kind, label]) => (
              <label key={kind} className="check check--wide">
                <input type="checkbox" checked={connectors.includes(kind)} onChange={(e) => setConnectors((list) => (e.target.checked ? [...list, kind] : list.filter((k) => k !== kind)))} />
                <span className="check__label">{label}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        {extra}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </SharedModal>
  );
}

export interface CardFormValues {
  nickname: string;
  cardholder: string;
  number?: string;
  expiry: string;
  postcode: string;
}

/** "4242424242424242" -> "4242 4242 4242 4242"; American Express as 4-6-5. */
export function groupCardNumber(raw: string): string {
  const d = digitsOnly(raw).slice(0, 19);
  if (/^3[47]/.test(d)) return [d.slice(0, 4), d.slice(4, 10), d.slice(10, 15)].filter(Boolean).join(' ');
  return d.replace(/(.{4})/g, '$1 ').trim();
}

export function CardForm({
  title,
  lede,
  initial,
  onSave,
  onClose,
  extra,
}: {
  title: string;
  lede?: JSX.Element | string;
  /** On an edit: the saved card, whose number stays unless a new one is typed. */
  initial: Partial<SavedCard>;
  onSave: (values: CardFormValues) => Promise<SaveResult>;
  onClose: () => void;
  extra?: JSX.Element | null;
}): JSX.Element {
  const id = useId();
  const editing = Boolean(initial.id);
  const [nickname, setNickname] = useState(initial.nickname ?? '');
  const [cardholder, setCardholder] = useState('');
  const [number, setNumber] = useState('');
  const [expiry, setExpiry] = useState(initial.expMonth ? `${String(initial.expMonth).padStart(2, '0')}/${String(initial.expYear).slice(-2)}` : '');
  const [postcode, setPostcode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digits = digitsOnly(number);
  const brand = digits.length >= 2 ? cardBrand(digits) : null;
  const numberOk = editing && digits === '' ? true : luhnValid(digits);
  const ready = numberOk && expiry.trim() !== '' && (editing || digits !== '');
  const save = async (): Promise<void> => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const result = await onSave({
      nickname: nickname.trim(),
      cardholder: cardholder.trim(),
      ...(digits ? { number: digits } : {}),
      expiry: expiry.trim(),
      postcode: postcode.trim(),
    });
    setBusy(false);
    if (result.ok) setNumber('');
    else setError(result.message);
  };

  return (
    <SharedModal title={title} lede={lede} labelId={`${id}-title`} width="narrow" onClose={onClose} footer={<FormFooter error={error} busy={busy} ready={ready} onClose={onClose} onSave={() => void save()} />}>
      <form
        className="lgf"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="stack">
          <span className="label">Card number</span>
          <span className="crf__num">
            <input
              className="field crf__mono"
              value={groupCardNumber(number)}
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              placeholder={editing && initial.last4 ? `•••• ${initial.last4} · unchanged` : '1234 1234 1234 1234'}
              data-autofocus=""
              onChange={(e) => setNumber(e.target.value)}
            />
            {brand && brand !== 'card' ? <span className="crf__brand">{BRAND_LABELS[brand]}</span> : null}
          </span>
          {digits.length >= 12 && !numberOk ? <span className="hint">Check the digits: that number is not quite right.</span> : null}
        </label>
        <div className="crf__row">
          <label className="stack">
            <span className="label">Expiry</span>
            <input className="field crf__mono" value={expiry} inputMode="numeric" autoComplete="off" placeholder="MM/YY" onChange={(e) => setExpiry(e.target.value)} />
          </label>
          <label className="stack">
            <span className="label">Billing postcode</span>
            <input className="field" value={postcode} autoComplete="off" placeholder={editing ? 'Unchanged' : 'ZIP or postcode'} onChange={(e) => setPostcode(e.target.value)} />
          </label>
        </div>
        <label className="stack">
          <span className="label">Name on the card</span>
          <input className="field" value={cardholder} autoComplete="off" placeholder={editing ? 'Unchanged' : ''} onChange={(e) => setCardholder(e.target.value)} />
        </label>
        <label className="stack">
          <span className="label">Nickname</span>
          <input className="field" value={nickname} placeholder={brand && brand !== 'card' ? `${BRAND_LABELS[brand]} ${digits.slice(-4)}` : 'Work Visa'} onChange={(e) => setNickname(e.target.value)} />
          <span className="hint">What your agents call it. They see this and the last 4 digits, nothing else.</span>
        </label>
        <p className="hint crf__cvc-note">No security code is saved. When a checkout asks for one, you type it on the payment’s approval card.</p>
        {extra}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </SharedModal>
  );
}

export interface BankFormValues {
  nickname: string;
  holder: string;
  routing: string;
  account: string;
  iban: string;
  swift: string;
}

export function BankForm({
  title,
  lede,
  initial,
  onSave,
  onClose,
  extra,
}: {
  title: string;
  lede?: JSX.Element | string;
  initial: Partial<SavedBankAccount>;
  onSave: (values: BankFormValues) => Promise<SaveResult>;
  onClose: () => void;
  extra?: JSX.Element | null;
}): JSX.Element {
  const id = useId();
  const editing = Boolean(initial.id);
  const [nickname, setNickname] = useState(initial.nickname ?? '');
  const [holder, setHolder] = useState('');
  const [routing, setRouting] = useState('');
  const [account, setAccount] = useState('');
  const [iban, setIban] = useState('');
  const [swift, setSwift] = useState('');
  const [more, setMore] = useState(Boolean(initial.hasIban));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = editing || (holder.trim() !== '' && ((routing.trim() !== '' && account.trim() !== '') || iban.trim() !== ''));
  const save = async (): Promise<void> => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const result = await onSave({ nickname: nickname.trim(), holder: holder.trim(), routing: routing.trim(), account: account.trim(), iban: iban.trim(), swift: swift.trim() });
    setBusy(false);
    if (result.ok) {
      setAccount('');
      setIban('');
    } else setError(result.message);
  };
  const unchanged = editing ? 'Unchanged' : '';

  return (
    <SharedModal title={title} lede={lede} labelId={`${id}-title`} width="narrow" onClose={onClose} footer={<FormFooter error={error} busy={busy} ready={ready} onClose={onClose} onSave={() => void save()} />}>
      <form
        className="lgf"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="stack">
          <span className="label">Account holder</span>
          <input className="field" value={holder} autoComplete="off" placeholder={unchanged} data-autofocus="" onChange={(e) => setHolder(e.target.value)} />
        </label>
        <div className="crf__row">
          <label className="stack">
            <span className="label">Routing number or sort code</span>
            <input className="field crf__mono" value={routing} inputMode="numeric" autoComplete="off" placeholder={unchanged} onChange={(e) => setRouting(e.target.value)} />
          </label>
          <label className="stack">
            <span className="label">Account number</span>
            <HiddenField value={account} onChange={setAccount} label="Account number" placeholder={editing && initial.last4 ? `•••• ${initial.last4}` : ''} />
          </label>
        </div>
        {more ? (
          <div className="crf__row">
            <label className="stack">
              <span className="label">IBAN</span>
              <input className="field crf__mono" value={iban} autoComplete="off" placeholder={editing && initial.hasIban ? 'Unchanged' : 'Optional'} onChange={(e) => setIban(e.target.value)} />
            </label>
            <label className="stack">
              <span className="label">SWIFT / BIC</span>
              <input className="field crf__mono" value={swift} autoComplete="off" placeholder="Optional" onChange={(e) => setSwift(e.target.value)} />
            </label>
          </div>
        ) : (
          <button type="button" className="linkish crf__more" onClick={() => setMore(true)}>
            Add an IBAN or SWIFT code
          </button>
        )}
        <label className="stack">
          <span className="label">Nickname</span>
          <input className="field" value={nickname} placeholder="Payroll account" onChange={(e) => setNickname(e.target.value)} />
          <span className="hint">What your agents call it. They see this and the last 4 digits, nothing else.</span>
        </label>
        {extra}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </SharedModal>
  );
}
