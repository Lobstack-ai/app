import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { approveRefusal, isAstacInstall, spendLimitLine, paymentOnCard, type Approval, type EditedWords } from '@harness/core';
import { useActions, useAppState, type Actions } from '../../state/app.js';
import { botById, teamChannelOf } from '../../state/store.js';
import { monthSoFar } from '../../components/SpendLimit.js';
import { displayChannelName } from '../../lib/channel.js';
import { queueComposerFill } from '../../lib/composerFill.js';
import { clockOf as timeOf } from '../../lib/receiptPage.js';
import { commandWords } from '../../lib/commandWords.js';
import { ruleAgainst, wantRule, workspaceRuleOf } from '../../lib/workspaceRule.js';
import { savedRule } from '../../lib/remembered.js';
import { readLock, useLock } from '../machine.js';
import { G, p } from '../p.js';
import { Btn, Link, Pick } from '../parts.js';
import { AstacAsk } from './AstacAsk.js';
import { asCards, doingOf, listTitle, listYes, notDone, rowOf, wantsTo, type Doing, type Part } from '../../lib/programAsk.js';
import { SetupCard } from './Cards.js';
import { setupAskOf } from '../../components/SetupCard.js';
import { readAsk, type Asked } from './asks.js';
import { Fold } from './Fold.js';
import { pinPad } from './PinPad.js';
import { PrintAsked, PrintOff } from './PrintAsked.js';
import { askedPages, printSheet, type AskedPages } from '../printing.js';
import { SpaceLeft, SpaceOver, SpaceTag } from '../shell/Workspaces.js';
import { Words } from './Words.js';

/** A request for your yes: the design's one card, the same in a conversation, on Home and in Approvals. */

type Answer = { approvalId: string; decision: 'approve_once' | 'approve_for_session' | 'deny'; choice?: 'turn_on'; edited?: EditedWords; feedback?: string; pin?: string; device?: boolean };
/** Null when it went through; else what the service said. */
export async function answer(actions: Actions, a: Answer): Promise<string | null> {
  try {
    await actions.transport.request('approval.decide', a);
    await actions.refreshApprovals();
    return null;
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
  }
}

/** What was decided, in one line, where the card was. */
export function DoneLine({ approval: a }: { approval: Approval }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [back, setBack] = useState(false);
  const yes = a.state === 'granted';
  const name = botById(state, a.botId)?.name ?? 'This agent';
  const saved = savedRule(a, name);
  const did = didOf(a);
  const who = a.state === 'expired' ? 'Nobody answered' : a.decidedBy === 'policy' ? (yes ? 'Allowed' : 'Your rules said no') : state.access?.shared && a.decidedByName ? `${a.decidedByName} ${yes ? 'approved' : 'said no'}` : yes ? 'You approved' : 'Declined';
  return (
    <div className={p('card done')} role="status">
      <span style={{ color: yes && a.decidedBy === 'person' ? 'var(--goldtext)' : 'var(--t2)' }}>
        <G i={yes ? 'check' : 'x'} s={14} />
      </span>
      <span title={a.intention}>{yes ? did : `Didn’t do: ${did}`}</span>
      {saved && saved.kind !== 'conversation' && !back ? (
        <Link onClick={() => void actions.undoRemembered(a).then((ok) => ok && setBack(true))} title={saved.text}>
          Ask Me Again
        </Link>
      ) : null}
      <span className={p('muted')} style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>
        {back ? 'Asks again next time' : `${who}${a.decidedVia && a.decidedViaLabel ? ` on ${a.decidedViaLabel}` : ''} · ${timeOf(a.decidedAt ?? a.createdAt)}`}
      </span>
    </div>
  );
}

