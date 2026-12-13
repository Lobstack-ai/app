import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BRAND_LABELS,
  SECRETS_PROMISE,
  maskedLast4,
  type MethodResults,
  type SavedBankAccount,
  type SavedCard,
  type SavedLogin,
  type SavedSecret,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById } from '../state/store.js';
import { formatRelative } from '../lib/format.js';
import { copyText } from '../lib/clipboard.js';
import { BankIcon, CardIcon, ChevronDown, ChevronRight, CopyIcon, Eye, Globe, KeyIcon, Plus, Search, Trash } from '../components/Icon.js';
import { OverflowMenu } from '../components/Menu.js';
import { BankForm, CardForm, SecretForm, groupCardNumber } from '../components/CredentialForms.js';
import { LoginForm } from '../components/SecureForm.js';
import { SavedExtras } from './Logins.js';
import { SectionHead } from './settings/ui.js';
import '../components/logins.css';
import '../components/credentials.css';

/*
 * Settings › Vault: everything an agent can use without seeing it, in one list.
 *
 *   Logins         website logins, typed in only on the site they were saved for
 *   Keys           API keys and other secret values, used by name in commands
 *   Cards          payment cards, filled at a checkout after a yes each time
 *   Bank accounts  filled into payroll or direct deposit forms, the same way
 *
 * "New item" at the top, filter tabs with counts and a search on one row,
 * then one list. A row says the name, a masked line -- the last 4 digits at
 * most -- and its receipt: who used it last and when, and how each use was
 * allowed (app sweep, 2026-12-13). It opens the item's own form, where
 * Reveal is: behind a confirm, asked of the daemon
 * only while this window has focus, answered to the workspace owner only,
 * forgotten after thirty seconds or when the window loses focus. Every link
 * to Settings › Logins or Passwords & keys lands here (settingsSections.ts).
 */

const REVEAL_MS = 30_000;

export type VaultKind = 'login' | 'key' | 'card' | 'bank';
export type VaultFilter = 'all' | VaultKind;

export const VAULT_FILTERS: ReadonlyArray<{ id: VaultFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'login', label: 'Logins' },
  { id: 'key', label: 'Keys' },
  { id: 'card', label: 'Cards' },
  { id: 'bank', label: 'Bank accounts' },
];

const NEW_ITEMS: ReadonlyArray<{ kind: VaultKind; label: string }> = [
  { kind: 'login', label: 'Login' },
  { kind: 'key', label: 'Key' },
  { kind: 'card', label: 'Card' },
  { kind: 'bank', label: 'Bank account' },
];

/** One line of the list, whatever it is. Never a value: names, nicknames, last 4. */
export interface VaultItem {
  kind: VaultKind;
  id: string;
  title: string;
  sub: string;
  mono?: boolean;
  /** What the search box matches. */
  haystack: string;
  /** "the login for github.com": what Delete and Edit say they act on. */
  what: string;
  /**
   * The last-use receipt: "Last used 6 hrs ago · typed in only on github.com",
   * "Not used yet". Only what the vault records: when, and for a key which
   * agents have used it; never a value.
   */
  receipt: string;
}

export interface VaultLists {
  logins: readonly SavedLogin[] | null;
  keys: readonly SavedSecret[] | null;
  cards: readonly SavedCard[] | null;
  banks: readonly SavedBankAccount[] | null;
}

const expiryText = (c: Pick<SavedCard, 'expMonth' | 'expYear'>): string => `${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`;
const expired = (c: Pick<SavedCard, 'expMonth' | 'expYear'>): boolean => new Date(Date.UTC(c.expYear, c.expMonth, 1)).getTime() <= Date.now();

