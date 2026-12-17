import { useEffect, useMemo, useRef, useState } from 'react';
import type { Artifact, Attachment, Bot, DispatchRefusal, Id, Message } from '@harness/core';
import { useActions, useAppState, useArtifacts, useAttachments, useFileResolver, useMessage } from '../state/app.js';
import { firstHeading, parseHistoryLink, parseMarkdown } from '@harness/core';
import type { Actions } from '../state/app.js';
import { botById, channelById } from '../state/store.js';
import { formatBytes, formatClock } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { useReveal } from '../lib/useReveal.js';
import { composeRevealed, splitRevealed } from '../lib/streamReveal.js';
import { attachmentHref, downloadArtifact, loadAttachmentUrl, printDocument, saveBytesAs } from '../lib/attachmentUrl.js';
import { Page, Paperclip, ThumbDown, ThumbUp } from './Icon.js';
import { ReplySteps } from './RunCard.js';
import { fileKind, KindGlyph, kindWord } from '../views/libraryKinds.js';
import { BotSigil } from './Sigil.js';
import { lobForRun } from '../lib/liveRuns.js';
import { ThinkingBlock, reasoningSteps } from './ThinkingBlock.js';
import { JobCard } from './JobCard.js';
import { ArtifactViewer, artifactTarget, type ViewerTarget } from './ArtifactViewer.js';
import { followLink, openInCanvas } from './Canvas.js';
import { linkAction } from '../lib/links.js';
import { browserFor } from '../lib/openUrl.js';
import { RouteChip } from './RouteChip.js';
import { PickLine } from './PickLine.js';
import { TeamParts } from './TeamParts.js';
import { RelayStrip, relayPlaceOf } from './RelayStrip.js';
import { AskCard, bodyWithoutAsk } from './AskCard.js';
import { InlinePreview, inlineKind, isInteractive } from './preview/InlinePreview.js';
import { enhance, needsEnhance } from '../lib/preview/enhance.js';
import { useHighlighterVersion } from '../lib/preview/highlight.js';
import { CodeText } from './CodeText.js';
import { FirstAnswerAsk, asksHere } from './FirstAnswerAsk.js';

/**
 * One turn in the thread.
 *
 * It subscribes to its own message and nothing else, which is the point: while
 * a run streams, this component re-renders and its forty siblings do not.
 *
 * Both turns share one left edge and one measure, because a thread that
 * alternates between a right-aligned bubble and a left-aligned block is a chat
 * toy. What separates them is weight, not geometry: the bot is announced by a
 * small round avatar and its name, and the human turn is a quiet block on a
 * barely-lifted ground with no avatar chrome at all. The timestamp is there
 * when you look for it and invisible when you are not.
 */
/**
 * A link in a message, clicked. A link a bot wrote to an earlier conversation
 * (`search_history` hands them out) opens that conversation here, at the
 * message. A web link does what lib/links.ts decides -- a file already in the
 * thread opens in the canvas, a media file is previewed there, a page opens
 * in Lobstack's browser (the person's own on ⌘/Ctrl/Shift-click) -- because the default, `target="_blank"`, does
 * nothing at all in the desktop app's webview.
 */
function openMessageLink(e: React.MouseEvent, actions: Actions): void {
  if (e.defaultPrevented || e.button !== 0) return;
  const a = (e.target as HTMLElement).closest('a');
  if (!a) return;
  const href = a.getAttribute('href') ?? '';
  const history = parseHistoryLink(href);
  if (history) {
    e.preventDefault();
    void actions.openThreadAt(history.threadId, history.messageId);
    return;
  }
  const act = linkAction(href, actions.store.findArtifactBySource);
  if (!act) return;
  e.preventDefault();
  followLink(act, (text) => actions.store.toast('error', text), browserFor(e));
}

/**
 * A system notice as one plain line. The scheduler writes its notices in
 * Markdown ("**Schedule: Daily summary for #ops**", then "_Started on
 * schedule._" as a second paragraph) and this row shows text, not Markdown,
 * so the asterisks and underscores used to show as typed. Bold and italic
 * markers go, paragraphs are joined with a dot; backticks stay for CodeText.
 */
export function noticeText(body: string): string {
  return body
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|\s)_(\S(?:.*?\S)?)_(?=[\s.,;:!?]|$)/gm, '$1$2')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');
}