const times = (n: number): string => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
/** Everything already answered for one reply, as somebody would say it. The list is there for whoever wants it. */
export function answered(list: readonly Approval[], did: (a: Approval) => string): string {
  const n = (f: (a: Approval) => boolean): number => list.filter(f).length;
  const yes = n((a) => a.state === 'granted' && a.decidedBy !== 'policy');
  const rules = n((a) => a.state === 'granted' && a.decidedBy === 'policy');
  const no = n((a) => a.state === 'denied' && a.decidedBy !== 'policy');
  const kept = n((a) => a.state === 'denied' && a.decidedBy === 'policy');
  const late = n((a) => a.state === 'expired');
  if (list.length === 1) return `${yes ? 'You said yes' : rules ? 'Your rules allowed this' : no ? 'You said no' : kept ? 'Your settings don’t allow this' : 'Nobody answered'}: ${did(list[0]!)}`;
  const parts = [yes ? `you said yes ${times(yes)}` : null, no ? `${yes ? '' : 'you said '}no ${times(no)}` : null, rules ? `your rules allowed ${rules === 1 ? 'one' : rules}` : null, kept ? `your settings stopped ${kept === 1 ? 'one' : kept}` : null, late ? `${late === 1 ? 'one' : late} went unanswered` : null].filter((x) => x !== null);
  const said = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]!;
  return said.charAt(0).toUpperCase() + said.slice(1);
}
const didOf = (a: Approval): string => (a.kind === 'shell' ? commandWords(a.intention) : (doingOf(a)?.title ?? a.intention));

/** To the rule itself, in Settings. */
function SeeTheRule({ name, onGo }: { name: string; onGo?: () => void }): JSX.Element {
  const actions = useActions();
  return (
    <Btn
      onClick={() => {
        wantRule(name);
        onGo?.();
        actions.store.openSettings('permissions');
      }}
    >
      See the Rule
    </Btn>
  );
}

const stoppedBy = (a: Approval): string | null => (a.state === 'denied' && a.decidedBy === 'policy' ? workspaceRuleOf(a) : null);

/** A rule for every agent stopped it: always its own line, because nobody was asked. */
export function Stopped({ approval: a, rule }: { approval: Approval; rule: string }): JSX.Element {
  return (
    <div className="lob-stop" role="status">
      <span className={p('two grow')}>
        <span title={a.intention}>Stopped: {didOf(a)}</span>
        <small className={p('muted')}>Your rule “{rule}”</small>
      </span>
      <SeeTheRule name={rule} />
    </div>
  );
}

export function Answered({ list: all }: { list: readonly Approval[] }): JSX.Element | null {
  return (
    <>
      {all.map((a) => {
        const rule = stoppedBy(a);
        return rule ? <Stopped key={a.id} approval={a} rule={rule} /> : null;
      })}
      <AnsweredRest list={all.filter((a) => !stoppedBy(a))} />
    </>
  );
}

