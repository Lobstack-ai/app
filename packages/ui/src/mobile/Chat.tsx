import { asCards } from '../lib/programAsk.js';
import { useEarlier } from '../lib/earlier.js';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { parseHistoryLink, type Approval, type Bot, type Id, type Run } from '@harness/core';
import { useActions, useAppState, useArtifacts, useAttachments, useMessage, type Actions } from '../state/app.js';
import { botById, channelById } from '../state/store.js';
import { readFiles, type PendingAttachment } from '../lib/attach.js';
import { displayChannelName } from '../lib/channel.js';
import { onComposerFill, takeQueuedFill } from '../lib/composerFill.js';
import { BottomFollow } from '../lib/followBottom.js';
import { formatBytes, formatClock } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { receiptPageSteps } from '../lib/receiptPage.js';
import { starterPrompts } from '../lib/starters.js';
import { liveSteps } from '../lib/stepsFold.js';
import { fileKind, kindWord } from '../views/libraryKinds.js';
import { AskCard } from './Approve.js';
import { SAID, saying, useComputers, whenShort } from './data.js';
import { useExtras, useNav } from './nav.js';
import { Btn, Unreachable, useHalf, Who } from './parts.js';
import { Voice } from './Voice.js';
import { Av, Feathers, Ic, m } from './m.js';

/**
 * Talking to one agent. Your words in a bubble; its answer in plain prose
 * under its name, with what it did folded into one line above; the files it
 * made; what it waits on, with the two answers right there.
 *
 * Opening it asks for the conversation through the same action the computer
 * uses, so the store holds the same messages, jobs and approvals.
 */
export function Chat({ threadId }: { threadId: Id }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  useEffect(() => {
    if (state.ready && state.thread?.id !== threadId) void actions.openThread(threadId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, state.ready, threadId]);
  return <ChatView threadId={threadId} />;
}

/** A half-written message waits for you in that conversation. */
const drafts = new Map<Id, string>();

export function ChatView({ threadId }: { threadId: Id }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const nav = useNav();
  const extras = useExtras();
  const { here } = useComputers();
  const [voice, setVoice] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef<BottomFollow | null>(null);
  const thread = state.thread?.id === threadId ? state.thread : null;
  const channel = thread ? channelById(state, thread.channelId) : undefined;
  const team = channel?.kind === 'channel';
  const bot = team ? undefined : botById(state, thread?.botId ?? channel?.memberBotIds[0] ?? null);
  const name = team && channel ? displayChannelName(channel.name) : (bot?.name ?? 'Conversation');
  const now = bot ? saying(state, bot) : null;
  const running = thread ? state.runs.filter((r) => r.status === 'running' || r.status === 'queued') : [];
  const ids = thread ? state.messageIds : [];
  /* A request is drawn with the reply that made it; one whose reply is not here yet goes last. */
  const drawn = new Set(state.runs.filter((r) => ids.includes(r.messageId)).map((r) => r.id));
  const loose = thread ? state.threadApprovals.filter((a) => a.state === 'pending' && !drawn.has(a.runId)) : [];

  /* It opens at its newest message, and follows a reply being written only while you are at the bottom. */
  useEffect(() => {
    const box = scroller.current;
    const inner = list.current;
    if (!box || !inner || !thread) return undefined;
    const f = new BottomFollow(box, setUnseen);
    follow.current = f;
    f.pin();
    const onScroll = (): void => f.scrolled();
    box.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => f.resized());
    ro?.observe(inner);
    ro?.observe(box);
    const off = actions.listen('message.delta', (p) => p.threadId === threadId && f.arrived());
    return () => {
      ro?.disconnect();
      box.removeEventListener('scroll', onScroll);
      off();
      follow.current = null;
    };
  }, [actions, thread?.id, threadId]);
  const older = useEarlier(scroller, ids[0], () => {
    follow.current?.release();
    return actions.loadEarlier();
  });
  const newest = ids.at(-1);
  useEffect(() => {
    if (newest && actions.store.getMessage(newest)?.authorKind === 'human') follow.current?.pin();
  }, [actions, newest]);

  const about = (): void => (bot ? nav.go({ name: 'agent', id: bot.id }) : undefined);
  const status = now?.words.split(' · ')[0] ?? null;
  return (
    <section className={m('view on')} id="m-v-chat">
      <header className={m('chat-h')}>
        <button type="button" className={m('back')} aria-label="Back" onClick={nav.back}>
          <Ic i="back" s={24} />
        </button>
        <button type="button" className={m('who')} aria-label={bot ? `About ${name}` : name} disabled={!bot} onClick={about}>
          {bot && now ? <Who id={bot.id} name={bot.name} s={36} color={now.color} /> : null}
          <span className={m('two grow')}>
            <b className={m('clip')} style={{ fontSize: 16 }}>
              {name}
            </b>
            <small>{team ? (thread?.title.trim() ?? '') : [status, here].filter(Boolean).join(' · ')}</small>
          </span>
        </button>
        {bot ? (
          <button type="button" className={m('ibtn')} aria-label="Details" onClick={about}>
            <Ic i="info" s={22} />
          </button>
        ) : null}
      </header>
      {voice && thread && bot ? <Voice bot={bot} threadId={thread.id} onClose={() => setVoice(false)} /> : null}
      <Unreachable line={`Your messages wait for it`} />
      <div className={m('msgs')} ref={scroller} aria-live="polite" aria-busy={!thread}>
        <div className="mob-msgs" ref={list}>
          {!thread ? <div className={m('day')}>Opening…</div> : null}
          {thread && state.earlier > 0 ? (
            <button type="button" className={`${m('pill')} mob-older`} aria-busy={older.busy} disabled={older.busy} onClick={older.show}>
              {older.busy ? 'Reading…' : 'Show Earlier Messages'}
            </button>
          ) : bot && thread ? extras.intro?.(bot, thread.id) : null}
          {ids.map((id, i) => (
            <Fragment key={id}>
              <Day id={id} before={i > 0 ? ids[i - 1] : undefined} />
              <Message id={id} before={i > 0 ? ids[i - 1] : undefined} runs={state.runs} />
            </Fragment>
          ))}
          {asCards(loose).map((c) => (
            <AskCard key={c[0]!.id} approval={c[0]!} list={c} />
          ))}
        </div>
      </div>
      {unseen ? (
        <div className="mob-newer">
          <button type="button" className={m('pill')} onClick={() => follow.current?.pin()}>
            New reply
            <Ic i="chev" s={14} />
          </button>
        </div>
      ) : null}
      {thread ? <Composer key={thread.id} threadId={thread.id} bot={bot} name={name} running={running} onVoice={bot ? () => setVoice(true) : undefined} /> : null}
    </section>
  );
}

