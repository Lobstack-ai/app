import { useCallback, useEffect, useState } from 'react';
import {
  BRAND_LABELS,
  SECRETS_PROMISE,
  maskedLast4,
  type MethodResults,
  type SavedBankAccount,
  type SavedCard,
  type SavedSecret,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative } from '../lib/format.js';
import { copyText } from '../lib/clipboard.js';
import { useSlidingIndicator } from '../lib/indicator.js';
import { BankIcon, CardIcon, CopyIcon, Eye, KeyIcon, Pencil, Plus, Trash } from '../components/Icon.js';
import { BankForm, CardForm, SecretForm, groupCardNumber } from '../components/CredentialForms.js';
import { LoginsTab } from './Logins.js';
import '../components/logins.css';
import '../components/credentials.css';

/*
 * Settings › Passwords & keys: everything an agent can use without seeing it.
 *
 *   Logins         website logins (Logins.tsx)
 *   Keys           API keys and other secret values, used by name in commands
 *   Cards          payment cards, filled at a checkout after a yes each time
 *   Bank accounts  filled into payroll or direct deposit forms, the same way
 *
 * The tab's id is still `logins`, so every link to Settings › Logins lands
 * here. Lists show names, nicknames and the last 4 digits. Reveal is behind
 * a confirm, asks the daemon only while this window has focus, answers the
 * workspace owner only, and forgets the value after thirty seconds or when
 * the window loses focus.
 */

export type PasswordsSection = 'logins' | 'keys' | 'cards' | 'banks';

export const PASSWORDS_SECTIONS: ReadonlyArray<{ id: PasswordsSection; label: string }> = [
  { id: 'logins', label: 'Logins' },
  { id: 'keys', label: 'Keys' },
  { id: 'cards', label: 'Cards' },
  { id: 'banks', label: 'Bank accounts' },
];

const REVEAL_MS = 30_000;

export function PasswordsTab({ initial = 'logins' }: { initial?: PasswordsSection }): JSX.Element {
  const [section, setSection] = useState<PasswordsSection>(initial);
  const seg = useSlidingIndicator<HTMLDivElement>(section);
  return (
    <>
      <p className="hint hint--strong crs__promise">{SECRETS_PROMISE}</p>
      <div className="segmented crs__tabs" role="radiogroup" aria-label="Show" ref={seg}>
        {PASSWORDS_SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={section === s.id}
            className={`segmented__btn${section === s.id ? ' is-on' : ''}`}
            onClick={() => setSection(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      {section === 'logins' ? <LoginsTab /> : null}
      {section === 'keys' ? <KeysSection /> : null}
      {section === 'cards' ? <CardsSection /> : null}
      {section === 'banks' ? <BanksSection /> : null}
    </>
  );
}

/** Reload a list on mount and whenever the daemon says something changed. */
function useList<M extends 'secret.list' | 'card.list' | 'bank.list'>(method: M) {
  const actions = useActions();
  const [list, setList] = useState<MethodResults[M] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback((): void => {
    void actions.listCredentials(method).then((l) => {
      setList(l);
      setLoaded(true);
    });
  }, [actions, method]);
  useEffect(() => {
    load();
    return actions.listen('credentials.changed', load);
  }, [actions, load]);
  return { list, loaded, load };
}

/* ------------------------------------------------------------------ */
/* One row, and the parts every section shares                          */
/* ------------------------------------------------------------------ */

function Row({
  icon,
  title,
  mono,
  sub,
  chips,
  what,
  onEdit,
  onDelete,
  deleteNote,
}: {
  icon: JSX.Element;
  title: string;
  mono?: boolean;
  sub: string;
  chips: Array<string | null | false>;
  what: string;
  onEdit: () => void;
  onDelete: () => void;
  deleteNote: string;
}): JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const shown = chips.filter((c): c is string => typeof c === 'string' && c !== '');
  return (
    <li className="lgs__row">
      <span className="lgs__initial" aria-hidden="true">
        {icon}
      </span>
      <span className="lgs__who">
        <span className={`lgs__site${mono ? ' crf__mono' : ''}`}>{title}</span>
        <span className="lgs__user">{sub}</span>
        {shown.length ? (
          <span className="lgs__chips">
            {shown.map((c) => (
              <span className="chip" key={c}>
                {c}
              </span>
            ))}
          </span>
        ) : null}
      </span>
      {confirming ? (
        <span className="lgs__confirm" role="group" aria-label={`Delete ${what}`}>
          {deleteNote}
          <button
            type="button"
            className="btn btn--danger-solid btn--sm"
            onClick={() => {
              setConfirming(false);
              onDelete();
            }}
          >
            Delete
          </button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirming(false)}>
            Keep
          </button>
        </span>
      ) : (
        <span className="lgs__actions">
          <button type="button" className="btn btn--quiet btn--sm" aria-label={`Edit ${what}`} onClick={onEdit}>
            <Pencil size={13} />
            Edit
          </button>
          <button type="button" className="btn btn--quiet btn--sm" aria-label={`Delete ${what}`} onClick={() => setConfirming(true)}>
            <Trash size={13} />
          </button>
        </span>
      )}
    </li>
  );
}

function Bar({ placeholder, query, setQuery, label, onNew }: { placeholder: string; query: string; setQuery: (q: string) => void; label: string; onNew: () => void }): JSX.Element {
  return (
    <div className="lgs__bar">
      <input className="field" type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)} />
      <button type="button" className="btn btn--primary" onClick={onNew}>
        <Plus size={13} />
        {label}
      </button>
    </div>
  );
}

