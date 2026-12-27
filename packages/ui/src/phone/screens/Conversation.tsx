import { useEffect, useMemo, useRef, useState } from 'react';
import { botRuntime, isAstacInstall, type Approval, type Bot, type Id, type Run } from '@harness/core';
import { useActions, useAppState, useArtifacts, useMessage } from '../../state/app.js';
import { botById, teamChannelOf } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { AgentOnRuntime } from '../../components/WhoDoesTheWork.js';
import { RuntimeMark } from '../../components/RuntimeList.js';
import { ArrowUp, Check, ChevronDown, ChevronRight, Cross, Mic, Plus } from '../../components/Icon.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { formatCents } from '../../lib/format.js';
import { replyReceipt } from '../../lib/receipt.js';
import { receiptPageSteps } from '../../lib/receiptPage.js';
import { foldLine, liveSteps } from '../../lib/stepsFold.js';
import { runRuntime, workPlan, workspaceRuntime } from '../../lib/runtimes.js';
import { leashWords } from '../../lib/policy.js';
import { displayChannelName } from '../../lib/channel.js';
import { readFiles, type PendingAttachment } from '../../lib/attach.js';
import { createDictation, withTranscript, type DictationState } from '../../lib/dictation.js';
import { startRecording } from '../../lib/record.js';
import { transcribe } from '../../lib/transcribe.js';
import { fileKind, KindGlyph, kindWord } from '../../views/libraryKinds.js';
import { AstacCardBody } from '../../components/AstacCard.js';
import { Decide } from '../Decide.js';
import { BarHeader } from '../parts.js';
import { go, href } from '../router.js';
import { runtimeOf } from '../hooks.js';
import { askConsequence, askQuestion } from '../words.js';
import { WhoSheet } from './WhoSheet.js';

/** How many lines of a change the card shows before "and N more lines". */
export const DIFF_LINES = 10;

/**
 * An agent conversation, the way the updated phone design draws it (approved
 * 2026-12-15, "make it feel like Claude"): your words in a bubble; the
 * agent's reply in plain prose under its Lob and name, with what it did
 * folded into one muted line above the words; the file it made as a card;
 * what it is waiting on as a question with Approve and Not now; and the
 * receipt line, which opens the run's receipt.
 *
 * The composer is one rounded box: the words on top, then Attach, who does
 * the work ("Lobstack ▾", which opens the Who does the work sheet), the
 * microphone and Send.
 *
 * Opening it asks for the thread through the same action the desktop uses
 * (`thread.get`), so the store holds the same messages, runs and approvals.
 */