function Day({ id, before }: { id: Id; before: Id | undefined }): JSX.Element | null {
  const message = useMessage(id);
  const last = useMessage(before ?? '');
  if (!message || (last && new Date(last.createdAt).toDateString() === new Date(message.createdAt).toDateString())) return null;
  const day = new Date(message.createdAt).toDateString() === new Date().toDateString() ? 'Today' : whenShort(message.createdAt);
  return <div className={m('day')}>{day}</div>;
}

/** A notice the app wrote, as one plain line. */
const plainNotice = (body: string): string =>
  body
    .replace(/[*_`]{1,2}(\S(?:.*?\S)?)[*_`]{1,2}/g, '$1')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' · ');

function Message({ id, before, runs }: { id: Id; before: Id | undefined; runs: readonly Run[] }): JSX.Element | null {
  const message = useMessage(id);
  const attached = useAttachments(id);
  const extras = useExtras();
  if (!message || message.partOf) return null;
  if (message.authorKind === 'system') return <div className={m('day')}>{plainNotice(message.bodyMd)}</div>;
  if (message.authorKind === 'human') {
    return (
      <>
        <div className={`${m('m me')} mob-me`} data-message-id={id}>
          {message.bodyMd}
          {attached.length > 0 ? <small className={m('muted')}>{attached.map((a) => a.name).join(', ')}</small> : null}
        </div>
        {extras.under?.(message, undefined)}
      </>
    );
  }
  return <Reply id={id} before={before} run={runs.find((r) => r.messageId === id)} />;
}

