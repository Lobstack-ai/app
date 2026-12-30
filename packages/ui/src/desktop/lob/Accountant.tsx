import { useEffect, useMemo, useRef, useState } from 'react';
import { paymentOnCard, type Approval } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { saveBytesAs } from '../../lib/attachmentUrl.js';
import { xlsx, XLSX, type SheetPage } from '../../lib/xlsx.js';
import { agentFor } from '../ask.js';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { readAsk } from './asks.js';
import { giveFiles } from './giveFiles.js';
import { Over } from './Over.js';

/** For Your Accountant: what agents paid, who said yes, and the paper for each one. */

export interface Paid {
  id: string;
  at: string;
  to: string;
  usd: number;
  kind: string;
  by: string;
  yes: string;
  invoice: string | null;
}
const KINDS: ReadonlyArray<readonly [string, RegExp]> = [
  ['Hosting and software', /host|server|domain|cloud|fly\.io|hetzner|aws|vercel|figma|notion|github|slack|google|openai|anthropic|software|app|seat|subscription|api|call/i],
  ['Travel', /flight|airline|hotel|train|taxi|uber|lyft|car hire|travel|booking/i],
  ['Meals', /restaurant|cafe|coffee|cater|lunch|dinner|meal|food/i],
  ['Contractors', /contractor|freelance|electric|plumb|consult/i],
  ['Building and repairs', /rack|shelv|repair|furniture|building|depot/i],
  ['Office', /staples|paper|printer|office|stationery|supplies/i],
];
export const kindOf = (words: string): string => KINDS.find(([, re]) => re.test(words))?.[0] ?? 'Everything else';

export function paidFrom(approvals: readonly Approval[], nameOf: (id: string) => string, shared = false): Paid[] {
  return approvals.flatMap((a) => {
    const pays = a.state === 'granted' ? paymentOnCard(a) : null;
    if (!pays) return [];
    const it = readAsk(a, nameOf(a.botId));
    const row = (k: string): string | undefined => it.rows.find(([x]) => x === k)?.[1];
    const to = row('To') ?? a.intention;
    return [{ id: a.id, at: a.decidedAt ?? a.createdAt, to, usd: pays.amountUsd, kind: kindOf(`${to} ${a.intention}`), by: nameOf(a.botId), yes: a.decidedBy === 'person' ? ((shared && a.decidedByName) || 'You') : 'Your rules', invoice: row('Invoice') ?? null }];
  });
}

