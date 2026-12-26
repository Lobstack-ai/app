import { useState } from 'react';
import { BRAND_LABELS, type SavedBankAccount, type SavedCard } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { formatRelative } from '../../../lib/format.js';
import { G, p } from '../../p.js';
import { Btn, Pop, Sure, Two } from '../../parts.js';
import { Sheet } from '../../sheet.js';

type One = { kind: 'card'; saved?: SavedCard } | { kind: 'bank'; saved?: SavedBankAccount };

/** Cards and bank accounts agents can ask to use. No agent ever sees a number. */
export function Saved({ cards, banks, onChange }: { cards: readonly SavedCard[]; banks: readonly SavedBankAccount[]; onChange: () => Promise<void> }): JSX.Element {
  const actions = useActions();
  const [edit, setEdit] = useState<One | null>(null);
  const [gone, setGone] = useState<{ kind: 'card' | 'bank'; id: string; name: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; one: One & { id: string; name: string } } | null>(null);
  const used = (at: string | null | undefined): string => (at ? `Used ${formatRelative(at)}` : 'Not used yet');
  const more = (one: One & { id: string; name: string }): JSX.Element => (
    <Btn
      kind="ghost icon"
      aria-label={`More for ${one.name}`}
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setMenu({ x: r.right - 180, y: r.bottom + 6, one });
      }}
    >
      <G d="M6 12h.01M12 12h.01M18 12h.01" s={16} />
    </Btn>
  );
  return (
    <>
      <section>
        <div className={p('gl')}>
          {cards.length + banks.length === 0 ? <div className={p('gl-r muted')}>Nothing saved yet. Add a card or a bank account, and agents can ask to use it</div> : null}
          {cards.map((c) => (
            <div key={c.id} className={p('gl-r')}>
              <G i="card" s={18} />
              <Two grow note={`${BRAND_LABELS[c.brand]} ending in ${c.last4} · expires ${String(c.expMonth).padStart(2, '0')}/${String(c.expYear).slice(-2)}`}>
                {c.nickname}
              </Two>
              <small className={p('muted')}>{used(c.lastUsedAt)}</small>
              {more({ kind: 'card', saved: c, id: c.id, name: c.nickname })}
            </div>
          ))}
          {banks.map((b) => (
            <div key={b.id} className={p('gl-r')}>
              <G i="coin" s={18} />
              <Two grow note={`Bank account ending in ${b.last4}`}>
                {b.nickname}
              </Two>
              <small className={p('muted')}>{used(b.lastUsedAt)}</small>
              {more({ kind: 'bank', saved: b, id: b.id, name: b.nickname })}
            </div>
          ))}
          <button type="button" className={p('gl-r')} onClick={() => setEdit({ kind: 'card' })}>
            <G i="plus" s={18} />
            <span className={p('grow')}>Add a Card</span>
          </button>
          <button type="button" className={p('gl-r')} onClick={() => setEdit({ kind: 'bank' })}>
            <G i="plus" s={18} />
            <span className={p('grow')}>Add a Bank Account</span>
          </button>
        </div>
        <small className={p('muted gl-n')}>Numbers are locked in this computer’s safe. Agents never see one, and every payment with one of these asks you first</small>
      </section>
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            { label: 'Change…', run: () => setEdit(menu.one) },
            null,
            { label: 'Remove…', run: () => setGone({ kind: menu.one.kind, id: menu.one.id, name: menu.one.name }) },
          ]}
        />
      ) : null}
      {gone ? (
        <Sure
          title={`Remove ${gone.name}?`}
          yes="Remove"
          onClose={() => setGone(null)}
          onYes={() =>
            void actions.removeCredential(gone.kind === 'card' ? 'card.remove' : 'bank.remove', gone.id).then(async (ok) => {
              if (!ok) return;
              actions.store.toast('info', `${gone.name} is removed`);
              await onChange();
            })
          }
        >
          Its number is deleted from this computer. Nothing changes at your bank
        </Sure>
      ) : null}
      {edit ? <Edit one={edit} onClose={() => setEdit(null)} onSaved={onChange} /> : null}
    </>
  );
}

function Edit({ one, onClose, onSaved }: { one: One; onClose: () => void; onSaved: () => Promise<void> }): JSX.Element {
  const actions = useActions();
  const [v, setV] = useState<Record<string, string>>({ nickname: one.saved?.nickname ?? '', ...(one.kind === 'card' && one.saved ? { expiry: `${String(one.saved.expMonth).padStart(2, '0')}/${String(one.saved.expYear).slice(-2)}` } : {}) });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const keep = one.saved ? 'Saved. Leave it empty to keep it' : '';
  const box = (key: string, label: string, placeholder = '', secret = false): JSX.Element => (
    <label className={p('fld')}>
      {label}
      <input type={secret ? 'password' : 'text'} value={v[key] ?? ''} placeholder={placeholder} autoComplete="off" spellCheck={false} onChange={(e) => setV((x) => ({ ...x, [key]: e.target.value }))} />
    </label>
  );
  const t = (k: string): string => (v[k] ?? '').trim();
  const some = (...keys: string[]): Record<string, string> => Object.fromEntries(keys.map((k) => [k, t(k)]).filter(([, x]) => x));
  const save = async (): Promise<void> => {
    setBusy(true);
    const id = one.saved ? { id: one.saved.id } : {};
    const done =
      one.kind === 'card'
        ? await actions.saveCredential('card.save', { ...id, nickname: t('nickname'), ...some('expiry', 'cardholder', 'postcode'), ...(t('number') ? { number: t('number').replace(/\s+/g, '') } : {}) })
        : await actions.saveCredential('bank.save', { ...id, nickname: t('nickname'), ...some('holder', 'routing', 'account', 'iban', 'swift') });
    setBusy(false);
    if (!done.ok) return setProblem(done.message);
    actions.store.toast('info', `${t('nickname')} saved`);
    onClose();
    await onSaved();
  };
  const card = one.kind === 'card';
  return (
    <Sheet
      title={one.saved ? `Change ${one.saved.nickname}` : card ? 'Add a Card' : 'Add a Bank Account'}
      onClose={onClose}
      foot={
        <>
          <span className={p('grow')} />
          <Btn kind="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn kind="white" disabled={busy || !t('nickname') || (!one.saved && (card ? !t('number') || !t('expiry') : !t('account') && !t('iban')))} onClick={() => void save()}>
            {busy ? 'Saving' : 'Save'}
          </Btn>
        </>
      }
    >
      {box('nickname', 'What you call it', card ? 'Business card' : 'Business account')}
      {card ? (
        <>
          {box('number', 'Card number', keep, true)}
          {box('expiry', 'Expires', 'MM/YY')}
          {box('cardholder', 'Name on the card')}
          {box('postcode', 'Postcode')}
          <p className={p('muted')}>The three digits on the back are never saved. You type them when you approve a payment</p>
        </>
      ) : (
        <>
          {box('holder', 'Whose account it is')}
          {box('routing', 'Routing number or sort code')}
          {box('account', 'Account number', keep, true)}
          {box('iban', 'IBAN, outside the US', keep, true)}
          {box('swift', 'SWIFT or BIC')}
        </>
      )}
      {problem ? (
        <small className={p('errt')} role="alert">
          {problem}
        </small>
      ) : null}
    </Sheet>
  );
}