function AnsweredRest({ list }: { list: readonly Approval[] }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (list.length === 0) return null;
  const icon = <G i={list.every((a) => a.state === 'denied') ? 'x' : 'check'} s={14} />;
  if (list.length === 1)
    return (
      <div className="lob-did">
        <div className="lob-did-1">
          {icon}
          <DidRow approval={list[0]!} words={answered(list, didOf)} />
        </div>
      </div>
    );
  return (
    <div className="lob-did">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon}
        <span>{answered(list, didOf)}</span>
        <G i="chev_r" s={12} />
      </button>
      {open ? (
        <ul>
          {list.map((a) => (
            <li key={a.id}>
              <DidRow approval={a} words={a.state === 'granted' ? didOf(a) : `Didn’t do: ${didOf(a)}`} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
function DidRow({ approval: a, words }: { approval: Approval; words: string }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [back, setBack] = useState(false);
  const saved = savedRule(a, botById(state, a.botId)?.name ?? 'This agent');
  return (
    <>
      <span title={a.intention}>{words}</span>
      {saved && saved.kind !== 'conversation' && !back ? (
        <Link onClick={() => void actions.undoRemembered(a).then((ok) => ok && setBack(true))} title={saved.text}>
          Ask Me Again
        </Link>
      ) : null}
      {a.state === 'denied' && a.decidedBy === 'policy' ? <Link onClick={() => actions.setView({ kind: 'agent', botId: a.botId })}>See What It Can Use</Link> : null}
      <small>{back ? 'Asks again next time' : `${a.decidedVia && a.decidedViaLabel ? `on ${a.decidedViaLabel} · ` : ''}${timeOf(a.decidedAt ?? a.createdAt)}`}</small>
    </>
  );
}

export const Diff = ({ text }: { text: string }): JSX.Element => {
  const lines = text.replace(/\n+$/, '').split('\n');
  const file = lines.map((l) => /^\+\+\+ (?:b\/)?(.+)$/.exec(l)?.[1] ?? /^--- a\/(.+)$/.exec(l)?.[1]).filter((x) => x && x !== '/dev/null').pop();
  return (
    <div className={p('diff')} role="group" aria-label="The change">
      {file ? <div className={p('dh')}>{file}</div> : null}
      {lines
        .filter((l) => !/^(\+\+\+|---|diff --git|index )/.test(l))
        .map((l, i) => (
          <div key={i} className={/^\+/.test(l) ? p('add') : /^-/.test(l) ? p('del') : /^@@/.test(l) ? 'lob-hunk' : undefined}>
            {l || ' '}
          </div>
        ))}
    </div>
  );
};

/** The words, which become a place to type when they can be changed. */
function Editable({ text, on, label, className, onText }: { text: string; on: boolean; label: string; className: string; onText: (t: string) => void }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (on && className.includes('apr-x')) {
      const el = box.current!;
      el.focus();
      const r = document.createRange();
      r.selectNodeContents(el);
      r.collapse(false);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(r);
    }
  }, [on, className]);
  /* React keeps its hands off the words while they are being changed. */
  return (
    <div
      ref={box}
      className={p(className)}
      key={on ? 'edit' : text}
      {...(on ? { contentEditable: 'plaintext-only' as unknown as boolean, suppressContentEditableWarning: true, role: 'textbox', 'aria-multiline': true, 'aria-label': label } : {})}
      onInput={(e) => onText((e.target as HTMLElement).innerText)}
    >
      {text}
    </div>
  );
}

function Spend({ approval, usd }: { approval: Approval; /** The whole of a list. */ usd?: number }): JSX.Element | null {
  const state = useAppState();
  const bot = botById(state, approval.botId);
  const pays = paymentOnCard(approval);
  if (!bot || !pays) return null;
  const line = spendLimitLine({ botName: bot.name, budgetUsd: bot.budgetUsd, monthUsd: monthSoFar(state, bot.id), amountUsd: usd ?? pays.amountUsd });
  if (!line) return null;
  return (
    <div className={p('frow')}>
      <span className={p('muted')}>{line.label.replace(/^.*?’s limit/, 'Its limit')}</span>
      <span className={p('num')}>{line.amounts}</span>
    </div>
  );
}

/** A no is one press. Why is worth more to the agent than the no, so the way to say it is right there. */
export function sayWhy(actions: Actions, a: Approval, name: string): void {
  actions.store.toast('info', `${name} won’t do it`, {
    label: 'Say Why',
    run: () => {
      void actions.openThread(a.threadId).then(() => queueComposerFill(`Not “${a.intention.length > 90 ? `${a.intention.slice(0, 88)}…` : a.intention}”, because `));
    },
  });
}

/** Each part of what a yes does, and under it where it came from. */
function Parts({ parts, editing = false, subject, onSubject }: { parts: readonly Part[]; editing?: boolean; subject?: string | undefined; onSubject?: (t: string) => void }): JSX.Element | null {
  if (parts.length === 0) return null;
  return (
    <div className="lob-parts">
      {parts.map((x, i) => (
        <div key={i}>
          <span className={p('muted')}>{x.label}</span>
          <span>
            {x.label === 'Subject' && onSubject ? <Editable className="lob-sub" label="Subject" text={subject ?? x.value} on={editing} onText={onSubject} /> : <span>{x.value}</span>}
            {x.from ? <small className={p('muted')}>{x.from}</small> : null}
          </span>
        </div>
      ))}
    </div>
  );
}

const OwnWords = ({ says }: { says: string }): JSX.Element => (
  <div className="lob-itsown">
    <b>In Its Own Words</b>
    <div>“{says}”</div>
  </div>
);

/** How long an empty box waits before the no goes on its own. */
const NO_WAIT_MS = 45_000;

/**
 * After a no. The program carries on the moment it hears, so the no is held
 * here until there is a reason with it or the person moves on: closing the
 * page, or leaving it, sends it without one. Nothing is done meanwhile.
 */
function SaidNo({ act, name, label, wrong, id, onSend }: { act: string; name: string; label: string; wrong: string | null; id: string; onSend: (why: string) => Promise<string | null> }): JSX.Element {
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const sent = useRef(false);
  const here = useRef(true);
  const out = useRef(onSend);
  out.current = onSend;
  const go = async (words: string): Promise<void> => {
    if (sent.current) return;
    sent.current = true;
    setBusy(true);
    /* It didn't go through: the card says so, and it can be tried again. */
    if (await out.current(words)) {
      sent.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    const leave = (): void => {
      if (!sent.current) {
        sent.current = true;
        void out.current('');
      }
    };
    here.current = true;
    addEventListener('pagehide', leave);
    return () => {
      removeEventListener('pagehide', leave);
      here.current = false;
      /* Only when it is really gone: React takes a card down and puts it back while developing. */
      setTimeout(() => !here.current && leave(), 0);
    };
  }, []);
  useEffect(() => {
    if (why || wrong) return undefined;
    const t = setTimeout(() => void go(''), NO_WAIT_MS);
    return () => clearTimeout(t);
  }, [why, wrong]);
  return (
    <div className={p('card apr')} role="group" aria-label={`${notDone(act)}. ${label}`} id={`approval-${id}`} data-approval-id={id} tabIndex={-1}>
      <div role="status">{notDone(act)}</div>
      <form
        className="lob-no"
        onSubmit={(e) => {
          e.preventDefault();
          void go(why.trim());
        }}
      >
        <label htmlFor={`why-${id}`}>Tell {name} why, if you like</label>
        <input id={`why-${id}`} value={why} maxLength={500} autoComplete="off" autoFocus onChange={(e) => setWhy(e.target.value)} />
        {wrong ? <Note>{wrong}</Note> : null}
        <div className={p('row g8')}>
          <button type="submit" className={p('btn')} disabled={busy || !why.trim()}>
            Tell It
          </button>
          <Btn kind="ghost" disabled={busy} onClick={() => void go('')}>
            Skip
          </Btn>
        </div>
      </form>
    </div>
  );
}

/**
 * Several a program asks about at once, on one card. Each is a request of its
 * own underneath: its own rules, its own yes or no, its own receipt. Nothing
 * is done until all of them are answered.
 */
export function ListCard({ list, away = false, selected = false }: { list: readonly Approval[]; away?: boolean; selected?: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const first = list[0]!;
  const name = botById(state, first.botId)?.name ?? 'An agent';
  const items = list.map((a) => ({ a, x: doingOf(a)! }));
  const all = items.map((i) => i.x);
  const pays = all.some((x) => x.usd !== null);
  const pin = pays && lock?.hasPin === true;
  /* What the person changed. Nobody new is chosen for them. */
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [no, setNo] = useState(false);
  const on = (i: { a: Approval; x: Doing }): boolean => picked[i.a.id] ?? !i.x.firstTime;
  const chosen = items.filter(on);
  const refusal = state.access?.shared && state.access ? approveRefusal(first.startedBy ?? null, state.access.you) : null;
  useEffect(() => {
    if (pays) void readLock(actions);
  }, [actions, pays]);
  const of = all[0]!.list?.of ?? list.length;

  /** One after another, so a problem with one leaves the rest here to answer. The yeses go first: a PIN that is wrong stops it before anything is said. */
  const send = async (yes: ReadonlySet<string>, more: Partial<Answer> = {}): Promise<string | null> => {
    setBusy(true);
    setSaid(null);
    let wrong: string | null = null;
    for (const { a } of [...items].sort((l, r) => Number(yes.has(r.a.id)) - Number(yes.has(l.a.id)))) {
      const { feedback, ...by } = more;
      wrong = await answer(actions, yes.has(a.id) ? { approvalId: a.id, decision: 'approve_once', ...by } : { approvalId: a.id, decision: 'deny', ...(feedback ? { feedback } : {}) });
      if (wrong) break;
    }
    setBusy(false);
    setSaid(wrong);
    return wrong;
  };
  const go = (): void => {
    if (busy || chosen.length === 0) return;
    const yes = new Set(chosen.map((i) => i.a.id));
    if (pin) return pinPad.open({ botId: first.botId, title: listYes(all, chosen.map((i) => i.x)), go: (by) => send(yes, by) });
    void send(yes);
  };
  const title = listTitle(all);
  if (no) return <SaidNo act={all[0]!.act} name={name} label={title} wrong={said} id={first.id} onSend={(why) => send(new Set(), why ? { feedback: why } : {})} />;
  const usd = pays ? chosen.reduce((n, i) => n + (i.x.usd ?? 0), 0) : null;
  const warn = readAsk(first, name).warn;
  return (
    <div className={p('card apr', selected && 'bf-at')} role="group" aria-label={`${title}, from ${name}`} id={`approval-${first.id}`} data-approval-id={first.id} data-list="" tabIndex={-1} aria-current={selected || undefined}>
      <div className={p('apr-h')}>
        <G i={readAsk(first, name).icon} s={14} />
        <span>{wantsTo(name, all[0]!.act) ?? `${name} needs your yes`}</span>
        <SpaceTag threadId={first.threadId} botId={first.botId} />
      </div>
      <div className="lob-does">{title}</div>
      {list.length < of ? <div className={p('sm muted')}>{of - list.length} of {of} answered already. Nothing is done until all are</div> : null}
      <ul className="lob-list">
        {items.map((i) => {
          const row = rowOf(i.x);
          const at = open === i.a.id;
          return (
            <li key={i.a.id}>
              <div>
                <input type="checkbox" checked={on(i)} disabled={busy} aria-label={i.x.title} onChange={(e) => setPicked({ ...picked, [i.a.id]: e.target.checked })} />
                <button type="button" aria-expanded={at} onClick={() => setOpen(at ? null : i.a.id)}>
                  <span className={p('two grow')}>
                    <span>{row.who}</span>
                    {row.from ? <small className={p('muted')}>{row.from}</small> : null}
                  </span>
                  {row.end ? <span className={i.x.usd !== null ? p('num') : 'lob-end'}>{row.end}</span> : null}
                </button>
              </div>
              {at ? <All a={i.a} name={name} /> : null}
            </li>
          );
        })}
      </ul>
      {usd ? <Spend approval={first} usd={usd} /> : null}
      {pays ? <SpaceLeft threadId={first.threadId} botId={first.botId} /> : null}
      {refusal ? <Note>{refusal}</Note> : null}
      {said ? <Note>{said}</Note> : null}
      <div className={p('row g8 apr-f')}>
        <button type="button" className={p('btn gold')} data-act="approve" disabled={busy || refusal !== null || chosen.length === 0} onClick={go}>
          {pin && chosen.length > 0 ? (
            <>
              <G i="key" s={14} />
              &nbsp;
            </>
          ) : null}
          {listYes(all, chosen.map((i) => i.x))}
        </button>
        <Btn kind="ghost" data-act="no" disabled={busy} onClick={() => setNo(true)}>
          None of Them
        </Btn>
        {away ? (
          <Btn kind="ghost" onClick={() => void actions.openThread(first.threadId)}>
            Open
          </Btn>
        ) : null}
        {warn ? (
          <span className={p('warn')}>
            <G i="warn" s={14} />
            Can’t be undone
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** One of a list, whole. */
function All({ a, name }: { a: Approval; name: string }): JSX.Element {
  const it = readAsk(a, name);
  return (
    <div className="lob-one">
      <Parts parts={[...(it.program?.parts ?? []), ...it.rows.map(([label, value]) => ({ label, value, from: null }))]} />
      {it.words ? <div className={p('apr-x')}>{it.words}</div> : null}
      {it.program?.says ? <OwnWords says={it.program.says} /> : null}
      {it.why.length > 0 ? <div className={p('sm muted')}>{it.why.map((w) => w.replace(/\.$/, '')).join('. ')}</div> : null}
    </div>
  );
}

/** Requests, each as its card. What a program asked about together is one. */
export function AskCards({ list, away = false, at }: { list: readonly Approval[]; away?: boolean; /** The one the keys are on. */ at?: string | null }): JSX.Element {
  return (
    <>
      {asCards(list).map((c) => {
        const a = c[0]!;
        const selected = at !== undefined && at !== null && c.some((x) => x.id === at);
        return (doingOf(a)?.list?.of ?? 1) > 1 ? <ListCard key={doingOf(a)!.list!.id} list={c} away={away} selected={selected} /> : setupAskOf(a) ? <SetupCard key={a.id} approval={a} /> : <ApprovalCard key={a.id} approval={a} away={away} selected={selected} />;
      })}
    </>
  );
}

export interface CardProps {
  approval: Approval;
  selected?: boolean;
  /** Said once it is answered, so the page can move on. */
  onDone?: (yes: boolean) => void;
  /** Where the card isn't in its own conversation: the way there. */
  away?: boolean;
  /** Where the page around it says part of this already, or can say it better. */
  as?: Partial<Asked>;
  /** The workspace what it is about is in. */
  space?: string | undefined;
  /** Inside a job on Home, which already says what it is. */
  children?: ReactNode;
}

export const ApprovalCard = memo(function ApprovalCard({ approval: a, selected = false, onDone, away = false, as, space }: CardProps): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const lock = useLock();
  const bot = botById(state, a.botId);
  const name = bot?.name ?? 'An agent';
  const asks = readAsk(a, name, state.liveRuns[a.runId]?.prompt);
  const it: Asked = as ? { ...asks, ...as } : asks;
  const pays = it.warn === 'Moves money' || it.pays === true;
  /* Said no to on this card, and not sent yet: why goes with it. */
  const [no, setNo] = useState(false);
  const pin = pays && lock?.hasPin === true;
  const [editing, setEditing] = useState(false);
  const [words, setWords] = useState<EditedWords | null>(null);
  const [always, setAlways] = useState(false);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const refusal = state.access?.shared && state.access ? approveRefusal(a.startedBy ?? null, state.access.you) : null;
  const team = teamChannelOf(state, a.botId);
  /* The pages of a print: null while they are laid out, words when they couldn't be. */
  const [paper, setPaper] = useState<AskedPages | string | null>(null);
  const isPrint = it.print === true;
  const readPaper = (): void => void askedPages(actions, a.id).then(setPaper, (err: unknown) => setPaper(err instanceof Error ? err.message : String(err)));
  useEffect(() => {
    if (isPrint) readPaper();
  }, [actions, a.id, isPrint]);
  const sheet = isPrint && paper !== null && typeof paper !== 'string' ? paper : null;
  const openSheet = (): void => {
    if (!sheet) return;
    printSheet.open({ what: { approvalId: a.id }, printer: sheet.printer, copies: sheet.copies, color: sheet.color, sent: () => void send('deny', { feedback: 'The person printed it themselves, with their own choices. It is done, so don’t print it again.' }) });
  };
  const alsoOn = state.phone?.out[a.id] ?? [];
  useEffect(() => {
    if (pays) void readLock(actions);
  }, [actions, pays]);

  const send = async (decision: Answer['decision'], more: Partial<Answer> = {}): Promise<string | null> => {
    setBusy(true);
    setSaid(null);
    if (it.checkout?.detail.needsCvc && code && decision !== 'deny') {
      const held = await actions.holdCvc(a.id, code);
      if (!held.ok) {
        setBusy(false);
        setSaid(held.message);
        return held.message;
      }
    }
    const wrong = await answer(actions, { approvalId: a.id, decision, ...more });
    setBusy(false);
    if (wrong) setSaid(wrong);
    else onDone?.(decision !== 'deny');
    return wrong;
  };
  const changed = words && it.edit ? { ...(words.subject !== undefined && words.subject.trim() !== it.title.trim() ? { subject: words.subject.trim() } : {}), ...(words.body !== undefined && words.body.trim() !== (it.words ?? '').trim() ? { body: words.body.trim() } : {}) } : {};
  const edited = Object.keys(changed).length > 0 ? changed : undefined;
  /* The agent sends it itself, and it can't take our words: it is told what to write, and asks again. */
  const asWords = !it.edit && words?.body !== undefined && words.body.trim() !== (it.words ?? '').trim() ? words.body.trim() : null;
  const yes = (choice?: 'turn_on'): void => {
    if (busy) return;
    if (asWords !== null) return void send('deny', { feedback: `Don’t send it as it was. Use exactly these words instead, then ask me again:\n\n${asWords}` }).then((w) => !w && actions.store.toast('info', `${name} has your words, and asks you again before it goes`));
    const what: Partial<Answer> = { ...(edited ? { edited } : {}), ...(choice ? { choice } : {}) };
    if (pin) {
      pinPad.open({ botId: a.botId, title: it.program ? it.title : `Pay ${it.rows.find(([k]) => k === 'To')?.[1] ?? ''} ${it.amount ?? ''}`.replace(/\s+/g, ' ').trim(), go: (by) => send('approve_once', { ...what, ...by }) });
      return;
    }
    void send(always && !edited ? 'approve_for_session' : 'approve_once', what);
  };

  if (no && it.program) return <SaidNo act={it.program.act} name={name} label={it.title} wrong={said} id={a.id} onSend={(why) => send('deny', why ? { feedback: why } : {})} />;

  const against = said ? ruleAgainst(said) : null;
  const canEdit = it.edit !== null || (it.words !== null && it.head.includes('sends as you'));
  const label = [it.head.replace(' · ', '. '), `from ${name}`, it.warn, it.amount, it.title, it.words].filter(Boolean).join('. ');
  const change = canEdit || it.next !== null;
  return (
    <div className={p('card apr', selected && 'bf-at')} role="group" aria-label={label} id={`approval-${a.id}`} data-approval-id={a.id} tabIndex={-1} aria-current={selected || undefined}>
      <div className={p('apr-h')}>
        <G i={it.icon} s={14} />
        <span title={it.head}>{it.head}</span>
        <SpaceTag threadId={a.threadId} botId={a.botId} />
        {space ? <span className={p('ws-tag')}>{space}</span> : null}
        {team && away ? <span className={p('ws-tag clip')}>{displayChannelName(team.name)}</span> : null}
      </div>
      {it.amount ? <div className={p('amt num')}>{it.amount}</div> : null}
      {it.program ? <div className="lob-does">{it.title}</div> : null}
      {it.program ? <Parts parts={it.program.parts} editing={editing && it.edit?.subject !== undefined} subject={words?.subject} onSubject={(t) => setWords((w) => ({ ...w, subject: t }))} /> : null}
      {pays || (it.program && !it.words && it.why.length === 0) ? null : isPrint ? (
        <PrintAsked at={paper}>
          <div className={p('apr-t')}>{it.title}</div>
          <div className={p('apr-x')}>{sheet ? `${sheet.count === 1 ? '1 page' : `${sheet.count} pages`}, ${it.words}` : it.words}</div>
          {it.why.length > 0 ? <div className={p('sm muted')}>{it.why.map((w) => w.replace(/\.$/, '')).join('. ')}</div> : null}
        </PrintAsked>
      ) : (
        <div className={p('apr-b')}>
          {it.program ? null : <Editable className="apr-t" label="Subject" text={words?.subject ?? it.title} on={editing && it.edit?.subject !== undefined} onText={(t) => setWords((w) => ({ ...w, subject: t }))} />}
          {isAstacInstall(a) ? (
            <AstacAsk detail={a.detail} approvalId={a.id} />
          ) : (
            <Fold max={220} off={editing}>
          {it.code === 'change' && it.words ? (
            <Diff text={it.words} />
          ) : it.code === 'command' && it.words ? (
            <pre className="lob-cmd">{it.words}</pre>
          ) : it.document && it.words && !editing ? (
            <div className={`${p('apr-x')} lob-doc`}>
              <Words text={it.words} />
            </div>
          ) : it.words !== null ? (
            <Editable className="apr-x" label="What it says" text={words?.body ?? it.words} on={editing && canEdit} onText={(t) => setWords((w) => ({ ...w, body: t }))} />
          ) : null}
            </Fold>
          )}
          {it.why.length > 0 ? (
            <div className={p('sm muted')} style={{ marginTop: it.words ? 10 : 2 }}>
              {it.why.map((w) => w.replace(/\.$/, '')).join('. ')}
            </div>
          ) : null}
        </div>
      )}
      {(all ? it.rows : it.program ? [] : it.rows.slice(0, pays ? 8 : 5)).map(([k, v], i) => (
        <div key={i} className={p('frow')}>
          <span className={p('muted')}>{k}</span>
          {/* Where money goes is never cut short. */}
          <span className={all || pays ? undefined : 'lob-3'} title={v}>{v}</span>
        </div>
      ))}
      <Spend approval={a} />
      {pays ? <SpaceLeft threadId={a.threadId} botId={a.botId} /> : null}
      {pays && it.why.length > 0 ? <div className={p('sm muted')} style={{ marginTop: 10 }}>{it.why.join('. ')}</div> : null}
      {it.program?.says ? <OwnWords says={it.program.says} /> : null}
      {all && it.raw ? <pre className="lob-cmd">{it.raw}</pre> : null}
      {it.checkout?.kind === 'card' && it.checkout.detail.needsCvc ? (
        <div className={p('tr-ed')}>
          <label className={p('tr-l')}>
            <span className={p('two grow')}>
              <span>Security code</span>
              <small className={p('muted')}>For this payment only. It’s never saved</small>
            </span>
            <span className={p('tr-am')}>
              <input type="password" inputMode="numeric" maxLength={4} autoComplete="off" aria-label="Security code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
            </span>
          </label>
        </div>
      ) : null}
      {editing && it.next ? (
        <div className={p('tr-ed')}>
          <div className={p('tr-l')}>
            <span className={p('two grow')}>
              <span>Next time</span>
              <small className={p('muted')}>{always ? it.next.note : `${name} asks before every one like this`}</small>
            </span>
            <Pick label="Next time" value={always ? 'yes' : 'ask'} options={[['ask', it.next.ask], ['yes', it.next.dont]]} onPick={(v) => setAlways(v === 'yes')} />
          </div>
        </div>
      ) : null}
      {it.checkout ? <Note>{it.checkout.detail.platform ? `${it.checkout.detail.merchant} is ${it.checkout.detail.platform}, which many sellers use. Check who gets paid on the page` : `${it.checkout.detail.merchant} gets your ${it.checkout.kind === 'card' ? 'card' : 'account'} details once they’re filled in. ${name} presses Pay after that, and asks you first`}</Note> : null}
      {sheet && !sheet.ok ? <PrintOff gone={!sheet.printer} name={it.head.replace(/^Print on /, '')} onTurnOn={() => void actions.ask('machine.printer', { id: sheet.printer, what: 'agents' }).then((now) => now && readPaper())} onMyself={openSheet} /> : null}
      {pays ? <SpaceOver approval={a} /> : null}
      {refusal ? <Note>{refusal}</Note> : null}
      {against ? (
        <div className="lob-stop" role="status">
          <span className={p('two grow')}>
            <span>This can’t be approved now</span>
            <small className={p('muted')}>Your rule “{against}” is against it</small>
          </span>
          {/* The rule may be changed there, so the way to say yes is back after it. */}
          <SeeTheRule name={against} onGo={() => setSaid(null)} />
        </div>
      ) : said ? (
        <Note>{said}</Note>
      ) : null}
      <div className={p('row g8 apr-f')} style={pays ? { marginTop: 14 } : undefined}>
        {against ? null : <button type="button" className={p('btn gold')} disabled={busy || refusal !== null || (isPrint && sheet?.ok !== true) || (code.length > 0 && code.length < 3)} data-act="approve" onClick={() => yes()}>
          {pin ? (
            <>
              <G i="key" s={14} />
              &nbsp;Approve with PIN
            </>
          ) : asWords !== null ? (
            'Send It This Way'
          ) : (
            it.yes
          )}
        </button>}
        {a.target.startsWith('trigger:new:') && !against ? (
          <Btn disabled={busy || refusal !== null} onClick={() => yes('turn_on')}>
            Approve and Turn It On
          </Btn>
        ) : null}
        {isPrint ? (
          <Btn data-act="edit" disabled={!sheet} onClick={openSheet}>
            Change
          </Btn>
        ) : null}
        {change ? (
          <Btn data-act="edit" aria-pressed={editing} onClick={() => (setEditing(!editing), setSaid(null))}>
            {editing ? (canEdit ? 'Save' : 'Done') : 'Edit'}
          </Btn>
        ) : null}
        <Btn kind="ghost" data-act="no" disabled={busy} onClick={() => (it.program ? setNo(true) : void send('deny').then((w) => !w && sayWhy(actions, a, name)))}>
          Not Now
        </Btn>
        {it.raw || it.rows.length > 5 ? (
          <Btn kind="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Less' : 'Details'}
          </Btn>
        ) : null}
        {away ? (
          <Btn kind="ghost" onClick={() => void actions.openThread(a.threadId)}>
            Open
          </Btn>
        ) : null}
        {it.warn ? (
          <span className={p('warn')}>
            <G i="warn" s={14} />
            {it.warn}
          </span>
        ) : null}
      </div>
      {pays || alsoOn.length > 0 || (always && !editing) ? (
        <div className={p('sm muted')} style={{ marginTop: 10 }}>
          {always && !editing && it.next ? it.next.note : alsoOn.length > 0 ? `Also on ${alsoOn.join(' and ')}` : pin ? 'Payments always need your PIN' : 'Payments always ask'}
        </div>
      ) : null}
    </div>
  );
});

const Note = ({ children }: { children: ReactNode }): JSX.Element => (
  <div className={p('apr-n')} role="status">
    <span>{children}</span>
  </div>
);
