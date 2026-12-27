import { useState } from 'react';
import { approveRefusal, isAstacInstall, parseCheckoutDetail, parseCheckoutTarget, type Approval } from '@harness/core';
import { useActions, useAppState, type Actions } from '../state/app.js';
import { botById } from '../state/store.js';
import { AstacCardBody } from '../components/AstacCard.js';
import { monthSoFar } from '../components/SpendLimit.js';
import { alwaysAsksLine, CANT_UNDO, cantUndo, whyLine } from '../lib/approvalLines.js';
import { askConsequence, isPayment, limitWords, paymentFacts } from '../phone/words.js';
import { aboutOf, askOf, useComputers, useModelName } from './data.js';
import { backWord, useExtras, useNav } from './nav.js';
import { agoWords, Btn, Kv, Limit, SheetTop, Unreachable } from './parts.js';
import { Av, Ic, m } from './m.js';

/**
 * Saying yes or no, and the sheet that shows what you are saying it to.
 *
 * The one file on the phone allowed to paint a button gold (design.test.ts):
 * gold means a person said yes, so it is on Approve and nowhere else. A phone
 * approves once or says no, never "from now on", so those are the only two
 * answers here. On the paired phone a payment's yes carries Face ID's mark;
 * the check itself arrives with the native app.
 */

export type PhoneDecision = 'approve_once' | 'deny';

/** The answer, through the same action the computer's card uses. True when it went through. */
export function decideFromPhone(actions: Pick<Actions, 'decide'>, approvalId: string, decision: PhoneDecision): Promise<boolean> {
  return actions.decide(approvalId, decision);
}

/** Why this person may not say yes to it; nothing when they may. */
export function useRefusal(approval: Approval): string | null {
  const state = useAppState();
  return state.access?.shared ? approveRefusal(approval.startedBy ?? null, state.access.you) : null;
}

/** The page asks for the card's security code: it is typed for this one payment, and never kept. */
export function asksForCode(a: Pick<Approval, 'kind' | 'target' | 'detail'>): boolean {
  return a.kind === 'payment' && parseCheckoutTarget(a.target) !== null && parseCheckoutDetail(a.detail)?.needsCvc === true;
}

export function Answers({ approval, small = false, code = '', onDone }: { approval: Approval; small?: boolean; /** The card's security code, when it was asked for. */ code?: string; onDone?: () => void }): JSX.Element {
  const actions = useActions();
  const { phone } = useExtras();
  const nav = useNav();
  const refusal = useRefusal(approval);
  const [busy, setBusy] = useState<PhoneDecision | null>(null);
  const face = phone && isPayment(approval);
  const answer = async (decision: PhoneDecision): Promise<void> => {
    if (busy) return;
    setBusy(decision);
    /* The code goes first, for this one payment; then the yes. */
    if (decision === 'approve_once' && code) {
      const held = await actions.holdCvc(approval.id, code);
      if (!held.ok) {
        setBusy(null);
        actions.store.toast('error', held.message);
        return;
      }
    }
    const ok = await decideFromPhone(actions, approval.id, decision);
    setBusy(null);
    if (ok) onDone?.();
  };
  /* What a new agent could do is the whole question: a short card opens it, and never takes a yes to its name alone. */
  if (small && isAstacInstall(approval)) {
    return (
      <button type="button" className={m('btn grow')} onClick={() => nav.open({ name: 'approval', id: approval.id })}>
        See All of It
      </button>
    );
  }
  return (
    <>
      <button type="button" className={m('btn gold', small && 'grow')} disabled={busy !== null || refusal !== null || (code.length > 0 && code.length < 3)} aria-label={face ? 'Approve with Face ID' : undefined} onClick={() => void answer('approve_once')}>
        {face ? <Ic i="face" s={small ? 18 : 20} /> : null}
        {busy === 'approve_once' ? 'Approving…' : 'Approve'}
      </button>
      <button type="button" className={m('btn', small && 'grow')} disabled={busy !== null} onClick={() => void answer('deny')}>
        {busy === 'deny' ? 'Declining…' : 'Decline'}
      </button>
    </>
  );
}

/** What a request is about, as rows. */
export function useFacts(approval: Approval): Array<readonly [string, string]> {
  const state = useAppState();
  const bot = botById(state, approval.botId);
  const model = useModelName(bot);
  const money = paymentFacts(approval);
  const why = whyLine(state.liveRuns[approval.runId]?.prompt)?.replace(/^Part of /, '');
  const rows: Array<readonly [string, string | null | undefined]> = money
    ? [
        ['To', money.platform ? `${money.to} (${money.platform})` : money.to],
        ['Pays with', money.method],
      ]
    : [[approval.kind === 'mcp' || approval.kind === 'custom_tool' ? 'With' : 'What', aboutOf(approval)]];
  return [...rows, ['Why', why] as const, ['Runs on', model] as const].flatMap(([k, v]) => (v ? [[k, v] as const] : []));
}