const month = (iso: string): string => new Date(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const usd = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export function bookOf(rows: readonly Paid[]): SheetPage[] {
  const day = (r: Paid): string => new Date(r.at).toLocaleDateString('en-CA');
  const missing = rows.filter((r) => !r.invoice);
  return [
    { name: 'Payments', cols: ['Date', 'Paid to', 'Amount', 'Category', 'Prepared by', 'Approved by', 'Invoice'], rows: rows.map((r) => [day(r), r.to, r.usd, r.kind, r.by, r.yes, r.invoice ?? 'Missing']) },
    { name: 'By category', cols: ['Category', 'Payments', 'Total'], rows: [...new Set(rows.map((r) => r.kind))].map((k) => { const of = rows.filter((r) => r.kind === k); return [k, String(of.length), Math.round(of.reduce((n, r) => n + r.usd, 0) * 100) / 100]; }) },
    ...(missing.length > 0 ? [{ name: 'Missing invoices', cols: ['Date', 'Paid to', 'Amount'], rows: missing.map((r) => [day(r), r.to, r.usd]) }] : []),
  ];
}

export function Accountant({ onClose }: { onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [all, setAll] = useState<Paid[] | null>(null);
  const [which, setWhich] = useState('');
  const [papers, setPapers] = useState<ReadonlyMap<string, File>>(new Map());
  const pick = useRef<HTMLInputElement>(null);
  const adding = useRef<string | null>(null);
  useEffect(() => {
    void actions.ask('approval.history', { limit: 500 }).then((list) => {
      const rows = paidFrom(list ?? [], (id) => botById(state, id)?.name ?? 'An agent', state.access?.shared);
      setAll(rows);
      setWhich(rows[0] ? month(rows[0].at) : month(new Date().toISOString()));
    });
  }, [actions]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu')) return;
      e.stopPropagation();
      onClose();
    };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, [onClose]);

  const months = [...new Set((all ?? []).map((r) => month(r.at)))];
  const rows = useMemo(() => (all ?? []).filter((r) => which === 'all' || month(r.at) === which).map((r) => (papers.has(r.id) ? { ...r, invoice: papers.get(r.id)!.name } : r)), [all, which, papers]);
  const missing = rows.filter((r) => !r.invoice);
  const total = (list: readonly Paid[]): number => list.reduce((n, r) => n + r.usd, 0);
  const kinds = [...new Set(rows.map((r) => r.kind))].map((k) => [k, rows.filter((r) => r.kind === k)] as const).sort((a, b) => total(b[1]) - total(a[1]));
  const bots = state.bots.filter((b) => !b.archived);
  const finder = agentFor('find invoices and receipts in email, bookkeeping', bots);
  const name = `For accountant, ${which === 'all' ? 'everything' : which}.xlsx`;
  const sheet = (): File => new File([xlsx(bookOf(rows)) as BlobPart], name, { type: XLSX });
  const here = [...papers.entries()].filter(([id]) => rows.some((r) => r.id === id)).map(([, f]) => f);

  const save = async (): Promise<void> => {
    for (const f of [sheet(), ...here]) if (!(await saveBytesAs(f.name, new Uint8Array(await f.arrayBuffer()), f.type || 'application/octet-stream'))) return;
    onClose();
    actions.store.toast('info', `${name} is saved`);
  };
  const hand = (botId: string, words: string, files: File[]): void => {
    onClose();
    void actions.openBot(botId).then(() => giveFiles(files, words));
  };
  return (
    <Over>
      <div className={p('st-scrim')} onClick={onClose} />
      <div className={p('st-sheet wl-sh ws-sh rx')} role="dialog" aria-modal="true" aria-label="For your accountant">
        <div className={p('row')}>
          <span className={p('two grow')}>
            <b className={p('wl-st')}>For Your Accountant</b>
            <small className={p('muted')}>What was paid, who said yes, and the paper for each one</small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" autoFocus onClick={onClose}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('row g12')}>
          <span className={p('two grow')}>
            <b className={p('num rx-t')}>{all === null ? '…' : usd(total(rows))}</b>
            <small className={p('muted')}>{rows.length === 1 ? '1 payment' : `${rows.length} payments`}</small>
          </span>
          {months.length > 0 ? <Pick label="Which months" value={which} options={[...months.map((m) => [m, m] as const), ...(months.length > 1 ? [['all', 'Every Month'] as const] : [])]} onPick={setWhich} /> : null}
        </div>
        {all !== null && rows.length === 0 ? <p className={p('muted')}>Agents haven’t paid anyone yet. Each payment you approve shows up here</p> : null}
        {kinds.length > 0 ? (
          <div className={p('gl')}>
            {kinds.map(([k, list]) => (
              <div key={k} className={p('gl-r rx-c')}>
                <span className={p('grow')}>{k}</span>
                <small className={p('muted num')}>{list.length}</small>
                <span className={p('num rx-a')}>{usd(total(list))}</span>
              </div>
            ))}
          </div>
        ) : null}
        {missing.length > 0 ? (
          <div>
            <div className={p('row rx-mh')}>
              <span className={p('grow rx-w')}>
                <G i="warn" s={15} />
                {missing.length} {missing.length === 1 ? 'payment has' : 'payments have'} no invoice
              </span>
              {finder ? (
                <Btn onClick={() => hand(finder.id, `Find the invoices for these payments in my email and files, and list the ones you can’t find: ${missing.map((r) => `${r.to} ${usd(r.usd)} on ${new Date(r.at).toLocaleDateString()}`).join('; ')}`, [])}>Ask {finder.name} to Find Them</Btn>
              ) : null}
            </div>
            <div className={p('gl')}>
              {missing.map((r) => (
                <div key={r.id} className={p('gl-r')}>
                  <span className={p('two grow')}>
                    <span>{r.to}</span>
                    <small className={p('muted')}>{new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</small>
                  </span>
                  <span className={p('num')}>{usd(r.usd)}</span>
                  <Btn
                    kind="ghost"
                    onClick={() => {
                      adding.current = r.id;
                      pick.current?.click();
                    }}
                  >
                    Add It…
                  </Btn>
                </div>
              ))}
            </div>
          </div>
        ) : rows.length > 0 ? (
          <div className={p('rx-ok')}>
            <G i="check" s={15} />
            Every payment has its invoice
          </div>
        ) : null}
        <input
          ref={pick}
          type="file"
          hidden
          accept=".pdf,image/*"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && adding.current) setPapers(new Map([...papers, [adding.current, f]]));
            e.target.value = '';
          }}
        />
        <div className={p('row g8 wl-ft')}>
          <small className={p('muted grow')}>{here.length > 0 ? `A spreadsheet and ${here.length} ${here.length === 1 ? 'file' : 'files'}` : 'A spreadsheet'}</small>
          <Btn disabled={rows.length === 0} onClick={() => void save()}>
            Save
          </Btn>
          <Btn kind="white" disabled={rows.length === 0 || !finder} onClick={() => finder && hand(finder.id, `Email this to my accountant. There ${rows.length === 1 ? 'is 1 payment' : `are ${rows.length} payments`}, ${usd(total(rows))} in all${missing.length > 0 ? `, and ${missing.length} still ${missing.length === 1 ? 'has' : 'have'} no invoice` : ''}. Their address is `, [sheet()])}>
            Send to Accountant…
          </Btn>
        </div>
      </div>
    </Over>
  );
}