function openLink(e: React.MouseEvent, actions: Actions, follow: ((e: React.MouseEvent) => boolean) | undefined): void {
  const a = (e.target as HTMLElement).closest('a');
  if (!a || e.defaultPrevented) return;
  const past = parseHistoryLink(a.getAttribute('href') ?? '');
  if (past) {
    e.preventDefault();
    void actions.openThreadAt(past.threadId, past.messageId);
  } else if (follow?.(e)) e.preventDefault();
}

/** An agent's answer: its name, what it did, the words, the files, and what it needs from you. */
function Reply({ id, before, run }: { id: Id; before: Id | undefined; run: Run | undefined }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const extras = useExtras();
  const message = useMessage(id);
  const last = useMessage(before ?? '');
  const files = useArtifacts(id);
  const prose = useRef<HTMLDivElement>(null);
  const html = useMemo(() => (message ? renderMarkdown(message.bodyMd) : ''), [message]);
  const { enhance } = extras;
  useEffect(() => {
    if (!enhance) return undefined;
    let clear: (() => void) | undefined;
    const t = setTimeout(() => {
      clear = enhance(prose.current);
    }, 220);
    return () => {
      clearTimeout(t);
      clear?.();
    };
  }, [enhance, html]);
  if (!message) return null;
  const bot = botById(state, message.authorId);
  const mine = run ? state.threadApprovals.filter((a) => a.runId === run.id) : [];
  const same = last?.authorKind === 'bot' && last.authorId === message.authorId && !run;
  const waiting = !message.bodyMd.trim() && !run;
  return (
    <>
      <article className={m('m ag')} data-message-id={id} aria-label={`${bot?.name ?? 'The agent'} said`}>
        {same ? null : (
          <div className={m('ag-h')}>
            <Av id={message.authorId} name={bot?.name} s={20} />
            <b>{bot?.name ?? 'Agent'}</b>
            <span className={m('num')}>{formatClock(message.createdAt)}</span>
          </div>
        )}
        {run ? <Did run={run} approvals={mine} /> : null}
        {waiting ? (
          <span className={m('dots')} aria-label="Working">
            <i />
            <i />
            <i />
          </span>
        ) : null}
        {message.bodyMd.trim() ? <div className={`${m('ag-t')} mob-md`} ref={prose} onClick={(e) => openLink(e, actions, extras.followLink)} dangerouslySetInnerHTML={{ __html: html }} /> : null}
        {run?.status === 'failed' ? (
          <p className={m('st')} style={{ color: 'var(--err)', margin: '6px 0 0' }}>
            {run.error ? `It couldn’t finish: ${run.error}` : 'It couldn’t finish'}
          </p>
        ) : null}
        {files.map((f) => {
          const word = kindWord(fileKind(f));
          const inside = (
            <>
              <span className={m('fi')} aria-hidden="true">
                {(/\.([a-z0-9]{2,4})$/i.exec(f.name)?.[1] ?? 'File').toUpperCase()}
              </span>
              <span className={m('two grow')}>
                <span className={m('clip')} style={{ fontSize: 14 }}>
                  {f.title || f.name}
                </span>
                <small>{[word, f.bytes > 0 ? formatBytes(f.bytes) : null].filter(Boolean).join(' · ')}</small>
              </span>
            </>
          );
          return extras.openFile ? (
            <button key={f.id} type="button" className={m('filec')} onClick={() => extras.openFile?.(f.id, id)}>
              {inside}
            </button>
          ) : (
            <div key={f.id} className={m('filec')}>
              {inside}
            </div>
          );
        })}
      </article>
      {extras.under?.(message, run)}
      {asCards(mine.filter((a) => a.state === 'pending')).map((c) => (
        <AskCard key={c[0]!.id} approval={c[0]!} list={c} />
      ))}
      {mine.filter((a) => a.decidedBy === 'person' && a.state !== 'pending').map((a) => (
        <Answered key={a.id} approval={a} />
      ))}
    </>
  );
}

/** A request you have answered, where it was asked. */
function Answered({ approval }: { approval: Approval }): JSX.Element {
  const nav = useNav();
  const own = approval.decidedBy === 'policy';
  const [words] = SAID[approval.state === 'granted' ? (own ? 'alone' : 'yes') : own ? 'blocked' : 'no'];
  return (
    <div className={m('m blk')}>
      <button type="button" className={`${m('box ag-ans')} mob-wide`} onClick={() => nav.open({ name: 'receipt', id: approval.runId })}>
        <Ic i={approval.state === 'granted' ? 'check' : 'x'} s={14} />
        <span>
          {words} · {approval.intention}
        </span>
      </button>
    </div>
  );
}