export function MessageRow({ id }: { id: Id }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const message = useMessage(id);
  /* A reply that is one turn of a relay is placed by its parent's relay. */
  const parent = useMessage(message?.parentId ?? '');
  /* The first answer, when it was one teammate's part of a lead's reply: the question goes under the lead's. */
  const firstPart = useMessage(state.firstAnswer?.firstAnswerMessageId ?? '');
  const resolveImage = useFileResolver();
  /* A question with choices is shown in its card, not twice. */
  const body = message ? bodyWithoutAsk(message) : '';
  /* The full highlighter loads the first time a reply has code in it. */
  const hv = useHighlighterVersion(body.includes('```'));
  /*
   * UX 4: an even reveal. While the reply is being written its words are
   * shown at a steady rate (lib/useReveal.ts), and the Markdown is parsed
   * only up to the last finished sentence; the sentence being revealed goes
   * in as plain words (lib/streamReveal.ts).
   */
  const writing = Boolean(
    message && message.authorKind === 'bot' && state.runs.some((r) => r.messageId === message.id && (r.status === 'running' || r.status === 'queued')),
  );
  const shownBody = useReveal(body, writing);
  const revealing = shownBody.length < body.length;
  const split = revealing ? splitRevealed(shownBody) : null;
  const parsed = useMemo(
    () => renderMarkdown(split ? split.head : body, { resolveImage }),
    // `hv` is the highlighter arriving.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [split ? split.head : body, resolveImage, hv],
  );
  const html = split ? composeRevealed(split.head, parsed, split.tail) : parsed;
  const prose = useRef<HTMLDivElement>(null);
  /*
   * Maths, diagrams and pictures are drawn after the HTML is in place. A
   * streaming reply re-renders on every token, so this waits for a pause --
   * a Mermaid diagram redrawn forty times while it is being typed is forty
   * layouts nobody sees.
   */
  useEffect(() => {
    if (!needsEnhance(html)) return undefined;
    let drawn: ReturnType<typeof enhance> | null = null;
    const timer = window.setTimeout(() => {
      drawn = enhance(prose.current);
    }, 220);
    return () => {
      window.clearTimeout(timer);
      drawn?.cleanup();
    };
  }, [html]);

  if (!message) return null;

  if (message.authorKind === 'system') {
    return message.refusal ? (
      <RefusedRow message={message} />
    ) : (
      <article className="msg msg--system">
        <span className="msg--system__text"><CodeText text={noticeText(message.bodyMd)} /></span>
      </article>
    );
  }

  const human = message.authorKind === 'human';
  const bot: Bot | undefined = human ? undefined : botById(state, message.authorId);
  const handoff = botById(state, message.handoffFromBotId);
  const asked = botById(state, message.askedBotId);
  const attachments = useAttachments(message.id);
  const artifacts = useArtifacts(message.id);
  const [viewing, setViewing] = useState<ViewerTarget | null>(null);
  /*
   * An empty body means "still working" only when nothing else arrived with
   * it. A message that is one screenshot and no words has an empty body
   * forever, and the dots would spin under it for the life of the thread.
   */
  const hasAttachments = attachments.length > 0;
  /* What the bot reasoned before this reply, when the engine showed it. */
  const run = human ? undefined : state.runs.find((r) => r.messageId === message.id);
  const place = human ? null : relayPlaceOf(parent, message.id);
  const after = place?.after ? botById(state, place.after) : undefined;
  /*
   * The reasoning of a finished reply is folded into its run's "Details"
   * (RunCard's QuietRun) with the rest of how it was made -- in every
   * conversation since 2026-11-01, DMs too; while the reply is still being
   * written it shows here, live.
   */
  const inTeam = channelById(state, state.thread?.channelId)?.kind === 'channel';
  const thinkingLive = !message.bodyMd && run?.status === 'running';
  const thinking = run && thinkingLive ? reasoningSteps(state.runDetails[run.id]?.steps) : [];

  return (
    <article
      className={`msg ${human ? 'msg--human' : 'msg--bot'}${message.decidedAt ? ' is-decision' : ''}${inTeam ? ' msg--team' : ''}`}
      data-message-id={message.id}
    >
      <header className="msg__head">
        {/*
          The author's face carries what the reply is doing (Sigil.tsx): the
          presence dot at its corner while it is written, waits on your yes,
          or failed. Done, there is no dot, so a thread read later is a row
          of quiet faces.
        */}
        {human ? null : <BotSigil id={bot?.id} name={bot?.name} size={28} state={lobForRun(run)} />}
        <span className="msg__author">{human ? 'You' : (bot?.name ?? 'Agent')}</span>
        {handoff ? <span className="chip">via {handoff.name}</span> : null}
        {/*
          One bot speaking to another, said once where a reader looks rather than
          left inside the sentence. `ask_teammate` writes "**@Ben** ..." into the
          body, which reads correctly and is still only prose -- a skim of the
          thread cannot tell it from Ana merely mentioning Ben. A handoff has had
          its chip from the start; this is the same courtesy for the tool the
          product is named for.
        */}
        {asked ? (
          <span className="chip">
            <BotSigil id={asked.id} name={asked.name} size={14} />
            asked {asked.name}
          </span>
        ) : null}
        {place ? (
          <span className="chip msg__relay-place" title="One turn of a relay: the agents you named take turns">
            {place.index + 1} of {place.total}
            {after ? ` · after ${after.name}` : ''}
          </span>
        ) : null}
        {message.decidedAt ? <span className="chip msg__decision">Decision</span> : null}
        {human && message.bodyMd.trim() ? <RouteChip message={message} /> : null}
        <time className="msg__time" dateTime={message.createdAt}>
          {formatClock(message.createdAt)}
        </time>
        {!human && message.bodyMd.trim() ? <Thumbs messageId={message.id} /> : null}
        {message.bodyMd.trim() ? (
          <button
            type="button"
            className="msg__mark"
            aria-pressed={Boolean(message.decidedAt)}
            title={
              message.decidedAt
                ? 'Unmark as a decision'
                : 'Mark as a decision: it comes first when anyone, or any agent, searches past conversations'
            }
            onClick={() => void actions.ask('message.markDecision', { messageId: message.id, decided: !message.decidedAt })}
          >
            {message.decidedAt ? 'Unmark decision' : 'Mark as Decision'}
          </button>
        ) : null}
      </header>
      {/* What it did, folded into one line above what it says; the live list while it works (RunCard.tsx). */}
      {run ? <ReplySteps run={run} /> : null}
      {hasAttachments ? <AttachmentStrip attachments={attachments} onView={setViewing} /> : null}
      {message.jobId && !human ? (
        <JobCard jobId={message.jobId} />
      ) : null}
      {thinking.length > 0 ? <ThinkingBlock steps={thinking} effort={run?.effort ?? null} live={thinkingLive} /> : null}
      <div className="msg__body" hidden={Boolean(message.jobId && !human)}>
        {message.bodyMd ? (
          body.trim() ? (
          <div
            className="prose"
            ref={prose}
            onClick={(e) => openMessageLink(e, actions)}
            dangerouslySetInnerHTML={{ __html: html }}
          />
          ) : null
        ) : hasAttachments || writing ? null : (
          /* Before there is a run; once there is one, its steps say it is working (ReplySteps). */
          <p className="msg__thinking">
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
            {/* The run's own working row says what it is doing and for how
                long (UX 5); before there is a run, this is the only word. */}
            {writing ? <span className="sr-only">Working</span> : <span className="shimmer">Working</span>}
          </p>
        )}
      </div>
      {!human && message.ask ? <AskCard message={message} /> : null}
      {/* A lead's answer in a channel: the teammates' parts, folded under it (agent channels, step 2). */}
      {!human ? <TeamParts messageId={message.id} /> : null}
      {human && message.route?.picked && !message.relay ? <PickLine message={message} /> : null}
      {human && message.relay ? <RelayStrip message={message} /> : null}
      {/* The brief at the top of a job's own thread carries the job's card under it. */}
      {message.jobId && human ? <JobCard jobId={message.jobId} /> : null}
      {/*
        * AFTER the body, where attachments are before it.
        *
        * An attachment is context FOR a message -- the thing you are asking
        * about -- so it reads above what you said. An artifact is the
        * message's OUTPUT: the bot explains what it did and then hands you
        * the file. Putting them in the same place would make "here is the
        * report I made" render above the sentence introducing it.
        */}
      {artifacts.length > 0 ? <ArtifactStrip artifacts={artifacts} onView={openInCanvas} /> : null}
      {!human && state.firstAnswer && asksHere(state.firstAnswer, message, firstPart) ? <FirstAnswerAsk view={state.firstAnswer} /> : null}
      {!human && message.bodyMd && worthKeeping(message.bodyMd) ? (
        <KeepAs markdown={message.bodyMd} html={html} author={bot?.name} />
      ) : null}
      {/* Owned by the row whose chip was clicked. Only one can be open,
          because only one chip can be clicked. */}
      {viewing ? <ArtifactViewer target={viewing} onClose={() => setViewing(null)} /> : null}
    </article>
  );
}

