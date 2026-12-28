import { useEffect, useRef, useState } from 'react';
import { MAIL_RULE_WHEN, type Bot, type MailRow, type MailRule, type MailRuleInput, type MailRuleWhen } from '@harness/core';
import { useActions } from '../../state/app.js';
import { p } from '../p.js';
import { Btn, Pick, Toggle } from '../parts.js';
import { Sender } from './MailRead.js';
import { nameOf } from './mailWords.js';

/** A rule: which emails, whose they are, and what happens to them. It shows what it fits before it is one. */

const WHEN: Record<MailRuleWhen, string> = {
  invoice: 'Has an Invoice Attached',
  question: 'Asks a Question',
  deal: 'From Someone in a Deal',
  new: 'From Someone New',
  date: 'Has a Date or a Meeting',
  news: 'Is a Newsletter',
};
const WHENS = (Object.keys(MAIL_RULE_WHEN) as MailRuleWhen[]).map((k) => [k, WHEN[k]] as const);
/** What each one needs to know that isn't in its name. */
const NOTE: Partial<Record<MailRuleWhen, string>> = { deal: 'Someone whose address is in one of your tables of deals, customers or leads' };

export function RuleSheet({ had, accountId, bots, first, onSave, onDelete, onClose }: { had: MailRule | null; accountId: string; bots: readonly Bot[]; /** Who a new one goes to unless another is picked. */ first: string; onSave: (r: MailRuleInput, now: boolean) => Promise<boolean>; onDelete: () => void; onClose: () => void }): JSX.Element {
  const actions = useActions();
  const [when, setWhen] = useState<MailRuleWhen>(had?.when ?? 'new');
  const [botId, setBotId] = useState(had?.botId ?? first);
  const [then, setThen] = useState<'stay' | 'archive'>(had?.then ?? 'stay');
  const [now, setNow] = useState(true);
  const [found, setFound] = useState<{ when: MailRuleWhen; count: number; rows: MailRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    actions.transport.request('mail.ruleTry', { accountId, when }).then(
      (r) => live && setFound({ when, ...r }),
      () => live && setFound({ when, count: 0, rows: [] }),
    );
    return () => {
      live = false;
    };
  }, [actions, accountId, when]);
  const sheet = useRef<HTMLFormElement>(null);
  // Escape closes it from the start, not only once something in it was pressed.
  useEffect(() => sheet.current?.focus({ preventScroll: true }), []);
  const fits = found?.when === when ? found : null;
  const name = bots.find((b) => b.id === botId)?.name ?? had?.botName ?? 'The agent';
  return (
    <div className={p('mr-w')}>
      <div className={p('st-scrim')} onClick={onClose} />
      <form
        ref={sheet}
        tabIndex={-1}
        className={p('st-sheet mr-sh')}
        role="dialog"
        aria-label={had ? 'Edit rule' : 'New rule'}
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          void onSave({ ...(had ? { id: had.id } : {}), when, botId, then }, !had && now && (fits?.count ?? 0) > 0).then((ok) => !ok && setBusy(false));
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <b>{had ? 'Edit Rule' : 'New Rule'}</b>
        <div className={p('fld')}>
          <span>When an email</span>
          <Pick label="When an email" value={when} options={WHENS} onPick={setWhen} />
        </div>
        {NOTE[when] ? <p className={p('muted')}>{NOTE[when]}</p> : null}
        <div className={p('fld')}>
          <span>Give it to</span>
          <Pick label="Give it to" value={botId} options={bots.map((b) => [b.id, b.name] as const)} onPick={setBotId} />
        </div>
        <p className={p('muted')}>{name} reads it and does its part. It can’t send anything until you approve</p>
        <div className={p('fld')}>
          <span>And then</span>
          <Pick
            label="And then"
            value={then}
            options={[
              ['stay', 'Leave It in the Inbox'],
              ['archive', 'Move It to Archive'],
            ]}
            onPick={setThen}
          />
        </div>
        <div className={p('mr-m')}>
          {!fits ? (
            <small className={p('muted')}>Looking through your email…</small>
          ) : fits.count === 0 ? (
            <small className={p('muted')}>Nothing you have now matches. New ones will</small>
          ) : (
            <>
              <small className={p('muted')}>
                Matches {fits.count} email{fits.count === 1 ? '' : 's'} you have now
              </small>
              {fits.rows.map((r) => (
                <div key={r.thread} className={p('mr-r')}>
                  <Sender who={r.from} size={24} />
                  <span className={p('two')}>
                    <span className={p('clip')}>{nameOf(r.from)}</span>
                    <small className={p('muted clip')}>{r.subject}</small>
                  </span>
                </div>
              ))}
              {fits.count > 3 ? <small className={p('muted')}>and {fits.count - 3} more</small> : null}
              {had ? null : (
                <div className={p('cxe-tg')}>
                  <span className={p('grow')}>Do it for {fits.count === 1 ? 'this one' : 'these'} too</span>
                  <Toggle label={`Do it for ${fits.count === 1 ? 'this one' : 'these'} too`} on={now} onChange={setNow} />
                </div>
              )}
            </>
          )}
        </div>
        <div className={p('row g8')}>
          {had ? (
            <Btn kind="ghost" onClick={onDelete}>
              Delete Rule
            </Btn>
          ) : null}
          <span className={p('grow')} />
          <Btn onClick={onClose}>Cancel</Btn>
          <button type="submit" className={p('btn white')} disabled={busy || !botId}>
            {had ? 'Save' : 'Add Rule'}
          </button>
        </div>
      </form>
    </div>
  );
}