const bare = (site: string): string => site.replace(/^https?:\/\//, '').replace(/^www\./, '');
const line = (...parts: Array<string | null | false | undefined>): string => parts.filter(Boolean).join(' · ');

/** "Last used 6 hrs ago", or "Not used yet". */
const lastUse = (at: string | null | undefined): string => (at ? `Last used ${formatRelative(at)}` : 'Not used yet');

/** Every saved thing as one list, in the order the filters list the kinds. */
export function vaultItems(lists: VaultLists, agentName: (id: string) => string | null = () => null): VaultItem[] {
  const items: VaultItem[] = [];
  for (const l of lists.logins ?? []) {
    items.push({
      kind: 'login',
      id: l.id,
      title: bare(l.site),
      sub: line(l.username, l.includeSubdomains && 'and its subdomains'),
      haystack: `${l.site} ${l.username}`.toLowerCase(),
      what: `the login for ${l.site}`,
      receipt: line(lastUse(l.lastUsedAt), `typed in only on ${bare(l.site)}`, !l.allowUnattended && 'never with nobody watching'),
    });
  }
  for (const k of lists.keys ?? []) {
    const who =
      k.agents.length === 0
        ? 'no agent yet'
        : k.agents.length === 1
          ? `used by ${agentName(k.agents[0]!) ?? '1 agent'}`
          : `used by ${k.agents.length} agents`;
    items.push({
      kind: 'key',
      id: k.id,
      title: k.name,
      mono: true,
      sub: line(k.description || null, who),
      haystack: `${k.name} ${k.description}`.toLowerCase(),
      what: `the key ${k.name}`,
      receipt: line(
        lastUse(k.lastUsedAt),
        (k.usedBy ?? []).length > 0 &&
          `by ${(k.usedBy ?? []).map((id) => agentName(id) ?? 'an agent').join(', ')}`,
        'agents use it by name, never see it',
      ),
    });
  }
  for (const c of lists.cards ?? []) {
    items.push({
      kind: 'card',
      id: c.id,
      title: c.nickname,
      sub: line(`${BRAND_LABELS[c.brand]} ${maskedLast4(c.last4)}`, `Expires ${expiryText(c)}`, expired(c) && 'expired'),
      haystack: `${c.nickname} ${c.last4}`.toLowerCase(),
      what: `the card ${c.nickname}`,
      receipt: line(lastUse(c.lastUsedAt), 'every use asks you first'),
    });
  }
  for (const b of lists.banks ?? []) {
    items.push({
      kind: 'bank',
      id: b.id,
      title: b.nickname,
      sub: line(`Account ${maskedLast4(b.last4)}`, b.hasIban && 'IBAN saved'),
      haystack: `${b.nickname} ${b.last4}`.toLowerCase(),
      what: `the bank account ${b.nickname}`,
      receipt: line(lastUse(b.lastUsedAt), 'every use asks you first'),
    });
  }
  return items;
}

/** How many of each, for the filter tabs. */
export function vaultCounts(items: readonly VaultItem[]): Record<VaultFilter, number> {
  const counts: Record<VaultFilter, number> = { all: items.length, login: 0, key: 0, card: 0, bank: 0 };
  for (const i of items) counts[i.kind] += 1;
  return counts;
}

export function filterVault(items: readonly VaultItem[], filter: VaultFilter, query: string): VaultItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((i) => (filter === 'all' || i.kind === filter) && (!q || i.haystack.includes(q)));
}

const EMPTY: Record<VaultFilter, string> = {
  all: 'Nothing saved yet. When an agent needs a password or a key, it asks you in the conversation.',
  login: 'No logins saved yet.',
  key: 'No keys saved yet. When an agent needs one, it asks you in the conversation.',
  card: 'No cards saved yet.',
  bank: 'No bank accounts saved yet.',
};

const DELETE_NOTE: Record<VaultKind, string> = {
  login: 'Delete it? Agents can no longer sign in with it.',
  key: 'Delete it? Agents can no longer use it.',
  card: 'Delete it? Agents can no longer pay with it.',
  bank: 'Delete it? Agents can no longer fill it in.',
};

