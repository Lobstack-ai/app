import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { cardBrand, digitsOnly, luhnValid, normalizeSecretName, SECRETS_PROMISE, type SavedBankAccount, type SavedCard, type SavedLogin, type SavedSecret } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import { groupCardNumber } from '../../../components/CredentialForms.js';
import { copyText } from '../../../lib/clipboard.js';
import { filterVault, vaultItems, type VaultFilter, type VaultItem, type VaultKind } from '../../../views/Credentials.js';
import type { Glyph } from '../../glyphs.js';
import { G, p } from '../../p.js';
import { Btn, Pick, Pop } from '../../parts.js';
import { Ask, Field, Lead, Quiet, Scard, Sh3, Shl, Sico, Srow, Trow } from './rows.js';
import { Over } from './sheets.js';

/** Privacy and Security › Passwords and Cards: what agents can use without seeing it. */

const KINDS: ReadonlyArray<readonly [VaultKind, string, Glyph]> = [
  ['login', 'Password', 'globe'],
  ['key', 'Key', 'key'],
  ['card', 'Card', 'card'],
  ['bank', 'Bank Account', 'receipt'],
];
const SHOW: ReadonlyArray<readonly [VaultFilter, string]> = [
  ['all', 'Everything'],
  ['login', 'Passwords'],
  ['key', 'Keys'],
  ['card', 'Cards'],
  ['bank', 'Bank Accounts'],
];
const iconOf = (k: VaultKind): Glyph => KINDS.find(([id]) => id === k)![2];
interface Saved {
  login: SavedLogin[];
  key: SavedSecret[];
  card: SavedCard[];
  bank: SavedBankAccount[];
}
type Editing = { [K in VaultKind]: { kind: K; item: Saved[K][number] | null } }[VaultKind];

export function Vault(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [saved, setSaved] = useState<Saved | null>(null);
  const [show, setShow] = useState<VaultFilter>('all');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [sure, setSure] = useState<VaultItem | null>(null);
  const load = useCallback(async (): Promise<void> => {
    const [login, key, card, bank] = await Promise.all([actions.listLogins(), actions.listCredentials('secret.list'), actions.listCredentials('card.list'), actions.listCredentials('bank.list')]);
    setSaved({ login: [...(login ?? [])], key: key ?? [], card: card ?? [], bank: bank ?? [] });
  }, [actions]);
  useEffect(() => {
    void load();
    const offs = [actions.listen('logins.changed', () => void load()), actions.listen('credentials.changed', () => void load())];
    return () => offs.forEach((off) => off());
  }, [actions, load]);
  const items = useMemo(() => (saved ? vaultItems({ logins: saved.login, keys: saved.key, cards: saved.card, banks: saved.bank }, (id) => botById(state, id)?.name ?? null) : []), [saved, state]);
  const shown = filterVault(items, show, q);
  const open = (i: VaultItem): void => {
    const item = saved?.[i.kind].find((x) => x.id === i.id);
    if (item) setEditing({ kind: i.kind, item } as Editing);
  };
  const remove = async (i: VaultItem): Promise<void> => {
    setSure(null);
    const ok = i.kind === 'login' ? await actions.removeLogin(i.id) : await actions.removeCredential(i.kind === 'key' ? 'secret.remove' : i.kind === 'card' ? 'card.remove' : 'bank.remove', i.id);
    if (ok) actions.store.toast('info', `${i.title} is deleted`);
    void load();
  };
  return (
    <>
      <Lead>{SECRETS_PROMISE.replace(/\.$/, '')}</Lead>
      <Sh3
        action={
          <Shl
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setAdding({ x: r.right - 200, y: r.bottom + 6 });
            }}
          >
            Add One
          </Shl>
        }
      >
        Saved Here
      </Sh3>
      {adding ? <Pop at={adding} onClose={() => setAdding(null)} rows={KINDS.map(([kind, name]) => ({ label: name, run: () => setEditing({ kind, item: null } as Editing) }))} /> : null}
      <Scard>
        {items.length > 0 ? (
          <div className={p('crow')}>
            <label className={p('search grow')}>
              <G i="search" s={14} />
              <input value={q} placeholder="Find one" aria-label="Find a saved password, key or card" autoComplete="off" onChange={(e) => setQ(e.target.value)} />
            </label>
            <Pick label="Which kind" value={show} options={SHOW} onPick={setShow} />
          </div>
        ) : null}
        {!saved ? <Quiet>Opening…</Quiet> : items.length === 0 ? <Quiet>Nothing yet. When an agent needs a password or a key, it asks you in the conversation</Quiet> : shown.length === 0 ? <Quiet>Nothing matches that</Quiet> : null}
        {shown.map((i) => (
          <Fragment key={i.kind + i.id}>
            <Srow
              end={
                <>
                  <Btn aria-label={`Change ${i.what}`} onClick={() => open(i)}>
                    Change
                  </Btn>
                  <Btn kind="ghost icon" aria-label={`Delete ${i.what}`} title="Delete" onClick={() => setSure(i)}>
                    <G i="trash" s={15} />
                  </Btn>
                </>
              }
            >
              <span className={p('row g12')}>
                <Sico i={iconOf(i.kind)} />
                <span className={p('two')}>
                  <span>{i.title}</span>
                  <small>{i.sub}</small>
                  <small>{i.receipt}</small>
                </span>
              </span>
            </Srow>
            {sure === i ? (
              <Ask title={`Delete ${i.what}?`} yes="Delete" onNo={() => setSure(null)} onYes={() => void remove(i)}>
                Agents can’t use it any more. It can’t be undone
              </Ask>
            ) : null}
          </Fragment>
        ))}
      </Scard>
      {editing ? (
        <Edit
          key={editing.kind + (editing.item?.id ?? '')}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      ) : null}
    </>
  );
}