/**
 * Reveal, behind a confirm. The value is asked for only after the person
 * says yes, only while this window has focus, and is forgotten after thirty
 * seconds or the moment the window loses focus.
 */
export function RevealStrip({
  label,
  masked,
  confirmText,
  fetch,
}: {
  label: string;
  /** What shows until revealed: dots, or the masked number. */
  masked: string;
  confirmText: string;
  fetch: () => Promise<{ ok: true; text: string } | { ok: false; message: string }>;
}): JSX.Element {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (revealed === null) return undefined;
    const t = setTimeout(() => setRevealed(null), REVEAL_MS);
    const hide = (): void => setRevealed(null);
    globalThis.addEventListener?.('blur', hide);
    return () => {
      clearTimeout(t);
      globalThis.removeEventListener?.('blur', hide);
    };
  }, [revealed]);

  const show = async (): Promise<void> => {
    setAsking(false);
    if (typeof document !== 'undefined' && !document.hasFocus()) {
      setNote('Click into this window first.');
      return;
    }
    const got = await fetch();
    if (got.ok) {
      setNote(null);
      setRevealed(got.text);
    } else setNote(got.message);
  };

  return (
    <div className="lgf__extra">
      <span className="label">{label}</span>
      <div className="lgf__secret">
        <span className="lgf__revealed crf__mono" aria-live="polite">
          {revealed ?? masked}
        </span>
        {revealed !== null ? (
          <>
            <button type="button" className="btn btn--quiet btn--sm" onClick={() => setRevealed(null)}>
              <Eye size={13} />
              Hide
            </button>
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              onClick={() => void copyText(revealed).then((ok) => setNote(ok ? 'Copied.' : 'Could not copy.'))}
            >
              <CopyIcon size={13} />
              Copy
            </button>
          </>
        ) : asking ? null : (
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setAsking(true)}>
            <Eye size={13} />
            Reveal
          </button>
        )}
      </div>
      {asking ? (
        <div className="crs__ask" role="group" aria-label="Reveal">
          <span>{confirmText}</span>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => void show()}>
            Show it
          </button>
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </div>
      ) : null}
      {note ? <p className="hint">{note}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Keys                                                                */
/* ------------------------------------------------------------------ */

export function KeysSection(): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const { list, loaded, load } = useList('secret.list');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<SavedSecret | 'new' | null>(null);
  const q = query.trim().toLowerCase();
  const all = list ?? [];
  const shown = all.filter((s) => !q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
  const agentsLine = (s: SavedSecret): string =>
    s.agents.length === 0 ? 'No agent can use it yet' : s.agents.length === 1 ? `Used by ${botById(state, s.agents[0]!)?.name ?? '1 agent'}` : `Used by ${s.agents.length} agents`;

  return (
    <section className="sect">
      <p className="hint">
        API keys and tokens your agents use by name. An agent writes <span className="crf__mono">$STRIPE_KEY</span> in a command
        and the app passes the value in when it runs. Only the agents ticked on a key can use it.
      </p>
      <Bar placeholder="Search keys" query={query} setQuery={setQuery} label="New key" onNew={() => setEditing('new')} />
      {!loaded ? null : all.length === 0 ? (
        <p className="lgs__empty">No keys saved yet. When an agent needs one, it asks you in the conversation.</p>
      ) : shown.length === 0 ? (
        <p className="lgs__empty">No key matches “{query}”.</p>
      ) : (
        <ul className="lgs__list">
          {shown.map((s) => (
            <Row
              key={s.id}
              icon={<KeyIcon size={14} />}
              title={s.name}
              mono
              sub={s.description || 'No description'}
              chips={[agentsLine(s), s.allCommands && 'every command', s.connectors.length > 0 && `${s.connectors.length} connector${s.connectors.length === 1 ? '' : 's'}`, s.lastUsedAt ? `used ${formatRelative(s.lastUsedAt)}` : null]}
              what={`the key ${s.name}`}
              onEdit={() => setEditing(s)}
              deleteNote="Delete it? Agents can no longer use it."
              onDelete={() => void actions.removeCredential('secret.remove', s.id).then((ok) => ok && load())}
            />
          ))}
        </ul>
      )}
      {editing ? (
        <SecretForm
          key={editing === 'new' ? 'new' : editing.id}
          title={editing === 'new' ? 'New key' : `Edit ${editing.name}`}
          lede={editing === 'new' ? 'Your agents never see the value. It is kept encrypted on this computer.' : undefined}
          editing={editing !== 'new'}
          initial={editing === 'new' ? {} : editing}
          agentPicker
          onClose={() => setEditing(null)}
          extra={
            editing === 'new' ? null : (
              <RevealStrip
                label="Saved value"
                masked="••••••••••••"
                confirmText="Show the value on screen for 30 seconds?"
                fetch={async () => {
                  const r = await actions.revealCredential('secret.reveal', editing.id);
                  return r.ok ? { ok: true, text: r.value.value } : r;
                }}
              />
            )
          }
          onSave={async (form) => {
            const base = editing === 'new' ? {} : { id: editing.id };
            const result = await actions.saveCredential('secret.save', {
              ...base,
              name: form.name,
              ...(form.value ? { value: form.value } : {}),
              description: form.description,
              ...(form.agents ? { agents: form.agents } : {}),
              ...(form.allCommands !== undefined ? { allCommands: form.allCommands } : {}),
              ...(form.connectors ? { connectors: form.connectors } : {}),
            });
            if (!result.ok) return result;
            setEditing(null);
            load();
            return { ok: true };
          }}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Cards                                                               */
/* ------------------------------------------------------------------ */

const expiryText = (c: Pick<SavedCard, 'expMonth' | 'expYear'>): string => `${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`;
const expired = (c: Pick<SavedCard, 'expMonth' | 'expYear'>): boolean => new Date(Date.UTC(c.expYear, c.expMonth, 1)).getTime() <= Date.now();

export function CardsSection(): JSX.Element {
  const actions = useActions();
  const { list, loaded, load } = useList('card.list');
  const [editing, setEditing] = useState<SavedCard | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const all = list ?? [];
  const q = query.trim().toLowerCase();
  const shown = all.filter((c) => !q || c.nickname.toLowerCase().includes(q) || c.last4.includes(q));

  return (
    <section className="sect">
      <p className="hint">
        Cards your agents can pay with at a checkout. They see the nickname and the last 4 digits. Every payment asks you first,
        on a card that shows the site and the amount, and the agent presses Pay only after that.
      </p>
      <Bar placeholder="Search cards" query={query} setQuery={setQuery} label="New card" onNew={() => setEditing('new')} />
      {!loaded ? null : all.length === 0 ? (
        <p className="lgs__empty">No cards saved yet.</p>
      ) : shown.length === 0 ? (
        <p className="lgs__empty">No card matches “{query}”.</p>
      ) : (
        <ul className="lgs__list">
          {shown.map((c) => (
            <Row
              key={c.id}
              icon={<CardIcon size={14} />}
              title={c.nickname}
              sub={`${BRAND_LABELS[c.brand]} ${maskedLast4(c.last4)} · Expires ${expiryText(c)}`}
              chips={[expired(c) && 'expired', c.lastUsedAt ? `used ${formatRelative(c.lastUsedAt)}` : null]}
              what={`the card ${c.nickname}`}
              onEdit={() => setEditing(c)}
              deleteNote="Delete it? Agents can no longer pay with it."
              onDelete={() => void actions.removeCredential('card.remove', c.id).then((ok) => ok && load())}
            />
          ))}
        </ul>
      )}
      {editing ? (
        <CardForm
          key={editing === 'new' ? 'new' : editing.id}
          title={editing === 'new' ? 'New card' : `Edit ${editing.nickname}`}
          lede={editing === 'new' ? 'Your agents never see the number. It is kept encrypted on this computer.' : undefined}
          initial={editing === 'new' ? {} : editing}
          onClose={() => setEditing(null)}
          extra={
            editing === 'new' ? null : (
              <RevealStrip
                label="Card number"
                masked={`•••• •••• •••• ${editing.last4}`}
                confirmText="Show the full card number on screen for 30 seconds?"
                fetch={async () => {
                  const r = await actions.revealCredential('card.reveal', editing.id);
                  return r.ok ? { ok: true, text: groupCardNumber(r.value.number) } : r;
                }}
              />
            )
          }
          onSave={async (form) => {
            const base = editing === 'new' ? {} : { id: editing.id };
            const result = await actions.saveCredential('card.save', {
              ...base,
              nickname: form.nickname,
              ...(form.number ? { number: form.number } : {}),
              ...(form.cardholder ? { cardholder: form.cardholder } : {}),
              ...(form.postcode ? { postcode: form.postcode } : {}),
              expiry: form.expiry,
            });
            if (!result.ok) return result;
            setEditing(null);
            load();
            return { ok: true };
          }}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Bank accounts                                                       */
/* ------------------------------------------------------------------ */

export function BanksSection(): JSX.Element {
  const actions = useActions();
  const { list, loaded, load } = useList('bank.list');
  const [editing, setEditing] = useState<SavedBankAccount | 'new' | null>(null);
  const [query, setQuery] = useState('');
  const all = list ?? [];
  const q = query.trim().toLowerCase();
  const shown = all.filter((b) => !q || b.nickname.toLowerCase().includes(q) || b.last4.includes(q));

  return (
    <section className="sect">
      <p className="hint">
        Accounts your agents can fill into a payroll or direct deposit form. They see the nickname and the last 4 digits, and
        every fill asks you first, on a card that shows the site.
      </p>
      <Bar placeholder="Search bank accounts" query={query} setQuery={setQuery} label="New bank account" onNew={() => setEditing('new')} />
      {!loaded ? null : all.length === 0 ? (
        <p className="lgs__empty">No bank accounts saved yet.</p>
      ) : shown.length === 0 ? (
        <p className="lgs__empty">No bank account matches “{query}”.</p>
      ) : (
        <ul className="lgs__list">
          {shown.map((b) => (
            <Row
              key={b.id}
              icon={<BankIcon size={14} />}
              title={b.nickname}
              sub={`Account ${maskedLast4(b.last4)}`}
              chips={[b.hasIban && 'IBAN saved', b.lastUsedAt ? `used ${formatRelative(b.lastUsedAt)}` : null]}
              what={`the bank account ${b.nickname}`}
              onEdit={() => setEditing(b)}
              deleteNote="Delete it? Agents can no longer fill it in."
              onDelete={() => void actions.removeCredential('bank.remove', b.id).then((ok) => ok && load())}
            />
          ))}
        </ul>
      )}
      {editing ? (
        <BankForm
          key={editing === 'new' ? 'new' : editing.id}
          title={editing === 'new' ? 'New bank account' : `Edit ${editing.nickname}`}
          lede={editing === 'new' ? 'Your agents never see the numbers. They are kept encrypted on this computer.' : undefined}
          initial={editing === 'new' ? {} : editing}
          onClose={() => setEditing(null)}
          extra={
            editing === 'new' ? null : (
              <RevealStrip
                label="Account number"
                masked={`•••• ${editing.last4}`}
                confirmText="Show the full account details on screen for 30 seconds?"
                fetch={async () => {
                  const r = await actions.revealCredential('bank.reveal', editing.id);
                  if (!r.ok) return r;
                  const v = r.value;
                  return { ok: true, text: [v.routing && `Routing ${v.routing}`, v.account && `Account ${v.account}`, v.iban && `IBAN ${v.iban}`, v.swift && `SWIFT ${v.swift}`].filter(Boolean).join(' · ') };
                }}
              />
            )
          }
          onSave={async (form) => {
            const base = editing === 'new' ? {} : { id: editing.id };
            const keep = (v: string): string | undefined => (v ? v : undefined);
            const result = await actions.saveCredential('bank.save', {
              ...base,
              nickname: form.nickname,
              ...(keep(form.holder) ? { holder: form.holder } : {}),
              ...(keep(form.routing) ? { routing: form.routing } : {}),
              ...(keep(form.account) ? { account: form.account } : {}),
              ...(keep(form.iban) ? { iban: form.iban } : {}),
              ...(keep(form.swift) ? { swift: form.swift } : {}),
            });
            if (!result.ok) return result;
            setEditing(null);
            load();
            return { ok: true };
          }}
        />
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* In the agent's own panel: which saved keys it may use                */
/* ------------------------------------------------------------------ */

/**
 * The person's saved keys, each with a tick for this agent. A tick acts at
 * once (like Learning's buttons), not with the profile's Save changes: it is
 * a grant, and a grant should not wait on an unrelated edit.
 */
export function AgentKeys({ botId }: { botId: string }): JSX.Element | null {
  const actions = useActions();
  const { list, loaded, load } = useList('secret.list');
  const [busy, setBusy] = useState<string | null>(null);
  if (!loaded || list === null) return null;
  if (list.length === 0) {
    return <p className="hint">No keys saved yet. When this agent needs one, it asks you in the conversation.</p>;
  }
  return (
    <div className="crf__agents">
      {list.map((s) => (
        <label key={s.id} className="check check--wide">
          <input
            type="checkbox"
            checked={s.agents.includes(botId)}
            disabled={busy === s.id}
            onChange={(e) => {
              setBusy(s.id);
              const agents = e.target.checked ? [...s.agents, botId] : s.agents.filter((a) => a !== botId);
              void actions.saveCredential('secret.save', { id: s.id, name: s.name, agents }).finally(() => {
                setBusy(null);
                load();
              });
            }}
          />
          <span className="check__label">
            <span className="crf__mono">{s.name}</span>
            {s.description ? <span className="hint"> · {s.description}</span> : null}
          </span>
        </label>
      ))}
      <p className="hint">A ticked key is passed to this agent’s commands and connectors by name. It never sees the value.</p>
    </div>
  );
}
