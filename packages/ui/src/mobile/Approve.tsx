import { useState } from 'react';
import { approveRefusal, isAstacInstall, parseCheckoutDetail, parseCheckoutTarget, type Approval } from '@harness/core';
import { useActions, useAppState, type Actions } from '../state/app.js';
import { parseJsonObject } from '../lib/format.js';
import { botById } from '../state/store.js';
import { AstacCardBody } from '../components/AstacCard.js';
import { monthSoFar } from '../components/SpendLimit.js';
import { alwaysAsksLine, CANT_UNDO, cantUndo, whyLine } from '../lib/approvalLines.js';
import { asCards, doingOf, listTitle, listYes, rowOf, whyOnly, type Doing } from '../lib/programAsk.js';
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
  /* A program's request has rows of its own, with where each came from. */
  const rows: Array<readonly [string, string | null | undefined]> = doingOf(approval)?.parts.length ? [] : money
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
export function What({ approval }: { approval: Pick<Approval, 'kind' | 'detail' | 'target' | 'detailJson'> }): JSX.Element | null {
  const its = doingOf(approval);
  if (its?.words) {
    return (
      <div className={m('card')} style={{ padding: '14px 16px', marginBottom: 12, fontSize: 15, lineHeight: '22px', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
        {its.words}
      </div>
    );
  }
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
  const together = asCards(state.pendingApprovals).find((c) => c.includes(approval)) ?? [approval];
  if (together.length > 1) {
    return (
      <>
        {top}
        <ListSheet key={doingOf(approval)!.list!.id} list={together} onDone={nav.close} />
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
  const came = doingOf(approval) ? whyOnly(approval, cameAfterOf(approval)) : null;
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
        <Its of={doingOf(approval)} />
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
      <Said of={doingOf(approval)} />
      {came ? <Limit i="shield">{came}</Limit> : null}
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

const cameAfterOf = (a: Approval): string | undefined => {
  const line = parseJsonObject(a.detailJson ?? '')?.['cameAfter'];
  return typeof line === 'string' ? line : undefined;
};

/** Each part of what a program's yes does, and where it came from. */
function Its({ of }: { of: Doing | null }): JSX.Element | null {
  if (!of || of.parts.length === 0) return null;
  return (
    <>
      {of.parts.map((x, i) => (
        <Kv key={i} k={x.label}>
          {x.value}
          {x.from ? <small className="mob-from">{x.from}</small> : null}
        </Kv>
      ))}
    </>
  );
}
function Said({ of }: { of: Doing | null }): JSX.Element | null {
  if (!of?.says) return null;
  return (
    <div style={{ margin: '14px 4px' }}>
      <b style={{ fontSize: 14 }}>In Its Own Words</b>
      <div style={{ fontSize: 15, overflowWrap: 'anywhere' }}>“{of.says}”</div>
    </div>
  );
}

/** Several a program asks about at once: the computer's one card, one row under another. Each is still answered by itself underneath. */
function ListSheet({ list, onDone }: { list: readonly Approval[]; onDone: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { phone } = useExtras();
  const first = list[0]!;
  const bot = botById(state, first.botId);
  const refusal = useRefusal(first);
  const items = list.map((a) => ({ a, x: doingOf(a)! }));
  const all = items.map((i) => i.x);
  const on = (i: (typeof items)[number]): boolean => picked[i.a.id] ?? !i.x.firstTime;
  const chosen = items.filter(on);
  const face = phone && all.some((x) => x.usd !== null);
  const send = async (yes: ReadonlySet<string>): Promise<void> => {
    if (busy) return;
    setBusy(true);
    let ok = true;
    for (const { a } of [...items].sort((l, r) => Number(yes.has(r.a.id)) - Number(yes.has(l.a.id)))) {
      ok = await decideFromPhone(actions, a.id, yes.has(a.id) ? 'approve_once' : 'deny');
      if (!ok) break;
    }
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <>
      <div className={m('sh-body')}>
        <Unreachable line="Answer when it’s back" />
        <div className={m('row')} style={{ gap: 10, margin: '6px 0 6px' }}>
          <Av id={first.botId} name={bot?.name} s={36} />
          <span className={m('two')}>
            <b>{bot?.name ?? 'An agent'} asks you</b>
            <small style={{ fontSize: 13, color: 'var(--t2)' }}>{agoWords(first.createdAt)}</small>
          </span>
        </div>
        <div style={{ fontSize: 22, lineHeight: '28px', fontWeight: 600, margin: '12px 0 16px', overflowWrap: 'anywhere' }}>{listTitle(all)}</div>
        <div className={m('card')}>
          {items.map((i) => {
            const row = rowOf(i.x);
            const at = open === i.a.id;
            return (
              <div key={i.a.id} className="mob-pickrow">
                <div>
                  <input type="checkbox" checked={on(i)} disabled={busy} aria-label={i.x.title} onChange={(e) => setPicked({ ...picked, [i.a.id]: e.target.checked })} />
                  <button type="button" aria-expanded={at} onClick={() => setOpen(at ? null : i.a.id)}>
                    <span className={m('two grow')}>
                      <span>{row.who}</span>
                      {row.from ? <small className="mob-from">{row.from}</small> : null}
                    </span>
                    {i.x.usd !== null && row.end ? <span className={m('num')}>{row.end}</span> : null}
                  </button>
                </div>
                {at ? (
                  <div>
                    <Its of={i.x} />
                    <What approval={i.a} />
                    <Said of={i.x} />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {refusal ? <Limit i="shield">{refusal}</Limit> : null}
        {items.some((i) => cantUndo(i.a)) ? <Limit i="warn">{CANT_UNDO}</Limit> : null}
        <Limit i="rcpt">Each has a receipt of its own</Limit>
      </div>
      <div className={m('sh-foot')}>
        <button type="button" className={m('btn gold')} disabled={busy || refusal !== null || chosen.length === 0} aria-label={face ? `${listYes(all, chosen.map((i) => i.x))}, with Face ID` : undefined} onClick={() => void send(new Set(chosen.map((i) => i.a.id)))}>
          {face ? <Ic i="face" s={20} /> : null}
          {listYes(all, chosen.map((i) => i.x))}
        </button>
        <button type="button" className={m('btn')} disabled={busy} onClick={() => void send(new Set())}>
          None of Them
        </button>
      </div>
    </>
  );
}

/** A request inside the conversation that made it. The whole of it is one tap away. */
export function AskCard({ approval, list }: { approval: Approval; /** The ones a program asked about with it. */ list?: readonly Approval[] }): JSX.Element {
  const state = useAppState();
  const nav = useNav();
  const extras = useExtras();
  const bot = botById(state, approval.botId);
  const facts = useFacts(approval).filter(([k]) => k !== 'Why' && k !== 'Runs on');
  const { amount, question } = askOf(approval);
  const money = paymentFacts(approval);
  const open = (): void => nav.open({ name: 'approval', id: approval.id });
  if (list && list.length > 1) {
    return (
      <button type="button" className={m('card c-ask')} onClick={open}>
        <span className={m('grow two')}>
          <b>{listTitle(list.map((a) => doingOf(a)!))}</b>
          <small>{bot?.name ?? 'An agent'} asks you. See all of them</small>
        </span>
        <Ic i="chev" s={18} />
      </button>
    );
  }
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
        {doingOf(approval)?.parts.length ? (
          <div className={m('kvs')}>
            <Its of={doingOf(approval)} />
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