type Said = { ok: true } | { ok: false; message: string };
const TITLE: Record<VaultKind, [add: string, change: string]> = {
  login: ['Add a Password', 'Change This Password'],
  key: ['Add a Key', 'Change This Key'],
  card: ['Add a Card', 'Change This Card'],
  bank: ['Add a Bank Account', 'Change This Bank Account'],
};

function Edit({ editing, onClose, onSaved }: { editing: Editing; onClose: () => void; onSaved: () => void }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const { kind, item } = editing;
  const old = item !== null;
  const [f, setF] = useState<Record<string, string>>(() => first(editing));
  const [flags, setFlags] = useState<Record<string, boolean>>(() => ({
    sub: kind === 'login' && editing.item?.includeSubdomains === true,
    alone: kind === 'login' && editing.item?.allowUnattended === true,
    every: kind === 'key' && editing.item?.allCommands === true,
    more: kind === 'bank' && editing.item?.hasIban === true,
  }));
  const [agents, setAgents] = useState<string[]>(kind === 'key' || kind === 'login' ? [...(editing.item?.agents ?? [])] : []);
  const [apps, setApps] = useState<string[]>(kind === 'key' ? [...(editing.item?.connectors ?? [])] : []);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const v = (k: string): string => (f[k] ?? '').trim();
  const box = (label: string, k: string, rest: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'className'> & { note?: string } = {}): JSX.Element => (
    <Field label={label} value={f[k] ?? ''} data-secret spellCheck={false} onChange={(e) => setF((now) => ({ ...now, [k]: e.target.value }))} {...rest} />
  );
  const same = old ? 'Not changed' : '';
  const save = async (): Promise<Said> => {
    const id = item ? { id: item.id } : {};
    const some = (k: string, as = k): Record<string, string> => (v(k) ? { [as]: v(k) } : {});
    if (kind === 'login') {
      if (!v('site') || !v('username') || (!old && !f['password'])) return { ok: false, message: 'Add the site, the name you log in with, and the password' };
      return actions.saveLogin({ ...id, site: v('site'), username: v('username'), includeSubdomains: flags['sub'] === true, allowUnattended: flags['alone'] === true, ...(f['password'] ? { password: f['password'] } : {}), ...(old ? { agents } : {}) });
    }
    if (kind === 'key') {
      const name = normalizeSecretName(v('name'));
      if (!name.ok) return { ok: false, message: name.reason };
      if (!old && !f['value']) return { ok: false, message: 'Paste the key' };
      return actions.saveCredential('secret.save', { ...id, name: name.name, description: v('description'), agents, connectors: apps, allCommands: flags['every'] === true, ...(f['value'] ? { value: f['value'] } : {}) });
    }
    if (kind === 'card') {
      const number = digitsOnly(f['number'] ?? '');
      if (number ? !luhnValid(number) : !old) return { ok: false, message: 'Check the card number. That one is not quite right' };
      if (!v('expiry')) return { ok: false, message: 'Add when it runs out' };
      return actions.saveCredential('card.save', { ...id, nickname: v('nickname'), expiry: v('expiry'), ...(number ? { number } : {}), ...some('cardholder'), ...some('postcode') });
    }
    if (!old && (!v('holder') || !((v('routing') && v('account')) || v('iban')))) return { ok: false, message: 'Add the name on it, and the account’s numbers' };
    return actions.saveCredential('bank.save', { ...id, nickname: v('nickname'), ...some('holder'), ...some('routing'), ...some('account'), ...some('iban'), ...some('swift') });
  };
  const go = async (): Promise<void> => {
    setBusy(true);
    const r = await save();
    setBusy(false);
    if (!r.ok) return setSaid(r.message);
    /* Nothing typed stays in this window. */
    setF({});
    actions.store.toast('info', 'Saved');
    onSaved();
  };
  const flag = (k: string, name: string, note: string): JSX.Element => <Trow name={name} note={note} on={flags[k] === true} onChange={(on) => setFlags((now) => ({ ...now, [k]: on }))} />;
  const brand = kind === 'card' && digitsOnly(f['number'] ?? '').length >= 2 ? cardBrand(digitsOnly(f['number'] ?? '')) : null;
  const programs = [...new Map(state.connectors.filter((c) => c.transport === 'stdio').map((c) => [c.kind, c.label])).entries()];
  return (
    <Over
      title={TITLE[kind][old ? 1 : 0]}
      onClose={onClose}
      foot={
        <>
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy} onClick={() => void go()}>
            {busy ? 'Saving…' : 'Save'}
          </Btn>
        </>
      }
    >
      <form
        autoComplete="off"
        className="os-form"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
      >
        <small className={p('muted')}>Kept encrypted on this computer. Agents never see it</small>
        {kind === 'login' ? (
          <>
            {box('Site', 'site', { placeholder: 'github.com', autoFocus: !old })}
            {box('Name you log in with', 'username')}
            {box('Password', 'password', { type: 'password', placeholder: same, autoComplete: 'new-password' })}
            {flag('sub', 'Its other addresses too', 'Like docs.github.com for github.com')}
            {flag('alone', 'When you aren’t watching', 'An automation can log in by itself')}
          </>
        ) : null}
        {kind === 'key' ? (
          <>
            {box('Name', 'name', { placeholder: 'STRIPE_KEY', autoFocus: !old, note: 'Agents use it by this name' })}
            {box('Key', 'value', { type: 'password', placeholder: same || 'Paste it here', autoComplete: 'new-password' })}
            {box('What it’s for', 'description', { placeholder: 'Optional' })}
            {flag('every', 'Give it to every command', flags['every'] ? 'Every command these agents run gets it, and each one asks you first' : 'A command gets it only when it asks for it by name, and each one asks you first')}
            <Who title="Agents that can use it" all={state.bots.filter((b) => !b.archived).map((b) => [b.id, b.name] as const)} on={agents} set={setAgents} />
            {programs.length > 0 ? <Who title="Apps that get it" all={programs} on={apps} set={setApps} /> : null}
          </>
        ) : null}
        {kind === 'card' ? (
          <>
            {box('Card number', 'number', { value: groupCardNumber(f['number'] ?? ''), inputMode: 'numeric', autoFocus: !old, placeholder: editing.item && 'last4' in editing.item ? `•••• ${editing.item.last4}` : '', ...(brand && brand !== 'card' ? { note: brand } : {}) } as never)}
            {box('Runs out', 'expiry', { placeholder: 'MM/YY', inputMode: 'numeric' })}
            {box('Billing postcode', 'postcode', { placeholder: same })}
            {box('Name on the card', 'cardholder', { placeholder: same })}
            {box('What you call it', 'nickname', { placeholder: 'Work Visa', note: 'Agents see this and the last 4 digits. The security code is never saved: you type it when you approve' })}
          </>
        ) : null}
        {kind === 'bank' ? (
          <>
            {box('Name on the account', 'holder', { placeholder: same, autoFocus: !old })}
            {box('Routing number or sort code', 'routing', { placeholder: same, inputMode: 'numeric' })}
            {box('Account number', 'account', { type: 'password', placeholder: editing.item && 'last4' in editing.item ? `•••• ${editing.item.last4}` : '', autoComplete: 'new-password' })}
            {flags['more'] ? (
              <>
                {box('IBAN', 'iban', { placeholder: same })}
                {box('SWIFT or BIC', 'swift', { placeholder: 'Optional' })}
              </>
            ) : (
              <button type="button" className={p('link')} onClick={() => setFlags((now) => ({ ...now, more: true }))}>
                Add an IBAN or SWIFT Code
              </button>
            )}
            {box('What you call it', 'nickname', { placeholder: 'Payroll account', note: 'Agents see this and the last 4 digits' })}
          </>
        ) : null}
        {old ? <Reveal editing={editing} /> : null}
        {kind === 'login' && old && (editing.item?.agents.length ?? 0) > 0 ? <Who title="Log in with it without asking" all={(editing.item?.agents ?? []).map((id) => [id, botById(state, id)?.name ?? 'An agent you removed'] as const)} on={agents} set={setAgents} /> : null}
        {said ? (
          <small className={p('pp-err')} role="alert">
            {said}
          </small>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Over>
  );
}
function first(e: Editing): Record<string, string> {
  if (!e.item) return {};
  if (e.kind === 'login') return { site: e.item.site, username: e.item.username };
  if (e.kind === 'key') return { name: e.item.name, description: e.item.description };
  if (e.kind === 'card') return { nickname: e.item.nickname, expiry: `${String(e.item.expMonth).padStart(2, '0')}/${String(e.item.expYear).slice(-2)}` };
  return { nickname: e.item.nickname };
}

const Who = ({ title, all, on, set }: { title: string; all: ReadonlyArray<readonly [id: string, name: string]>; on: readonly string[]; set: (next: string[]) => void }): JSX.Element => (
  <>
    <small className={p('muted')}>{title}</small>
    {all.map(([id, name]) => (
      <Trow key={id} name={name} on={on.includes(id)} onChange={(to) => set(to ? [...on, id] : on.filter((x) => x !== id))} />
    ))}
  </>
);

const REVEAL_MS = 30_000;
/** What is saved, on screen for 30 seconds, and gone as soon as this window isn't in front. */
function Reveal({ editing }: { editing: Editing }): JSX.Element | null {
  const actions = useActions();
  const [text, setText] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (text === null) return undefined;
    const hide = (): void => setText(null);
    const t = setTimeout(hide, REVEAL_MS);
    globalThis.addEventListener('blur', hide);
    return () => {
      clearTimeout(t);
      globalThis.removeEventListener('blur', hide);
    };
  }, [text]);
  const { item } = editing;
  if (!item) return null;
  const show = async (): Promise<void> => {
    setSure(false);
    if (!document.hasFocus()) return actions.store.toast('warn', 'Click into this window first');
    let got: string | null = null;
    if (editing.kind === 'login') got = await actions.revealLogin(item.id);
    else {
      const how = editing.kind === 'key' ? 'secret.reveal' : editing.kind === 'card' ? 'card.reveal' : 'bank.reveal';
      const r = await actions.revealCredential(how, item.id);
      if (!r.ok) return actions.store.toast('warn', r.message);
      const x = r.value as { value?: string; number?: string; routing?: string; account?: string; iban?: string; swift?: string };
      got = x.value ?? (x.number ? groupCardNumber(x.number) : [x.routing && `Routing ${x.routing}`, x.account && `Account ${x.account}`, x.iban && `IBAN ${x.iban}`, x.swift && `SWIFT ${x.swift}`].filter(Boolean).join(' · '));
    }
    if (got !== null) setText(got);
  };
  return sure ? (
    <Ask title="Show it on screen?" yes="Show It" onNo={() => setSure(false)} onYes={() => void show()}>
      For 30 seconds. Make sure nobody else can see
    </Ask>
  ) : (
    /* Marked, so what is copied here never goes in the clipboard history. */
    <div data-secret>
    <Srow
      end={
        text !== null ? (
          <>
            <Btn kind="ghost" onClick={() => void copyText(text).then((ok) => ok && actions.store.toast('info', 'Copied'))}>
              Copy
            </Btn>
            <Btn onClick={() => setText(null)}>Hide</Btn>
          </>
        ) : (
          <Btn onClick={() => setSure(true)}>Show</Btn>
        )
      }
    >
      <span className={p('mono')} aria-live="polite">
        {text ?? '••••••••••••'}
      </span>
    </Srow>
    </div>
  );
}
