import { useState } from 'react';
import { explorerTx, type ChainPayment, type PaymentNetwork } from '@harness/core';
import { BotSigil } from '../../../components/Sigil.js';
import { formatCents, formatRelative } from '../../../lib/format.js';
import { openUrl } from '../../../lib/openUrl.js';
import { p } from '../../p.js';
import { Btn, Two } from '../../parts.js';

export type Paid = ChainPayment & { botId: string };
/** What left a wallet, or is on its way. */
export const left = (x: Pick<ChainPayment, 'status'>): boolean => x.status === 'sent' || x.status === 'verified';
export const PAID: Record<ChainPayment['status'], string> = { planned: 'Waiting', refused: 'Refused', sent: 'On its way', verified: 'Paid', mismatch: 'Didn’t match', failed: 'Failed', expired: 'Ran out' };
/** Who said yes to it. Money that went out always had one or the other. */
export const saidYes = (x: Pick<ChainPayment, 'status' | 'plan'>): 'you' | 'rule' | null => (!left(x) ? null : x.plan.verdict.verdict === 'ask' ? 'you' : x.plan.verdict.verdict === 'allow' ? 'rule' : null);
const short = (a: string): string => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);

/** One payment, in a sentence: what happened to it, and why. */
export function paidSays(x: Paid, who: string, net: PaymentNetwork): string {
  const why = x.verification ?? x.plan.verdict.why;
  switch (x.status) {
    case 'planned':
      return `Nothing was sent yet. It waits for your yes${why ? `. ${why}` : ''}`;
    case 'refused':
      return `${who}’s limits stopped it, and nothing was sent${why ? `. ${why}` : ''}`;
    case 'sent':
      return `It left ${who}’s wallet and counts toward today’s budget. ${x.host ?? 'The network'} hasn’t confirmed it yet`;
    case 'verified':
      return `Paid from ${who}’s wallet, on ${net.name}${x.unattended ? '. It was a scheduled job' : ''}`;
    case 'mismatch':
      return `What the network shows isn’t what was asked for${why ? `. ${why}` : ''}`;
    case 'failed':
      return `It didn’t go through${why ? `. ${why}` : ''}`;
    case 'expired':
      return 'Nobody answered in time, so nothing was sent';
  }
}

export function PaidRow({ x, who, net, mine = false }: { x: Paid; who: string; net: PaymentNetwork; /** On the agent's own page, its name is above already. */ mine?: boolean }): JSX.Element {
  const [open, setOpen] = useState(false);
  const yes = saidYes(x);
  return (
    <div className={p('wl-a', open && 'open')}>
      <button type="button" className={p('gl-r')} aria-expanded={open} onClick={() => setOpen(!open)}>
        <BotSigil id={x.botId} name={who} size={28} />
        <Two grow note={mine ? short(x.payTo) : who}>
          {x.host ?? short(x.payTo)}
        </Two>
        <span className={p('two wl-r')}>
          <b className={p('num')}>
            {left(x) ? '−' : ''}
            {formatCents(x.amountUsd)}
          </b>
          <small className={p(yes === 'you' && 'goldt')} style={yes === 'you' ? undefined : { color: x.status === 'planned' ? 'var(--t2)' : 'var(--t3)' }}>
            {yes === 'you' ? 'You approved' : yes === 'rule' ? 'Auto approved' : PAID[x.status]} · {formatRelative(x.createdAt)}
          </small>
        </span>
      </button>
      {open ? (
        <div className={p('wl-d')}>
          <span>{paidSays(x, who, net)}</span>
          {x.txHash ? <Btn onClick={() => void openUrl(explorerTx(net, x.txHash!))}>See It on the Chain</Btn> : null}
        </div>
      ) : null}
    </div>
  );
}
