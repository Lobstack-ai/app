import { memo, useRef, useState } from 'react';
import { CREATE_KINDS, CREATE_NOUN, describeRoute, firstHeading, isFreeCreditUsed, isOutOfCredit, parseMarkdown, routeLabel, type Approval, type Bot, type CreateKind, type Id, type Intent, type Message, type Run, type RunDetail, type Step, type ToolCall } from '@harness/core';
import { useActions, useAppState, useArtifacts, useAttachments, useMessage, type Actions } from '../../state/app.js';
import { botById, type AppState } from '../../state/store.js';
import { bodyWithoutAsk } from '../../components/AskCard.js';
import { asksHere } from '../../components/FirstAnswerAsk.js';
import { noticeText, worthKeeping } from '../../components/MessageRow.js';
import { Job } from './Jobs.js';
import type { Laid } from './jobWords.js';
import { relayPlaceOf } from '../../components/RelayStrip.js';
import { rememberedBy } from '../../components/RunCard.js';
import { setupAskOf } from '../../components/SetupCard.js';
import { BotSigil } from '../../components/Sigil.js';
import { useSpoken } from './Voice.js';
import { openPricing, openTopUp } from '../../components/TopUp.js';
import { printDocument, saveBytesAs } from '../../lib/attachmentUrl.js';
import { canvasState } from '../../lib/canvasState.js';
import { isBrowserStep } from '../../components/canvas/browserAutoOpen.js';
import { replay } from '../bench.js';
import { copyText } from '../../lib/clipboard.js';
import { queueComposerFill } from '../../lib/composerFill.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { openPage } from '../../lib/openUrl.js';
import { G, p } from '../p.js';
import { Btn, Link, type MenuRow } from '../parts.js';
import { asCards } from '../../lib/programAsk.js';
import { Repeats } from './Repeats.js';
import { Answered, AskCards } from './Approval.js';
import { JobCard, Parts, Question, TookIt, Turns } from './Cards.js';
import { FirstAnswer } from './FirstAnswer.js';
import { Fold, tellFold } from './Fold.js';
import { Given, Made } from './FileTile.js';
import { PutBackLine } from './PutBack.js';
import { SecureCards } from './Secure.js';
import { Chip, isWorking, Steps } from './Steps.js';
import { theirWords } from '../code/words.js';
import { whatRead } from './whatRead.js';
import { Words } from './Words.js';

/** One turn of a conversation, and everything it brought: its steps, its words, its files, and what it asks of you. */

const COPY = 'M9 9h11v11H9zM5 15H4V4h11v1';
const time = (iso: string): string => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const NO_CALLS: readonly ToolCall[] = [];

export function CopyThis({ text }: { text: string }): JSX.Element {
  const actions = useActions();
  const [did, setDid] = useState(false);
  return (
    <button
      type="button"
      className={p('cp-m')}
      aria-label="Copy this message"
      title="Copy"
      onMouseLeave={() => setDid(false)}
      onClick={() =>
        void copyText(text).then((ok) => {
          setDid(ok);
          actions.store.toast(ok ? 'info' : 'warn', ok ? 'Copied' : 'That didn’t copy. Try again');
        })
      }
    >
      {did ? <G i="check" s={14} w={2.2} /> : <G d={COPY} s={14} />}
    </button>
  );
}

export interface TurnProps {
  id: Id;
  run?: Run | undefined;
  detail?: RunDetail | undefined;
  approvals: readonly Approval[];
  /** The same agent said the message above, moments ago: no face and no name again. */
  goesOn?: boolean;
  /** Nothing has been said after it. */
  newest?: boolean;
}

export const Turn = memo(function Turn({ id, run, detail, approvals, goesOn = false, newest = false }: TurnProps): JSX.Element | null {
  const message = useMessage(id);
  if (!message) return null;
  if (message.authorKind === 'system') return <Said message={message} />;
  if (message.authorKind === 'human') return <Mine message={message} />;
  return (
    <>
      <Theirs message={message} run={run} detail={detail} approvals={approvals} goesOn={goesOn} newest={newest} />
      {run ? <SecureCards runId={run.id} calls={detail?.toolCalls ?? NO_CALLS} /> : null}
      <Asks approvals={approvals} />
      {newest && run?.status === 'done' ? <Repeats key={run.id} runId={run.id} /> : null}
    </>
  );
});