export function ConversationScreen({ threadId, sheet = null }: { threadId: Id; sheet?: 'who' | null }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  useEffect(() => {
    if (state.ready && state.thread?.id !== threadId) void actions.openThread(threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, state.ready, threadId]);
  /* A conversation opens at its newest message, where the card waiting on you is. */
  const loaded = state.thread?.id === threadId ? state.messageIds.length : 0;
  useEffect(() => {
    if (loaded > 0) globalThis.scrollTo?.(0, document.documentElement.scrollHeight);
  }, [loaded]);
  return <ConversationView threadId={threadId} sheet={sheet} />;
}

export function ConversationView({ threadId, sheet = null }: { threadId: Id; sheet?: 'who' | null }): JSX.Element {
  const state = useAppState();
  const thread = state.thread?.id === threadId ? state.thread : null;
  const channel = thread ? state.channels.find((c) => c.id === thread.channelId) : undefined;
  const isTeam = channel?.kind === 'channel';
  const botId = thread ? (thread.botId ?? channel?.memberBotIds[0] ?? null) : null;
  const bot = botById(state, botId);
  const team = bot ? teamChannelOf(state, bot.id, thread?.channelId) : null;
  /* The cards a reply asks are drawn with that reply; one whose reply is not here yet goes last. */
  const shownRuns = new Set(state.runs.filter((r) => state.messageIds.includes(r.messageId)).map((r) => r.id));
  const orphans = thread ? state.threadApprovals.filter((a) => a.state === 'pending' && !shownRuns.has(a.runId)) : [];

  return (
    <div className="ph-convo">
      <BarHeader from={{ name: 'home' }}>
        {bot ? <AgentOnRuntime bot={bot} botId={bot.id} size={36} /> : null}
        <span className="ph-bar__names">
          <span className="ph-bar__name">{isTeam && channel ? displayChannelName(channel.name) : (bot?.name ?? 'Conversation')}</span>
          {thread ? <span className="ph-bar__sub">{isTeam ? thread.title : team ? displayChannelName(team.name) : thread.title}</span> : null}
        </span>
      </BarHeader>

      <main className="ph-convo__body" aria-busy={!thread}>
        {!thread ? <p className="ph-empty">{state.threadLoading ? 'Opening…' : 'Loading…'}</p> : null}
        {thread ? state.messageIds.map((id) => <Message key={id} id={id} runs={state.runs} />) : null}
        {orphans.map((a) => (
          <AskCard key={a.id} approval={a} />
        ))}
      </main>

      <Composer thread={thread ? { id: thread.id } : null} bot={isTeam ? undefined : bot} />
      {sheet === 'who' && bot && !isTeam ? <WhoSheet bot={bot} onClose={() => go({ name: 'thread', id: threadId })} /> : null}
    </div>
  );
}

function Message({ id, runs }: { id: Id; runs: readonly Run[] }): JSX.Element | null {
  const message = useMessage(id);
  if (!message) return null;
  if (message.authorKind === 'human') return <p className="ph-msg ph-msg--me">{message.bodyMd}</p>;
  return <Reply id={id} run={runs.find((r) => r.messageId === id) ?? null} />;
}

/** An agent's reply: its Lob and name, the folded steps, the words, the files, its cards and its receipt. */
function Reply({ id, run }: { id: Id; run: Run | null }): JSX.Element | null {
  const state = useAppState();
  const message = useMessage(id);
  const files = useArtifacts(id);
  const html = useMemo(() => (message ? renderMarkdown(message.bodyMd) : ''), [message]);
  if (!message) return null;
  const bot = botById(state, message.authorId);
  const asking = run ? state.threadApprovals.filter((a) => a.runId === run.id && a.state === 'pending') : [];
  return (
    <article className="ph-msg ph-msg--agent" aria-label={`${bot?.name ?? 'The agent'} said`}>
      <span className="ph-reply__who">
        <BotSigil id={message.authorId} name={bot?.name} avatar={bot?.avatar} size={22} />
        <span className="ph-reply__name">{bot?.name ?? 'Agent'}</span>
      </span>
      {run ? <ReplySteps run={run} /> : null}
      {message.bodyMd.trim() ? <div className="ph-prose" dangerouslySetInnerHTML={{ __html: html }} /> : null}
      {files.map((f) => {
        const kind = fileKind(f);
        return (
          <span key={f.id} className="ph-file">
            <span className="ph-file__glyph">
              <KindGlyph kind={kind} size={18} />
            </span>
            <span className="ph-file__text">
              <span className="ph-file__name">{f.title || f.name}</span>
              <span className="ph-file__sub">{kindWord(kind)} · in Library</span>
            </span>
          </span>
        );
      })}
      {asking.map((a) => (
        <AskCard key={a.id} approval={a} />
      ))}
      {run ? <RunFoot run={run} /> : null}
    </article>
  );
}

/**
 * What the agent did, above its words (lib/stepsFold.ts, the desktop's own):
 * while it works, each step with a tick and the one it is on now; once it
 * stops, one muted line -- "Made a spreadsheet and checked it · 3 steps" --
 * that opens onto the steps in plain words.
 */
function ReplySteps({ run }: { run: Run }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const artifacts = useArtifacts(run.messageId);
  const detail = state.runDetails[run.id];
  const steps = detail?.steps ?? [];
  const toolCalls = detail?.toolCalls ?? [];
  const open = state.expandedRuns[run.id] === true;

  if (run.status === 'running' || run.status === 'queued') {
    return (
      <ol className="ph-steps" aria-label="What it is doing">
        {liveSteps(steps, toolCalls).map((s) => (
          <li key={s.id} className={`ph-steps__step is-${s.state}`} aria-current={s.state === 'now' ? 'step' : undefined}>
            <span className="ph-steps__mark" aria-hidden="true">
              {s.state === 'now' ? <span className="ph-steps__dot" /> : s.state === 'failed' ? <Cross size={12} /> : <Check size={12} />}
            </span>
            {s.title}
          </li>
        ))}
      </ol>
    );
  }

  const line = foldLine(steps, toolCalls, artifacts);
  if (!line) return null;
  const bodyId = `ph-steps-${run.id}`;
  return (
    <div className="ph-fold">
      <button type="button" className="ph-fold__line" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => void actions.toggleRun(run.id)}>
        <span className="ph-fold__caret" aria-hidden="true">
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </span>
        {line}
      </button>
      {open ? (
        <ol className="ph-steps" id={bodyId} aria-label="What it did">
          {receiptPageSteps(steps, toolCalls, state.threadApprovals.filter((a) => a.runId === run.id)).map((s) => (
            <li key={s.id} className={`ph-steps__step ${s.failed ? 'is-failed' : 'is-done'}`}>
              <span className="ph-steps__mark" aria-hidden="true">
                {s.failed ? <Cross size={12} /> : <Check size={12} />}
              </span>
              {s.title}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/**
 * Under a reply and its cards: the receipt line, "Receipt · 3 steps · 1
 * approval · $0.02 · 14s →", which opens the receipt; or, for a run that did
 * not finish, what happened to it.
 */
function RunFoot({ run }: { run: Run }): JSX.Element | null {
  const state = useAppState();
  const detail = state.runDetails[run.id];
  if (run.status === 'running' || run.status === 'queued') return null;
  if ((run.status === 'done' || run.status === 'awaiting_approval') && detail) {
    const bot = botById(state, run.botId);
    const own = workspaceRuntime(state.engine, state.provider);
    const plan = workPlan(runRuntime(detail.steps, bot ? botRuntime(bot) : null, run.route), own);
    const approvals = state.threadApprovals.filter((a) => a.runId === run.id).length;
    const receipt = replyReceipt(run, detail.steps, approvals, plan);
    return (
      <a className="ph-runline receipt" href={href({ name: 'receipt', id: run.id })} aria-label={`Receipt: ${receipt}. Open the receipt`}>
        Receipt · {receipt} <span aria-hidden="true">→</span>
      </a>
    );
  }
  const line = runLine(run, detail?.steps.length ?? null);
  return <span className={`ph-runline${line.tone === 'error' ? ' is-error' : ''}`}>{line.text}</span>;
}

/** "Done · 6 steps · $0.13", "Working…", "Waiting on you", "Failed". */
export function runLine(run: Pick<Run, 'status' | 'costUsd'>, steps: number | null): { text: string; tone: 'quiet' | 'error' } {
  const parts: string[] = [];
  switch (run.status) {
    case 'done':
      parts.push('Done');
      break;
    case 'failed':
      return { text: 'Failed', tone: 'error' };
    case 'cancelled':
      parts.push('Stopped');
      break;
    case 'awaiting_approval':
      parts.push('Waiting on you');
      break;
    default:
      parts.push('Working…');
  }
  if (steps) parts.push(`${steps} ${steps === 1 ? 'step' : 'steps'}`);
  if (run.costUsd > 0) parts.push(formatCents(run.costUsd));
  return { text: parts.join(' · '), tone: 'quiet' };
}

/**
 * What the run is stopped on, as a question: "Post “Monthly budget” to the
 * Finance team?", one line more when it is true of every such request, and
 * Approve and Not now. Details shows exactly what it will do (a change as its
 * lines, a command as itself).
 */
function AskCard({ approval }: { approval: Approval }): JSX.Element {
  const [more, setMore] = useState(false);
  const consequence = askConsequence(approval);
  const detail = <Detail approval={approval} />;
  return (
    <section className="ph-card ph-ask" aria-label="Waiting on you">
      <p className="ph-ask__what">
        <span className="ph-ask__q">{askQuestion(approval)}</span>
        {consequence ? <span className="ph-ask__more"> {consequence}</span> : null}
      </p>
      {more || isAstacInstall(approval) ? detail : null}
      <Decide approval={approval} />
      {hasDetail(approval) ? (
        <button type="button" className="ph-ask__details" aria-expanded={more} onClick={() => setMore((v) => !v)}>
          {more ? 'Fewer details' : 'Details'}
        </button>
      ) : null}
    </section>
  );
}

function hasDetail(a: Pick<Approval, 'kind' | 'detail'>): boolean {
  return (a.kind === 'write' && /^(---|\+\+\+|@@)/m.test(a.detail)) || a.kind === 'shell';
}

/** A change as lines, a command as itself, anything else as its target. */
export function Detail({ approval }: { approval: Pick<Approval, 'kind' | 'detail' | 'target'> }): JSX.Element | null {
  if (approval.kind === 'write' && /^(---|\+\+\+|@@)/m.test(approval.detail)) {
    const lines = approval.detail.split('\n').filter((l) => !/^(diff --git|index |--- )/.test(l) && l !== '');
    const shown = lines.slice(0, DIFF_LINES);
    return (
      <div className="ph-code" role="group" aria-label="The change">
        {shown.map((l, i) => {
          const cls = l.startsWith('+++') ? 'file' : l.startsWith('@@') ? 'hunk' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'ctx';
          return (
            <code key={i} className={`ph-code__line is-${cls}`}>
              {cls === 'file' ? l.replace(/^\+\+\+ (b\/)?/, '') : l}
            </code>
          );
        })}
        {lines.length > shown.length ? <span className="ph-code__more">and {lines.length - shown.length} more lines</span> : null}
      </div>
    );
  }
  if (approval.kind === 'shell') {
    return (
      <div className="ph-code">
        <code className="ph-code__line">{approval.detail || approval.target}</code>
      </div>
    );
  }
  if (isAstacInstall(approval)) return <AstacCardBody detail={approval.detail} />;
  return approval.target ? <p className="ph-ask__target">{approval.target}</p> : null;
}

/**
 * The box: the words on top; Attach, who does the work, the microphone and
 * Send under them. The microphone is held, not toggled, as on the computer
 * (lib/dictation.ts): the words land in the box and are never sent on release.
 */
function Composer({ thread, bot }: { thread: { id: Id } | null; bot: Bot | undefined }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [refusals, setRefusals] = useState<string[]>([]);
  const [speech, setSpeech] = useState<DictationState>({ kind: 'idle' });
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const dictation = useMemo(() => createDictation({ record: startRecording, toText: transcribe }, setSpeech), []);
  useEffect(() => () => dictation.abandon(), [dictation]);
  useEffect(() => {
    if (speech.kind !== 'listening') return undefined;
    const up = (): void => {
      void dictation.release().then((said) => {
        if (said === null) return;
        setDraft((prev) => withTranscript(prev, said));
        box.current?.focus();
      });
    };
    globalThis.addEventListener('pointerup', up);
    globalThis.addEventListener('pointercancel', up);
    return () => {
      globalThis.removeEventListener('pointerup', up);
      globalThis.removeEventListener('pointercancel', up);
    };
  }, [speech.kind, dictation]);

  const work = bot ? runtimeOf(state, bot.id) : null;
  const name = bot?.name ?? 'the team';
  const empty = draft.trim() === '' && attachments.length === 0;

  const send = (): void => {
    if (empty || !thread) return;
    const body = draft.trim();
    void actions.send(
      body,
      undefined,
      attachments.map((a) => ({ name: a.name, mediaType: a.mediaType, dataBase64: a.dataBase64 })),
    );
    for (const a of attachments) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    setDraft('');
    setAttachments([]);
    setRefusals([]);
  };

  const attach = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return;
    const result = await readFiles([...files], attachments.length);
    setAttachments((prev) => [...prev, ...result.attachments]);
    setRefusals(result.refusals);
  };

  const heard =
    speech.kind === 'listening'
      ? 'Listening — let go to stop'
      : speech.kind === 'thinking'
        ? 'Writing down what you said…'
        : speech.kind === 'preparing'
          ? 'Getting speech recognition ready. Not listening yet.'
          : speech.kind === 'problem'
            ? speech.message
            : null;

  return (
    <form
      className="ph-composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="ph-composer__box">
        {attachments.length > 0 ? (
          <ul className="ph-attach" aria-label="Attached">
            {attachments.map((a) => (
              <li key={a.key} className="ph-attach__chip">
                <span className="ph-attach__name">{a.name}</span>
                <button
                  type="button"
                  className="ph-attach__x"
                  aria-label={`Remove ${a.name}`}
                  onClick={() => {
                    if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
                    setAttachments((prev) => prev.filter((x) => x.key !== a.key));
                  }}
                >
                  <Cross size={12} />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <label className="ph-sr" htmlFor="ph-reply">
          Reply to {name}
        </label>
        <input
          id="ph-reply"
          ref={box}
          className="ph-composer__input"
          type="text"
          enterKeyHint="send"
          placeholder={`Reply to ${name}…`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="ph-composer__row">
          <button type="button" className="ph-composer__tool ph-composer__attach" aria-label="Attach" disabled={!thread} onClick={() => fileInput.current?.click()}>
            <Plus size={16} />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept="image/*,text/*,.md,.csv,.json"
            onChange={(e) => {
              void attach(e.target.files);
              e.target.value = '';
            }}
          />
          <span className="ph-composer__gap" />
          {bot && work && thread ? (
            <a
              className="ph-work"
              href={href({ name: 'thread', id: thread.id, sheet: 'who' })}
              aria-haspopup="menu"
              aria-label={`Who does the work: ${work.name}`}
            >
              <RuntimeMark mark={work.mark} size={18} />
              <span className="ph-work__name">{work.name}</span>
              <ChevronDown size={12} />
            </a>
          ) : null}
          <button
            type="button"
            className={`ph-composer__tool ph-composer__mic is-${speech.kind}`}
            aria-label={speech.kind === 'listening' ? 'Listening — let go to stop' : 'Hold to speak'}
            aria-pressed={speech.kind === 'listening'}
            disabled={!thread || speech.kind === 'thinking' || speech.kind === 'preparing'}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              void dictation.press();
            }}
          >
            <Mic size={20} />
          </button>
          <button type="submit" className="ph-composer__send" aria-label="Send" disabled={empty || !thread}>
            <ArrowUp size={18} />
          </button>
        </div>
      </div>
      {heard || refusals.length > 0 ? (
        <p className="ph-composer__said" role="status">
          {heard ?? refusals.join(' ')}
        </p>
      ) : (
        <p className="ph-composer__note">{bot ? `${leashWords(bot.approvalPolicy)} · every job leaves a receipt` : 'Every job leaves a receipt'}</p>
      )}
    </form>
  );
}