/** How many lines of a change show before "and N more". */
export const CHANGE_LINES = 12;

/** A change as its lines, a command as itself, and a message as its words. Nothing when there is only a name to show. */
export function What({ approval }: { approval: Pick<Approval, 'kind' | 'detail' | 'target'> }): JSX.Element | null {
  const detail = approval.detail.trim();
  if (!detail || isPayment(approval)) return null;
  const card = { padding: '14px 16px', marginBottom: 12 };
  /* All of it, however long: what it can do, how it did on past runs, and its program. */
  if (isAstacInstall(approval)) {
    return (
      <div className={m('card')} style={{ ...card, fontSize: 15, lineHeight: '22px', whiteSpace: 'pre-line' }}>
        <AstacCardBody detail={approval.detail} />
      </div>
    );
  }
  if (/^(---|\+\+\+|@@)/m.test(detail)) {
    const lines = detail.split('\n').filter((l) => l !== '' && !/^(diff --git|index |--- )/.test(l));
    return (
      <div className={`${m('card mono')} mob-code`} style={card} role="group" aria-label="The change">
        {lines.slice(0, CHANGE_LINES).map((l, i) => (
          <code key={i} className={l.startsWith('+++') ? 'is-file' : l.startsWith('+') ? 'is-add' : l.startsWith('-') ? 'is-del' : ''}>
            {l.startsWith('+++') ? l.replace(/^\+\+\+ (b\/)?/, '') : l}
          </code>
        ))}
        {lines.length > CHANGE_LINES ? <small className={m('muted')}>and {lines.length - CHANGE_LINES} more lines</small> : null}
      </div>
    );
  }
  if (approval.kind === 'shell') {
    return (
      <div className={`${m('card mono')} mob-code`} style={card}>
        <code>{detail}</code>
      </div>
    );
  }
  if (/^[[{]/.test(detail)) return null;
  return (
    <div className={m('card')} style={{ ...card, fontSize: 15, lineHeight: '22px', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
      {detail.length > 1200 ? `${detail.slice(0, 1200)}…` : detail}
    </div>
  );
}

/** The sheet for one request: who asks, how much or what, the facts, and the two answers under your thumb. */
export function ApproveSheet({ approvalId }: { approvalId: string }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const extras = useExtras();
  const { here } = useComputers();
  const approval = state.pendingApprovals.find((a) => a.id === approvalId) ?? null;
  const [code, setCode] = useState('');
  const chatName = nav.at.name === 'chat' ? botById(state, state.thread?.botId)?.name : nav.at.name === 'agent' ? botById(state, nav.at.id)?.name : undefined;
  const top = <SheetTop back={nav.at.name === 'agent' && chatName ? chatName : backWord(nav.at, chatName)} onBack={nav.close} end={<span className={m('muted clip')} style={{ fontSize: 13 }}>{here}</span>} />;

  if (!approval) {
    const done = state.recentDecisions.find((a) => a.id === approvalId);
    return (
      <>
        {top}
        <div className={m('sh-body')}>
          <p className={m('muted')} style={{ margin: '24px 4px' }}>
            {!state.approvalsLoaded ? 'Loading…' : done ? 'This was answered already.' : 'This is no longer waiting.'}
          </p>
        </div>
        <div className={m('sh-foot')}>
          <Btn onClick={nav.close}>Done</Btn>
        </div>
      </>
    );
  }
  const card = extras.card?.(approval);
  if (card) {
    return (
      <>
        {top}
        <div className={m('sh-body')}>{card}</div>
      </>
    );
  }
  return (
    <>
      {top}
      <ApproveBody approval={approval} code={code} onCode={setCode} />
      <div className={m('sh-foot')}>
        <Answers approval={approval} code={code} onDone={nav.close} />
      </div>
    </>
  );
}

function ApproveBody({ approval, code, onCode }: { approval: Approval; code: string; onCode: (code: string) => void }): JSX.Element {
  const state = useAppState();
  const { phone } = useExtras();
  const bot = botById(state, approval.botId);
  const name = bot?.name ?? 'An agent';
  const facts = useFacts(approval);
  const refusal = useRefusal(approval);
  const { amount, question } = askOf(approval);
  const money = paymentFacts(approval);
  const paying = money ? Number(money.amount.replace(/[^0-9.]/g, '')) : Number.NaN;
  const limit = bot && money ? limitWords(name, bot.budgetUsd, monthSoFar(state, bot.id), paying) : null;
  const always = alwaysAsksLine(approval.detailJson);
  const seen = askConsequence(approval);
  return (
    <div className={m('sh-body')}>
      <Unreachable line="Answer when it’s back" />
      <div className={m('row')} style={{ gap: 10, margin: '6px 0 6px' }}>
        <Av id={approval.botId} name={bot?.name} s={36} />
        <span className={m('two')}>
          <b>{name} asks you</b>
          <small style={{ fontSize: 13, color: 'var(--t2)' }}>{agoWords(approval.createdAt)}</small>
        </span>
      </div>
      {money?.pageDiffers ? (
        <div className={m('pchg')} role="note">
          <Ic i="warn" s={18} />
          <span>
            The page shows {money.pageDiffers}, not {money.amount}. Check it before you say yes
          </span>
        </div>
      ) : null}
      {amount ? (
        <>
          <div className={m('big num')}>{amount}</div>
          <div style={{ fontSize: 17, marginBottom: 16 }}>{question}</div>
        </>
      ) : (
        <div style={{ fontSize: 22, lineHeight: '28px', fontWeight: 600, margin: '12px 0 16px', overflowWrap: 'anywhere' }}>{question}</div>
      )}
      <What approval={approval} />
      <div className={m('card')}>
        {facts.map(([k, v]) => (
          <Kv key={k} k={k}>
            {v}
          </Kv>
        ))}
        {asksForCode(approval) ? (
          <label className={m('kv')}>
            <span>Security code</span>
            <input className="mob-code-in" value={code} inputMode="numeric" autoComplete="off" maxLength={4} placeholder="On the card" aria-label="The card’s security code" onChange={(e) => onCode(e.target.value.replace(/\D/g, ''))} />
          </label>
        ) : null}
      </div>
      {money && parseCheckoutTarget(approval.target) ? <Limit i="shield">{money.to} gets the card’s details when they’re filled in. Your agent presses Pay next, and asks you</Limit> : null}
      {limit ? <Limit i="shield">{limit}, with this</Limit> : null}
      {seen ? <Limit i="agents">{seen.replace(/\.$/, '')}</Limit> : null}
      {always ? <Limit i="shield">{always}</Limit> : null}
      {refusal ? <Limit i="shield">{refusal}</Limit> : null}
      {cantUndo(approval) ? <Limit i="warn">{CANT_UNDO}</Limit> : null}
      <Limit i="rcpt">{phone ? 'Your answer is saved as a receipt, with the time and this phone' : 'Your answer is saved as a receipt, with the time'}</Limit>
    </div>
  );
}

/** A request inside the conversation that made it. The whole of it is one tap away. */
export function AskCard({ approval }: { approval: Approval }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const extras = useExtras();
  const bot = botById(state, approval.botId);
  const facts = useFacts(approval).filter(([k]) => k !== 'Why' && k !== 'Runs on');
  const { amount, question } = askOf(approval);
  const money = paymentFacts(approval);
  const open = (): void => nav.open({ name: 'approval', id: approval.id });
  if (asksForCode(approval) || extras.card?.(approval)) {
    return (
      <button type="button" className={m('card c-ask')} onClick={open}>
        <span className={m('grow two')}>
          <b>{amount ?? 'Needs your approval'}</b>
          <small>{question}</small>
        </span>
        <Ic i="chev" s={18} />
      </button>
    );
  }
  return (
    <div className={m('m blk')}>
      <section className={m('box askc')} aria-label="Waiting for you">
        <button type="button" className={m('row')} style={{ gap: 8 }} onClick={open} aria-label="See all of it">
          <Av id={approval.botId} name={bot?.name} s={24} />
          <b style={{ fontSize: 14 }}>{bot?.name ?? 'An agent'} asks you</b>
          <span className={m('grow')} />
          <span className={m('faint')} style={{ fontSize: 12 }}>
            Details
          </span>
        </button>
        {amount ? (
          <div>
            <div className={m('amt num')}>{amount}</div>
            <div className={m('muted')} style={{ fontSize: 15 }}>
              {question}
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 17, lineHeight: '24px', fontWeight: 600, overflowWrap: 'anywhere' }}>{question}</div>
        )}
        {money ? (
          <div className={m('kvs')}>
            {facts.map(([k, v]) => (
              <Kv key={k} k={k}>
                {v}
              </Kv>
            ))}
          </div>
        ) : null}
        {money?.pageDiffers ? (
          <div className={m('lim')}>
            <Ic i="warn" s={14} />
            <span className={m('tr-mv')}>
              The page shows {money.pageDiffers}, not {money.amount}
            </span>
          </div>
        ) : null}
        {askConsequence(approval) ? (
          <div className={m('lim')}>
            <Ic i="shield" s={14} />
            <span>{askConsequence(approval)?.replace(/\.$/, '')}</span>
          </div>
        ) : null}
        <div className={m('acts2')}>
          <Answers approval={approval} small />
        </div>
      </section>
    </div>
  );
}