function KindIcon({ item }: { item: VaultItem }): JSX.Element {
  if (item.kind === 'login') {
    const letter = (item.title[0] ?? '?').toUpperCase();
    return <span className="sx-vicon sx-vicon--letter">{letter}</span>;
  }
  return (
    <span className="sx-vicon">
      {item.kind === 'key' ? <KeyIcon size={15} /> : item.kind === 'card' ? <CardIcon size={15} /> : <BankIcon size={15} />}
    </span>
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
/* The list                                                            */
/* ------------------------------------------------------------------ */

/** The logins list, reloaded whenever the daemon says it changed. */
function useLogins(): { list: SavedLogin[] | null; load: () => void } {
  const actions = useActions();
  const [list, setList] = useState<SavedLogin[] | null>(null);
  const load = useCallback((): void => {
    void actions.listLogins().then((l) => setList(l ?? []));
  }, [actions]);
  useEffect(() => {
    load();
    return actions.listen('logins.changed', load);
  }, [actions, load]);
  return { list, load };
}

type Editing =
  | { kind: 'login'; item: SavedLogin | 'new' }
  | { kind: 'key'; item: SavedSecret | 'new' }
  | { kind: 'card'; item: SavedCard | 'new' }
  | { kind: 'bank'; item: SavedBankAccount | 'new' };

export function VaultTab({ initial = 'all' }: { initial?: VaultFilter }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const logins = useLogins();
  const keys = useList('secret.list');
  const cards = useList('card.list');
  const banks = useList('bank.list');
  const [filter, setFilter] = useState<VaultFilter>(initial);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const items = useMemo(
    () =>
      vaultItems(
        { logins: logins.list, keys: keys.list, cards: cards.list, banks: banks.list },
        (id) => botById(state, id)?.name ?? null,
      ),
    [logins.list, keys.list, cards.list, banks.list, state],
  );
  const counts = vaultCounts(items);
  const shown = filterVault(items, filter, query);
  const loaded = logins.list !== null && keys.loaded && cards.loaded && banks.loaded;

  const open = (item: VaultItem): void => {
    if (item.kind === 'login') {
      const l = logins.list?.find((x) => x.id === item.id);
      if (l) setEditing({ kind: 'login', item: l });
    } else if (item.kind === 'key') {
      const k = keys.list?.find((x) => x.id === item.id);
      if (k) setEditing({ kind: 'key', item: k });
    } else if (item.kind === 'card') {
      const c = cards.list?.find((x) => x.id === item.id);
      if (c) setEditing({ kind: 'card', item: c });
    } else {
      const b = banks.list?.find((x) => x.id === item.id);
      if (b) setEditing({ kind: 'bank', item: b });
    }
  };

  const remove = (item: VaultItem): void => {
    setConfirming(null);
    if (item.kind === 'login') void actions.removeLogin(item.id).then((ok) => ok && logins.load());
    else if (item.kind === 'key') void actions.removeCredential('secret.remove', item.id).then((ok) => ok && keys.load());
    else if (item.kind === 'card') void actions.removeCredential('card.remove', item.id).then((ok) => ok && cards.load());
    else void actions.removeCredential('bank.remove', item.id).then((ok) => ok && banks.load());
  };

  return (
    <>
      <SectionHead
        title="Vault"
        action={
          <OverflowMenu
            label="New item"
            triggerClassName="sx-pill"
            trigger={
              <>
                <Plus size={12} />
                New item
                <ChevronDown size={12} />
              </>
            }
            items={NEW_ITEMS.map((n) => ({
              label: n.label,
              glyph: n.kind === 'login' ? <Globe size={14} /> : n.kind === 'key' ? <KeyIcon size={14} /> : n.kind === 'card' ? <CardIcon size={14} /> : <BankIcon size={14} />,
              onSelect: () => setEditing({ kind: n.kind, item: 'new' } as Editing),
            }))}
          />
        }
      />

      <div className="sx-vbar">
        <div className="segmented" role="radiogroup" aria-label="Show">
          {VAULT_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={filter === f.id}
              className={`segmented__btn${filter === f.id ? ' is-on' : ''}`}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              <span className="segmented__n num">{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <label className="sx-search">
          <Search size={13} />
          <input type="search" placeholder="Search" aria-label="Search the vault" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      <section className="sx-group" aria-label="Saved items">
        <div className="sx-card">
          {!loaded ? null : shown.length === 0 ? (
            <p className="sx-empty">{query.trim() ? `Nothing matches “${query.trim()}”.` : EMPTY[filter]}</p>
          ) : (
            <ul className="sx-list" aria-label={VAULT_FILTERS.find((f) => f.id === filter)?.label}>
              {shown.map((item) => {
                const key = `${item.kind}:${item.id}`;
                return (
                  <li key={key} className="sx-vrow">
                    {confirming === key ? (
                      <div className="sx-vrow__confirm" role="group" aria-label={`Delete ${item.what}`}>
                        <KindIcon item={item} />
                        <span className="sx-vrow__note">{DELETE_NOTE[item.kind]}</span>
                        <button type="button" className="btn btn--danger-solid btn--sm" onClick={() => remove(item)}>
                          Delete
                        </button>
                        <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirming(null)}>
                          Keep
                        </button>
                      </div>
                    ) : (
                      <>
                        <button type="button" className="sx-item" aria-label={`Edit ${item.what}`} onClick={() => open(item)}>
                          <KindIcon item={item} />
                          <span className="sx-item__text">
                            <span className={`sx-item__title${item.mono ? ' crf__mono' : ''}`}>{item.title}</span>
                            <span className="sx-item__sub">{item.sub}</span>
                            <span className="sx-item__sub sx-item__receipt">{item.receipt}</span>
                          </span>
                          <ChevronRight size={14} className="sx-item__chev" />
                        </button>
                        <button
                          type="button"
                          className="sx-vrow__del"
                          aria-label={`Delete ${item.what}`}
                          onClick={() => setConfirming(key)}
                        >
                          <Trash size={13} />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <p className="sx-note">{SECRETS_PROMISE}</p>
      </section>

      {editing ? (
        <VaultEditor
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(kind) => {
            setEditing(null);
            if (kind === 'login') logins.load();
            else if (kind === 'key') keys.load();
            else if (kind === 'card') cards.load();
            else banks.load();
          }}
          reloadLogins={logins.load}
        />
      ) : null}
    </>
  );
}

/** The form for one item -- the same forms an agent's request opens in chat. */
function VaultEditor({
  editing,
  onClose,
  onSaved,
  reloadLogins,
}: {
  editing: Editing;
  onClose: () => void;
  onSaved: (kind: VaultKind) => void;
  reloadLogins: () => void;
}): JSX.Element {
  const actions = useActions();

  if (editing.kind === 'login') {
    const it = editing.item;
    return (
      <LoginForm
        key={it === 'new' ? 'new' : it.id}
        title={it === 'new' ? 'New login' : `Edit ${it.site}`}
        lede={it === 'new' ? 'Your agents never see the password. It is kept encrypted on this computer.' : undefined}
        editing={it !== 'new'}
        initial={it === 'new' ? {} : it}
        onClose={onClose}
        extra={it === 'new' ? null : <SavedExtras login={it} onChanged={reloadLogins} />}
        onSave={async (form) => {
          const base = it === 'new' ? {} : { id: it.id };
          const result = await actions.saveLogin({ ...base, ...form, ...(form.password ? {} : { password: undefined }) });
          if (!result.ok) return result;
          onSaved('login');
          return { ok: true };
        }}
      />
    );
  }

  if (editing.kind === 'key') {
    const it = editing.item;
    return (
      <SecretForm
        key={it === 'new' ? 'new' : it.id}
        title={it === 'new' ? 'New key' : `Edit ${it.name}`}
        lede={it === 'new' ? 'Your agents never see the value. It is kept encrypted on this computer.' : undefined}
        editing={it !== 'new'}
        initial={it === 'new' ? {} : it}
        agentPicker
        onClose={onClose}
        extra={
          it === 'new' ? null : (
            <RevealStrip
              label="Saved value"
              masked="••••••••••••"
              confirmText="Show the value on screen for 30 seconds?"
              fetch={async () => {
                const r = await actions.revealCredential('secret.reveal', it.id);
                return r.ok ? { ok: true, text: r.value.value } : r;
              }}
            />
          )
        }
        onSave={async (form) => {
          const base = it === 'new' ? {} : { id: it.id };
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
          onSaved('key');
          return { ok: true };
        }}
      />
    );
  }

  if (editing.kind === 'card') {
    const it = editing.item;
    return (
      <CardForm
        key={it === 'new' ? 'new' : it.id}
        title={it === 'new' ? 'New card' : `Edit ${it.nickname}`}
        lede={it === 'new' ? 'Your agents never see the number. It is kept encrypted on this computer.' : undefined}
        initial={it === 'new' ? {} : it}
        onClose={onClose}
        extra={
          it === 'new' ? null : (
            <RevealStrip
              label="Card number"
              masked={`•••• •••• •••• ${it.last4}`}
              confirmText="Show the full card number on screen for 30 seconds?"
              fetch={async () => {
                const r = await actions.revealCredential('card.reveal', it.id);
                return r.ok ? { ok: true, text: groupCardNumber(r.value.number) } : r;
              }}
            />
          )
        }
        onSave={async (form) => {
          const base = it === 'new' ? {} : { id: it.id };
          const result = await actions.saveCredential('card.save', {
            ...base,
            nickname: form.nickname,
            ...(form.number ? { number: form.number } : {}),
            ...(form.cardholder ? { cardholder: form.cardholder } : {}),
            ...(form.postcode ? { postcode: form.postcode } : {}),
            expiry: form.expiry,
          });
          if (!result.ok) return result;
          onSaved('card');
          return { ok: true };
        }}
      />
    );
  }

  const it = editing.item;
  return (
    <BankForm
      key={it === 'new' ? 'new' : it.id}
      title={it === 'new' ? 'New bank account' : `Edit ${it.nickname}`}
      lede={it === 'new' ? 'Your agents never see the numbers. They are kept encrypted on this computer.' : undefined}
      initial={it === 'new' ? {} : it}
      onClose={onClose}
      extra={
        it === 'new' ? null : (
          <RevealStrip
            label="Account number"
            masked={`•••• ${it.last4}`}
            confirmText="Show the full account details on screen for 30 seconds?"
            fetch={async () => {
              const r = await actions.revealCredential('bank.reveal', it.id);
              if (!r.ok) return r;
              const v = r.value;
              return { ok: true, text: [v.routing && `Routing ${v.routing}`, v.account && `Account ${v.account}`, v.iban && `IBAN ${v.iban}`, v.swift && `SWIFT ${v.swift}`].filter(Boolean).join(' · ') };
            }}
          />
        )
      }
      onSave={async (form) => {
        const base = it === 'new' ? {} : { id: it.id };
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
        onSaved('bank');
        return { ok: true };
      }}
    />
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
      <p className="hint">A ticked key is passed to this agent’s commands and apps by name. It never sees the value.</p>
    </div>
  );
}