/**
 * What the brakes are called, where a person can see them.
 *
 * The dispatcher's six refusals are the only thing between "bots can address
 * each other" and an exchange that runs until a budget stops it. Each already
 * wrote a sentence into the thread -- deliberately, because a cap that engages
 * silently is indistinguishable from a bot that ignored its colleague -- and
 * that sentence explains its own occasion well. What it does not say is what
 * KIND of stop this was, so two people reading two different sentences cannot
 * tell they hit the same limit.
 *
 * So the reason gets a name, in the workspace's own words rather than the
 * union's: nobody watching a thread knows what `fanout` means, and everybody
 * knows what "too many at once" means.
 */
const REFUSAL_LABEL: Record<DispatchRefusal, string> = {
  depth: 'too many agent replies',
  cooldown: 'too fast',
  fanout: 'too many at once',
  self: 'addressed itself',
  unattended: 'nobody watching',
  unavailable: 'could not start',
  relay: 'next in the relay',
};

/**
 * A bot was addressed and the workspace did not call it in.
 *
 * Its own row rather than the plain system line, for two reasons.
 *
 * The line was printing `**Ben was not called in**` as literal asterisks. A
 * system message is rendered as text, the dispatcher was writing markdown into
 * it, and the `\n\n` collapsed to a space -- so the one surface built to make a
 * brake visible was showing its own markup as noise. The heading is drawn here
 * now, from the bot the row names, and the body carries the sentence alone.
 *
 * And a refusal is not the same kind of event as the other system lines: it is
 * the product declining to spend money on somebody's behalf, which is worth
 * recognising at a glance rather than reading.
 */