/** What Lobstack says in a conversation: an automation that started, an agent that wasn't called in. */
function Said({ message }: { message: Message }): JSX.Element {
  const state = useAppState();
  const who = message.refusal ? (botById(state, message.refusal.botId)?.name ?? 'That agent') : null;
  return (
    <div className={`${p('muted sm')} lob-said`} data-message-id={message.id}>
      {who ? <b>{who} wasn’t called in</b> : null} {noticeText(message.bodyMd)}
    </div>
  );
}

function Mine({ message: m }: { message: Message }): JSX.Element {
  const files = useAttachments(m.id);
  const text = theirWords(m.bodyMd).trim();
  const said = useSpoken(m.id);
  const routed = m.route && (m.route.intent !== 'chat' || m.route.source === 'person') ? routeLabel(m.route) : null;
  return (
    <>
      <div className={`${p('me', said && 'vmsg')} lob-mine`} data-message-id={m.id} title={new Date(m.createdAt).toLocaleString()}>
        <Given files={files} />
        {said ? (
          <span className={p('vtag')}>
            <G i="mic" s={12} />
            You said
          </span>
        ) : null}
        {text ? <Fold max={200}>{/```/.test(text) ? <Words text={text} /> : <span className="lob-plain">{text}</span>}</Fold> : null}
        {text ? <CopyThis text={text} /> : null}
      </div>
      {routed && !m.jobId ? <div className={`${p('muted sm')} lob-route`}>{routed}</div> : null}
      {m.route?.picked && !m.relay ? <TookIt message={m} /> : null}
      {m.relay ? m.relay.play ? <Job job={m as Laid} inChat /> : <Turns message={m} /> : null}
      {m.jobId ? <JobCard jobId={m.jobId} /> : null}
    </>
  );
}

function Theirs({ message: m, run, detail, approvals, goesOn, newest }: { message: Message; run?: Run | undefined; detail?: RunDetail | undefined; approvals: readonly Approval[]; goesOn: boolean; newest: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const given = useAttachments(m.id);
  const made = useArtifacts(m.id);
  const parent = useMessage(m.parentId ?? '');
  const firstPart = useMessage(state.firstAnswer?.firstAnswerMessageId ?? '');
  const bot = botById(state, m.authorId);
  const name = bot?.name ?? 'Agent';
  const body = bodyWithoutAsk(m).trim();
  const live = isWorking(run);
  /* Written while they watched: it stays whole until something comes after it. */
  const watched = useRef(live);
  watched.current ||= live;
  const calls = detail?.toolCalls ?? NO_CALLS;
  const place = relayPlaceOf(parent, m.id);
  const after = place?.after ? botById(state, place.after)?.name : undefined;
  const spoke = useSpoken(m.id);
  const meta = [
    spoke ? 'spoke' : null,
    m.handoffFromBotId ? `from ${botById(state, m.handoffFromBotId)?.name ?? 'an agent'}` : null,
    m.askedBotId ? `asked ${botById(state, m.askedBotId)?.name ?? 'an agent'}` : null,
    place ? `${place.index + 1} of ${place.total}${after ? `, after ${after}` : ''}` : null,
    m.decidedAt ? 'Decision' : null,
    time(m.createdAt),
  ].filter(Boolean);
  return (
    <div className={`${p('them lvm')}${goesOn ? ' lob-on' : ''}`} data-message-id={m.id} title={goesOn ? time(m.createdAt) : undefined}>
      {goesOn ? <i className="lob-gap" /> : <BotSigil id={bot?.id} name={bot?.name} size={32} />}
      <div className={p('lvb')}>
        {goesOn && meta.length === 1 ? null : (
          <div className="lob-who">
            {goesOn ? null : <b>{name}</b>}
            <small>{meta.join(' · ')}</small>
          </div>
        )}
        {run ? (
          <Steps
            run={run}
            steps={detail?.steps}
            calls={calls}
            {...(live ? { onStop: () => void actions.interrupt(run.id) } : {})}
            end={live ? undefined : <EndChips run={run} detail={detail} />}
            watch={live && detail?.steps.some((s) => isBrowserStep(s.summary)) ? <Watch botId={run.botId} /> : undefined}
          />
        ) : null}
        <Answered list={approvals.filter(settled)} />
        <Given files={given} />
        {m.jobId ? <JobCard jobId={m.jobId} /> : body ? (
          <Fold max={newest ? 520 : 300} off={live} open={newest && watched.current}>
            <Words text={body} writing={live} />
          </Fold>
        ) : null}
        {!body && run?.status === 'awaiting_approval' ? <SoFar steps={detail?.steps} /> : null}
        <Made files={made} />
        {!live && body ? <Sources calls={calls} /> : null}
        {calls.some((c) => c.injection) ? (
          <div className={p('apr-n')} role="note">
            <span>Something {name} read contains text that looks like an instruction to it. Read what it asks for next before you approve it</span>
          </div>
        ) : null}
        {calls.map((c) => {
          const kept = rememberedBy(c);
          return kept ? <Remembered key={c.id} id={kept.id} text={kept.remembered} /> : null;
        })}
        {run?.error ? <Trouble run={run} detail={detail} name={name} /> : null}
        {run && !live ? <PutBackLine run={run} calls={detail?.toolCalls} approvals={approvals} title={run.prompt?.slice(0, 80) || state.thread?.title || 'This job'} /> : null}
        {m.ask ? <Question message={m} /> : null}
        <Parts messageId={m.id} />
        {state.firstAnswer && asksHere(state.firstAnswer, m, firstPart) ? <FirstAnswer view={state.firstAnswer} /> : null}
        {body && !live ? <CopyThis text={body} /> : null}
      </div>
    </div>
  );
}

/** Stopped for your yes with nothing written yet: the last thing it said on the way, so the card under it has a reason. */
function SoFar({ steps }: { steps: readonly Step[] | undefined }): JSX.Element | null {
  /* A step that only says a model was called is not something it said. */
  const said = steps?.filter((s) => s.kind === 'think' && (s.reasoning?.trim() || !/^Model call\b/.test(s.summary))).at(-1);
  const text = (said?.reasoning?.trim() || said?.summary.trim()) ?? '';
  if (!text) return null;
  return <Words text={text.length > 600 ? `${text.slice(0, 590).replace(/\s\S*$/, '')}…` : text} />;
}

const Watch = ({ botId }: { botId: string }): JSX.Element => <Chip kind="web" text="Watch the browser" onClick={() => canvasState.openBrowser(botId)} />;

/** Under the finished steps: its receipt, the model that answered and why, and the browser it used. */
function EndChips({ run, detail }: { run: Run; detail: RunDetail | undefined }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const route = run.route ? describeRoute(run.route, (id) => state.models.find((x) => x.id === id && !x.router)?.name) : null;
  const steps = detail?.steps ?? [];
  const browsed = steps.some((s) => s.summary.startsWith('browser/browser_'));
  return (
    <>
      <Chip kind="receipt" text="Receipt" tip="Who said yes, what it ran on and what it cost" onClick={() => actions.setView({ kind: 'run', runId: run.id })} />
      {route ? <Chip kind="cpu" text={route.headline.replace(/^Routed to /, '')} tip={[route.reason, route.note].filter(Boolean).join('. ') || route.headline} onClick={() => actions.setView({ kind: 'run', runId: run.id })} /> : null}
      {browsed && run.status === 'awaiting_approval' ? <Watch botId={run.botId} /> : null}
      {steps.some((s) => s.screenshotSha) ? <Chip kind="web" text="Replay the browser" onClick={() => void replay(actions, run.id)} /> : null}
    </>
  );
}

function Sources({ calls }: { calls: readonly ToolCall[] }): JSX.Element | null {
  const actions = useActions();
  const seen = new Set<string>();
  const list = calls.flatMap((c) => whatRead(c)).filter((t) => t.kind === 'web' && t.url && !seen.has(t.url) && seen.add(t.url));
  if (list.length === 0) return null;
  return (
    <div className={p('lv-src')}>
      <small className={p('muted')}>Read on the web</small>
      <div>
        {list.slice(0, 3).map((t) => {
          const host = ((): string => {
            try {
              return new URL(t.url!).host.replace(/^www\./, '');
            } catch {
              return t.url!;
            }
          })();
          return (
            <button key={t.url} type="button" className={p('lv-s')} title={t.url} onClick={() => void openPage(t.url!, 'lobstack').catch(() => actions.store.toast('error', 'That page didn’t open'))}>
              <span className={p('clip')}>{t.full || t.text}</span>
              <small className={p('clip')}>{host}</small>
            </button>
          );
        })}
      </div>
      {list.length > 3 ? <small className={p('muted')}>and {list.length - 3} more</small> : null}
    </div>
  );
}

function Remembered({ id, text }: { id: Id; text: string }): JSX.Element {
  const actions = useActions();
  const [gone, setGone] = useState(false);
  return (
    <div className={p('pbk-c')}>
      <span className={p('muted')}>{gone ? 'Forgotten' : `Will remember: ${text}`}</span>
      <Link onClick={() => void (gone ? actions.ask('memory.restore', { id }) : actions.ask('memory.forget', { id })).then((r) => r && setGone(!gone))}>{gone ? 'Put It Back' : 'Forget It'}</Link>
    </div>
  );
}

/** It stopped on a problem: what happened, and the thing that fixes it. */
function Trouble({ run, detail, name }: { run: Run; detail: RunDetail | undefined; name: string }): JSX.Element {
  const actions = useActions();
  const failed = [...(detail?.steps ?? [])].reverse().find((s) => s.kind === 'error' || detail?.toolCalls.find((c) => c.stepId === s.id)?.ok === false);
  const again = (): void => void (failed ? actions.resumeFromStep(run.id, failed.id) : run.prompt ? actions.send(run.prompt, run.botId) : undefined);
  /* The language's own words (astac interp.rs): it kept asking, and a person who is asked all day stops reading. */
  const asked = /\basked you (\d+) times, which is its limit/.exec(run.error ?? '')?.[1];
  if (asked) {
    return (
      <div className={p('card')} role="alert">
        <b className={p('apr-t')}>{name} was stopped</b>
        <div>It asked you {asked} times in one run, which is its limit. Nothing more was done</div>
        <div className={p('row g8')} style={{ marginTop: 14 }}>
          <Btn onClick={() => actions.setView({ kind: 'run', runId: run.id })}>See What It Asked</Btn>
          <Btn onClick={() => void actions.updateBot(run.botId, { paused: true }).then(() => actions.store.toast('info', `${name} is paused. It takes no job until you resume it`, { label: 'Undo', run: () => void actions.updateBot(run.botId, { paused: false }) }))}>Pause {name}</Btn>
        </div>
      </div>
    );
  }
  return (
    <>
      <p className="lob-err" role="alert">
        {run.error}
      </p>
      {run.status === 'failed' ? (
        <div className={p('row g8')}>
          <Btn onClick={again}>Try Again</Btn>
          {isFreeCreditUsed(run.error!) ? (
            <>
              <Btn kind="ghost" onClick={() => actions.setView({ kind: 'settings', tab: 'runtime' })}>
                Use Your Own Plan or Key
              </Btn>
              <Btn kind="ghost" onClick={openPricing}>
                See Plans
              </Btn>
            </>
          ) : isOutOfCredit(run.error!) ? (
            <Btn kind="ghost" onClick={openTopUp}>
              Add Credit
            </Btn>
          ) : (
            <Btn kind="ghost" onClick={() => actions.setView({ kind: 'agent', botId: run.botId })}>
              Check {name}
            </Btn>
          )}
          <Btn kind="ghost" onClick={() => actions.store.openReport({ kind: 'run', what: 'A run failed', message: run.error ?? '' })}>
            Send Report
          </Btn>
        </div>
      ) : null}
    </>
  );
}

/** Answered, and nothing more to do about it. What was said goes into the reply it was for, as one line. */
const settled = (a: Approval): boolean => a.state !== 'pending' && !setupAskOf(a);

/** What a reply asks of you now. */
function Asks({ approvals }: { approvals: readonly Approval[] }): JSX.Element | null {
  const [all, setAll] = useState(false);
  const open = approvals.filter((a) => !settled(a));
  if (open.length === 0) return null;
  /* One at a time: the oldest is what it is waiting on. */
  const cards = asCards(open);
  const shown = all ? open : cards[0]!;
  return (
    <>
      <AskCards list={shown} />
      {cards.length > 1 ? (
        <Btn kind="ghost" className="lob-more" aria-expanded={all} onClick={(e) => (tellFold(e.currentTarget), setAll(!all))}>
          {all ? 'Show One at a Time' : `${cards.length - 1} More ${cards.length === 2 ? 'Needs' : 'Need'} Your Yes`}
        </Btn>
      ) : null}
    </>
  );
}

/* ── What a right-click on a message offers, past copying ── */

const titled = (s: string): string => s.replace(/(\w+)$/, (w) => w[0]!.toUpperCase() + w.slice(1));

export function rowsFor(state: AppState, actions: Actions, m: Message): MenuRow[] {
  const rows: MenuRow[] = [];
  const text = m.bodyMd.trim();
  if (m.authorKind === 'human') {
    const reroute = (intent: Intent, kind?: CreateKind): void =>
      void actions.ask('message.reroute', { messageId: m.id, intent, ...(kind ? { kind } : {}) }).then((out) => {
        if (!out) return;
        actions.store.handle('message.updated', { message: out.message });
        if (out.botMessage) actions.store.handle('message.created', { message: out.botMessage });
      });
    const intent = m.route?.intent ?? 'chat';
    if (text) rows.push({ label: 'Change It and Send Again', run: () => queueComposerFill(text) });
    if (text && !m.relay) {
      rows.push(null);
      if (intent !== 'chat') rows.push({ label: 'Answer Here Instead', run: () => reroute('chat') });
      if (intent !== 'delegate') rows.push({ label: 'Do It in the Background', run: () => reroute('delegate') });
      for (const k of CREATE_KINDS) if (!(intent === 'create' && m.route?.kind === k)) rows.push({ label: `Make ${titled(CREATE_NOUN[k])}`, run: () => reroute('create', k) });
    }
    return rows;
  }
  const run = state.runs.find((r) => r.messageId === m.id);
  const bot: Bot | undefined = botById(state, m.authorId);
  if (run) rows.push({ label: 'See the Receipt', run: () => actions.setView({ kind: 'run', runId: run.id }) });
  if (text) {
    rows.push({ label: m.decidedAt ? 'Not a Decision' : 'Mark as a Decision', run: () => void actions.ask('message.markDecision', { messageId: m.id, decided: !m.decidedAt }) });
    if (worthKeeping(text)) {
      const title = firstHeading(parseMarkdown(text)) ?? 'Document';
      rows.push({
        label: 'Save as Word',
        run: () =>
          void actions
            .wordDocument(text, title, bot?.name)
            .then((d) => (d ? saveBytesAs(d.name, d.data, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').then((ok) => ok && actions.store.toast('info', `Saved ${d.name}`)) : undefined))
            .catch(() => actions.store.toast('error', 'That didn’t save. Try again')),
      });
      rows.push({ label: 'Save as PDF', run: () => void printDocument(renderMarkdown(text), title, state.workspace?.logo) });
    }
    const thumb = (up: boolean): void => void actions.ask('feedback.thumb', { messageId: m.id, up }).then((ok) => ok && actions.store.toast('info', up ? `${bot?.name ?? 'It'} will do more like this` : `${bot?.name ?? 'It'} will learn from that. Say what you wanted, and it does better`));
    rows.push(null, { label: 'This Was Good', run: () => thumb(true) }, { label: 'Not What I Wanted', run: () => thumb(false) });
  }
  return rows;
}