export function forHow(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} second${s === 1 ? '' : 's'}` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
}
const clock = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/**
 * What it did, above its words: each step as it happens, then one line, "Worked
 * for 14 seconds", that opens onto the steps, with the receipt beside it.
 */
function Did({ run, approvals }: { run: Run; approvals: readonly Approval[] }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const nav = useNav();
  const live = run.status === 'running' || run.status === 'queued';
  const detail = state.runDetails[run.id];
  const [open, setOpen] = useState<boolean | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);
  const steps = live
    ? liveSteps(detail?.steps ?? [], detail?.toolCalls ?? []).map((s) => ({ id: s.id, title: s.title, bad: s.state === 'failed', now: s.state === 'now', said: null as string | null }))
    : receiptPageSteps(detail?.steps ?? [], detail?.toolCalls ?? [], approvals).map((s) => ({ id: s.id, title: s.title, bad: s.failed, now: false, said: s.approval?.decidedBy === 'person' ? (s.approval.state === 'granted' ? 'You approved' : 'You declined') : null }));
  const shown = open ?? live;
  const took = run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.startedAt) : null;
  const words = live ? (steps.length > 0 ? 'Working' : 'Thinking') : run.status === 'awaiting_approval' ? 'Waiting for you' : run.status === 'cancelled' ? 'Stopped' : took === null ? 'Worked on it' : `Worked for ${forHow(took)}`;
  const toggle = (): void => {
    if (!detail && !shown) void actions.toggleRun(run.id);
    setOpen(!shown);
  };
  return (
    <div className={m('th', live && 'live', shown && steps.length > 0 && 'open')}>
      <div className={m('th-hr')}>
        <button type="button" className={m('th-h')} aria-expanded={shown && steps.length > 0} data-none={steps.length === 0 ? '' : undefined} onClick={toggle}>
          <Feathers />
          <span className={m('th-w')}>{words}</span>
          {live ? <span className={m('th-s num')}>{clock(Date.now() - Date.parse(run.startedAt))}</span> : null}
          <Ic i="chev" s={14} />
        </button>
        {live ? null : (
          <button type="button" className={m('th-x')} onClick={() => nav.open({ name: 'receipt', id: run.id })}>
            Receipt
          </button>
        )}
      </div>
      <div className={m('th-f')}>
        <ol className={m('th-l')} aria-label={live ? 'What it is doing' : 'What it did'}>
          {steps.map((s) => (
            <li key={s.id} className={m(s.now && 'on', s.bad && 'no')} aria-current={s.now ? 'step' : undefined}>
              <div className={m('th-t')}>
                {s.title}
                {s.bad ? <small>Didn’t work</small> : null}
              </div>
              {s.said ? (
                <div className={m('th-cs')}>
                  <span className={m('th-c')}>
                    <Ic i="rcpt" s={13} w={1.6} />
                    <span>{s.said}</span>
                  </span>
                </div>
              ) : null}
            </li>
          ))}
          {!live && run.status === 'done' && steps.length > 0 ? (
            <li className={m('end')}>
              <div className={m('th-t')}>Finished</div>
            </li>
          ) : null}
        </ol>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- */
/* The box you type in                                               */
/* ---------------------------------------------------------------- */

function Composer({ threadId, bot, name, running, onVoice }: { threadId: Id; bot: Bot | undefined; name: string; running: readonly Run[]; onVoice: (() => void) | undefined }): JSX.Element {
  const actions = useActions();
  const state = useAppState();
  const half = useHalf();
  const [draft, setDraft] = useState(() => drafts.get(threadId) ?? '');
  const [files, setFiles] = useState<PendingAttachment[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const write = (text: string): void => {
    setDraft(text);
    if (text) drafts.set(threadId, text);
    else drafts.delete(threadId);
  };
  useEffect(() => {
    const queued = takeQueuedFill();
    if (queued) write(queued);
    return onComposerFill((text) => {
      write(text);
      box.current?.focus();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  /* One line until there is more to say; then it grows, up to about six. */
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 152)}px`;
  }, [draft]);

  const suggest = bot && !draft ? starterPrompts({ bot, repo: bot.repoId ? state.repos.find((r) => r.id === bot.repoId) : undefined, connectors: state.connectors, skills: state.skills }).slice(0, 3) : [];
  const send = (text: string): void => {
    const words = text.trim();
    if (!words && files.length === 0) return;
    void actions.send(words, undefined, files.map((f) => ({ name: f.name, mediaType: f.mediaType, dataBase64: f.dataBase64 })));
    for (const f of files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    write('');
    setFiles([]);
  };
  const take = async (list: FileList | null): Promise<void> => {
    half.hide();
    if (!list || list.length === 0) return;
    const got = await readFiles([...list], files.length);
    setFiles((had) => [...had, ...got.attachments]);
    for (const no of got.refusals) actions.store.toast('warn', no);
  };
  const stopping = running.length > 0 && !draft.trim() && files.length === 0;

  return (
    <>
      {suggest.length > 0 ? (
        <div className={m('sugs')}>
          {suggest.map((s) => (
            <button key={s} type="button" className={m('sug')} onClick={() => send(s)}>
              {s}
            </button>
          ))}
        </div>
      ) : null}
      {files.length > 0 ? (
        <div className={m('tray')} aria-label="Attached">
          {files.map((f) => (
            <span key={f.key} className={m('tchip')}>
              <span className={m('fi sm')}>{f.kind === 'image' ? 'IMG' : 'TXT'}</span>
              <span className={m('clip')}>{f.name}</span>
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => {
                  if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
                  setFiles((had) => had.filter((x) => x.key !== f.key));
                }}
              >
                <Ic i="x" s={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <form
        className={m('composer')}
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <button type="button" className={m('ibtn')} aria-label="Attach a file" onClick={() => half.show(`Give ${name} a file`, <Attach name={name} onFiles={(l) => void take(l)} />)}>
          <Ic i="plus" s={22} />
        </button>
        <label className={m('inw')}>
          <textarea
            id="m-cin"
            ref={box}
            rows={1}
            value={draft}
            placeholder={`Message ${name}`}
            aria-label={`Message ${name}`}
            autoComplete="off"
            enterKeyHint="send"
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send(draft);
            }}
          />
          {onVoice ? (
            <button type="button" className={m('ibtn sm')} aria-label={`Talk to ${name}`} onClick={onVoice}>
              <Ic i="mic" s={20} />
            </button>
          ) : null}
          {stopping ? (
            <button type="button" className={m('send stop')} aria-label="Stop" onClick={() => running.forEach((r) => void actions.interrupt(r.id))}>
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <rect width="12" height="12" rx="2.5" fill="currentColor" />
              </svg>
            </button>
          ) : (
            <button type="submit" className={m('send')} aria-label="Send">
              <Ic i="up" s={18} w={2.2} />
            </button>
          )}
        </label>
      </form>
    </>
  );
}

/** Give an agent something to read: a photo you take, one you have, or a file. */
function Attach({ name, onFiles }: { name: string; onFiles: (list: FileList | null) => void }): JSX.Element {
  const camera = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const input = { type: 'file', hidden: true, onChange: (e: React.ChangeEvent<HTMLInputElement>) => onFiles(e.target.files) } as const;
  return (
    <>
      <b style={{ fontSize: 17 }}>Give {name} a File</b>
      <p className={m('muted')} style={{ fontSize: 13, margin: '4px 0 12px' }}>
        {name} can read it. Pictures and text files work
      </p>
      <div className={m('row')} style={{ gap: 8, marginBottom: 10 }}>
        <Btn kind="sm grow" onClick={() => camera.current?.click()}>
          <Ic i="camera" s={18} />
          Camera
        </Btn>
        <Btn kind="sm grow" onClick={() => photos.current?.click()}>
          <Ic i="photos" s={18} />
          Photos
        </Btn>
        <Btn kind="sm grow" onClick={() => files.current?.click()}>
          <Ic i="file" s={18} />
          Files
        </Btn>
      </div>
      <input ref={camera} accept="image/*" capture="environment" {...input} />
      <input ref={photos} accept="image/*" multiple {...input} />
      <input ref={files} accept="image/*,text/*,.md,.csv,.json" multiple {...input} />
    </>
  );
}