function RefusedRow({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const refusal = message.refusal;
  const bot = botById(state, refusal?.botId ?? null);
  if (!refusal) return null;

  return (
    <article className="msg msg--refused">
      <header className="msg__head">
        <BotSigil id={bot?.id} name={bot?.name} size={20} />
        <span className="msg__author">{bot?.name ?? 'That agent'} was not called in</span>
        <span className="chip chip--wait">{REFUSAL_LABEL[refusal.reason]}</span>
      </header>
      <p className="msg--refused__why">{message.bodyMd}</p>
    </article>
  );
}

/**
 * What was attached, under the message it was attached to.
 *
 * Images are shown; a text file is a chip with its name and size. That
 * asymmetry is the point: the reason to attach an image is that somebody needs
 * to look at it, and the reason to attach a CSV is that a bot needs to read it.
 * Rendering the CSV would fill the thread with a thing nobody wants to see.
 *
 * WHY A URL AND NOT THE BYTES
 *
 * The content is served by the daemon at `/attachments/<sha256>` rather than
 * carried inline. A 5MB screenshot as a `data:` URL is 6.7MB of base64 inside
 * the thread payload, re-sent on every reload and held in memory for as long as
 * the thread is open.
 *
 * The URL is the daemon's, not the page's. In the desktop shell those are
 * different origins, and assuming otherwise is what made every attachment in
 * every thread render broken -- see `lib/attachmentUrl.ts` for the whole of
 * that story, including why an image has to be fetched and re-typed rather
 * than pointed at.
 */
function AttachmentStrip({
  attachments,
  onView,
}: {
  attachments: Attachment[];
  onView: (t: ViewerTarget) => void;
}): JSX.Element {
  const images = attachments.filter((a) => a.kind === 'image');
  const files = attachments.filter((a) => a.kind !== 'image');

  /*
   * Images and files get a row each, rather than sharing one wrapping row.
   *
   * They are wildly different heights -- a capped screenshot is 260px and a
   * chip is 32px -- and side by side the short one has to pick a baseline to
   * sit on, none of which looks deliberate. Stacked, each row is made of one
   * kind of thing and every item in it is the same height.
   */
  return (
    <div className="msg__attachments">
      {images.length > 0 ? (
        <div className="msg__att-row">
          {images.map((a) => (
            <AttachmentImage key={a.id} attachment={a} />
          ))}
        </div>
      ) : null}
      {files.length > 0 ? (
        <div className="msg__att-row">
          {files.map((a) => (
            /*
              * A button, not an <a href>. The link went to a route that serves
              * `application/octet-stream`, so in the desktop shell -- which has
              * no download handler -- following it did nothing at all, and in a
              * browser it saved a file named after its SHA-256. Same viewer as
              * an artifact: the thing you wanted was to look at it.
              */
            <button
              key={a.id}
              type="button"
              className="msg-att-file"
              onClick={() =>
                onView({
                  sha256: a.sha256,
                  name: a.name,
                  mediaType: a.mediaType,
                  bytes: a.bytes,
                })
              }
            >
              <Paperclip size={14} />
              <span className="msg-att-file__name">{a.name}</span>
              <span className="msg-att-file__size">{formatBytes(a.bytes)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * One attached image, fetched and re-typed before it is shown.
 *
 * Renders a placeholder rather than a broken-image glyph while the bytes are
 * in flight or if they never arrive: somebody who attached a screenshot and
 * sees a torn-page icon has no way to tell whether their file was lost or the
 * daemon is simply not up, and those want different reactions.
 */
function AttachmentImage({ attachment }: { attachment: Attachment }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { sha256, mediaType, name } = attachment;

  useEffect(() => {
    let live = true;
    let made: string | null = null;
    setFailed(false);
    setUrl(null);
    void loadAttachmentUrl(sha256, mediaType).then(
      (next) => {
        // Unmounted while the fetch was in flight: revoke immediately rather
        // than leak the blob, since the cleanup below has already run.
        if (!live) {
          URL.revokeObjectURL(next);
          return;
        }
        made = next;
        setUrl(next);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [sha256, mediaType]);

  if (failed) {
    return (
      <span className="msg-att-image is-missing" title={name}>
        <Paperclip size={14} />
        <span>{name}</span>
      </span>
    );
  }

  if (!url) return <span className="msg-att-image is-loading" aria-hidden="true" />;

  return (
    <a className="msg-att-image" href={url} target="_blank" rel="noreferrer">
      {/* The name is the alt text. It is what the person called the file,
          and for a screen reader it is the only thing there is. */}
      <img src={url} alt={name} />
    </a>
  );
}

/*
 * The files a bot put into this conversation.
 *
 * NOT a reuse of AttachmentStrip, which looks close enough to tempt it.
 * That component switches on `Attachment.kind` -- a union with exactly two
 * members, neither of which an artifact has -- and its file chip is a bare
 * `href` against a route that serves every blob as `application/octet-stream`.
 * Following that link downloads a file named after its SHA-256, which is fine
 * for a paperclip nobody clicks and useless for the report a bot just made.
 *
 * So: a button, a real filename, and `downloadArtifact` to put the two
 * together. See `lib/attachmentUrl.ts` for why the blob is always typed
 * octet-stream on the way out, whatever the artifact actually is.
 */
function ArtifactStrip({
  artifacts,
  onView,
}: {
  artifacts: Artifact[];
  onView: (t: ViewerTarget) => void;
}): JSX.Element {
  /* A bot's file opens in the canvas beside the conversation (Canvas.tsx). */
  const view = (a: Artifact): void => onView(artifactTarget(a));
  /*
   * Files worth a glance get a card -- the preview on top, the same chip
   * underneath -- and the rest stay chips. Cards first, so a row of chips is
   * never broken up by a tall picture in the middle of it.
   */
  const cards = artifacts.filter((a) => inlineKind(a));
  const chips = artifacts.filter((a) => !inlineKind(a));
  return (
    <div className="msg__artifacts">
      {cards.map((a) => {
        const kind = inlineKind(a)!;
        return (
          <div key={a.id} className={`msg-artcard msg-artcard--${kind}`}>
            {isInteractive(kind) ? (
              <div className="msg-artcard__view">
                <InlinePreview artifact={a} kind={kind} />
              </div>
            ) : (
              <button
                type="button"
                className="msg-artcard__view"
                onClick={() => view(a)}
                aria-label={`Open ${a.name}`}
              >
                <InlinePreview artifact={a} kind={kind} />
              </button>
            )}
            <ArtifactChip artifact={a} onClick={() => view(a)} />
          </div>
        );
      })}
      {chips.map((a) => (
        <ArtifactChip key={a.id} artifact={a} onClick={() => view(a)} />
      ))}
    </div>
  );
}

/**
 * A file the agent made, as a card (the conversation design, approved
 * 2026-12-15): what kind of file it is, its name, and Open. The whole card is
 * the one button, named for what it opens.
 */
function ArtifactChip({ artifact: a, onClick }: { artifact: Artifact; onClick: () => void }): JSX.Element {
  const kind = fileKind(a);
  const name = a.title || a.name;
  return (
    <button type="button" className="msg-art" title={a.name} aria-label={`Open ${name}`} onClick={onClick}>
      <span className="msg-art__glyph" aria-hidden="true">
        <KindGlyph kind={kind} size={20} />
      </span>
      <span className="msg-art__text">
        <span className="msg-art__name">{name}</span>
        {/* The file's own name, for search and for the viewer's tests; the label above already says it aloud. */}
        {a.title && a.title !== a.name ? <span className="sr-only">{a.name}</span> : null}
        <span className="msg-art__title">
          {kindWord(kind)} · {formatBytes(a.bytes)}
        </span>
      </span>
      <span className="msg-art__open" aria-hidden="true">
        Open
      </span>
    </button>
  );
}

/**
 * Is this reply something a person would keep? A short answer is not; a
 * structured one -- headings, a table, a long list -- usually is.
 */
export function worthKeeping(markdown: string): boolean {
  if (markdown.length > 1200) return true;
  return /^#{1,3}\s|^\|.+\|\s*$/m.test(markdown);
}

/**
 * Keep a reply as a document: Word or PDF, from the message itself.
 *
 * Shown under a structured reply, quietly, because a bot that answered in
 * chat when it should have written a document has still written one -- the
 * person should not have to ask again to get it in a form they can send.
 */
function KeepAs({ markdown, html, author }: { markdown: string; html: string; author: string | undefined }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const [busy, setBusy] = useState<'word' | 'pdf' | null>(null);
  const title = firstHeading(parseMarkdown(markdown)) ?? 'Document';

  return (
    <div className="msg__keep">
      <button
        type="button"
        className="msg__keep-btn"
        disabled={busy !== null}
        onClick={() => {
          setBusy('word');
          void actions
            .wordDocument(markdown, title, author)
            .then((doc) =>
              doc
                ? saveBytesAs(
                    doc.name,
                    doc.data,
                    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                  ).then((saved) => {
                    if (saved) actions.store.toast('info', `Saved ${doc.name}.`);
                  })
                : undefined,
            )
            .catch((err: unknown) =>
              actions.store.toast('error', err instanceof Error ? err.message : 'Could not save it.'),
            )
            .finally(() => setBusy(null));
        }}
      >
        <Page size={13} /> {busy === 'word' ? 'Saving…' : 'Word'}
      </button>
      <button
        type="button"
        className="msg__keep-btn"
        disabled={busy !== null}
        onClick={() => {
          setBusy('pdf');
          void printDocument(html, title, state.workspace?.logo).finally(() => setBusy(null));
        }}
      >
        <Page size={13} /> PDF
      </button>
    </div>
  );
}

/**
 * Thumbs on a bot's reply (E7). A thumbs down asks nothing: a correction in
 * the next message says more, and taste reads that too.
 */
function Thumbs({ messageId }: { messageId: string }): JSX.Element {
  const actions = useActions();
  const [given, setGiven] = useState<'up' | 'down' | null>(null);
  const give = (up: boolean): void => {
    setGiven(up ? 'up' : 'down');
    void actions.ask('feedback.thumb', { messageId, up });
  };
  return (
    <span className={`msg__thumbs${given ? ' is-given' : ''}`}>
      <button type="button" className="msg__thumb" aria-pressed={given === 'up'} aria-label="Good reply" title="Good reply" onClick={() => give(true)}>
        <ThumbUp size={13} />
      </button>
      <button type="button" className="msg__thumb" aria-pressed={given === 'down'} aria-label="Not what I wanted" title="Not what I wanted" onClick={() => give(false)}>
        <ThumbDown size={13} />
      </button>
    </span>
  );
}
