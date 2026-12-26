import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bot, Message, MethodParams, Thread } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { dmChannelFor } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { formatRelative } from '../../lib/format.js';
import { openUrl } from '../../lib/openUrl.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { G, p } from '../p.js';
import { Btn, Pick } from '../parts.js';
import { startedIn } from '../spaces.js';
import { FileMark } from './parts.js';
import { baseName, type CodeSession } from './session.js';

/**
 * Chat: one of the person's own agents, beside the code. It is the same
 * conversation as in Lobstack, on the same engine, with the same rules: what
 * needs a yes still waits for one.
 *
 * An agent never edits the files open here. It works in its own copy of the
 * project, on its own branch, and "See Its Changes" opens that.
 */
export interface Attached {
  path: string;
  /** The lines picked in the editor, when some are. */
  from?: number;
  to?: number;
  text?: string;
}

export function ChatSide({ session, about, focus, onClose, onChanges }: { session: CodeSession; /** The file in front, and what is picked in it. */ about: () => Attached | null; focus: number; onClose: () => void; onChanges: (threadId: string) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { repoId } = session.place;
  const bots = useMemo(() => state.bots.filter((b) => !b.archived), [state.bots]);
  /* An agent that already works in this project comes first. */
  const first = bots.find((b) => b.repoId === repoId) ?? bots[0];
  const [botId, setBotId] = useState<string | null>(null);
  const bot: Bot | undefined = bots.find((b) => b.id === botId) ?? first;
  const [thread, setThread] = useState<Thread | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const [listing, setListing] = useState(false);
  const [text, setText] = useState('');
  const [with_, setWith] = useState<Attached | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const channel = bot ? dmChannelFor(state, bot.id) : undefined;
  const works = bot?.repoId === repoId;
  const name = session.root?.name ?? 'this project';

  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);
  const list = useCallback(() => {
    if (channel) void actions.transport.request('thread.list', { channelId: channel.id }).then((t) => setThreads([...t].sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))), () => undefined);
  }, [actions, channel?.id]);
  useEffect(() => {
    setThread(null);
    setMessages([]);
    list();
  }, [list]);

  const openThread = async (id: string): Promise<void> => {
    try {
      const v = await actions.transport.request('thread.get', { threadId: id });
      setThread(v.thread);
      setMessages(v.messages);
      setBusy(v.runs.some((r) => r.status === 'running' || r.status === 'queued'));
      setListing(false);
    } catch (err) {
      session.say(err);
    }
  };

  /* The conversation as it goes. */
  const at = thread?.id;
  useEffect(() => {
    if (!at) return undefined;
    const put = (m: Message): void => setMessages((was) => (was.some((x) => x.id === m.id) ? was.map((x) => (x.id === m.id ? m : x)) : [...was, m]));
    const offs = [
      actions.listen('message.created', ({ message }) => message.threadId === at && put(message)),
      actions.listen('message.updated', ({ message }) => message.threadId === at && put(message)),
      actions.listen('message.delta', (d) => d.threadId === at && setMessages((was) => was.map((m) => (m.id === d.messageId ? { ...m, bodyMd: m.bodyMd + d.text } : m)))),
      actions.listen('run.updated', ({ run }) => {
        if (run.threadId !== at) return;
        const going = run.status === 'running' || run.status === 'queued';
        setBusy(going);
        if (!going) void session.look();
      }),
      actions.listen('thread.updated', ({ thread: t }) => t.id === at && setThread(t)),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, at, session]);
  useEffect(() => {
    // In a block: newer Chromium answers with a promise, and an effect may only return its own clean-up.
    void end.current?.scrollIntoView({ block: 'end' });
  }, [messages, busy]);

  const send = async (): Promise<void> => {
    const words = text.trim();
    if (!words || !bot || !channel || busy) return;
    const a = with_;
    const place = a ? (a.from ? `${a.path}, lines ${a.from} to ${a.to}` : a.path) : null;
    const kind = /\.([a-z0-9]+)$/i.exec(a?.path ?? '')?.[1] ?? '';
    const fence = a?.text ? `\n\n\`\`\`${kind}\n${a.text.slice(0, 12_000)}\n\`\`\`` : '';
    const body = `${words}\n\n${place ? `About \`${place}\` in ${name}.${fence}` : `About the project ${name}.`}`;
    setBusy(true);
    try {
      const t = thread ?? (await actions.transport.request('thread.create', { channelId: channel.id, botId: bot.id, title: words.slice(0, 80), ...startedIn(bot.id) }));
      if (!thread) setThread(t);
      const params: MethodParams['message.send'] = { threadId: t.id, body };
      const { message, botMessage } = await actions.transport.request('message.send', params);
      setMessages((was) => [...was, ...[message, botMessage].filter((m): m is Message => m !== null && !was.some((x) => x.id === m.id))]);
      setText('');
      setWith(null);
      list();
    } catch (err) {
      setBusy(false);
      session.say(err);
    }
  };

  const waiting = thread ? state.pendingApprovals.filter((a) => a.threadId === thread.id) : [];
  if (!bot) {
    return (
      <div className={p('vchat')}>
        <Top title="Chat" onClose={onClose} />
        <div className={p('vcb')}>
          <div className={p('vc-hello')}>
            <b>No Agent Yet</b>
            <small className={p('muted')}>Make one, and ask it about {name} here</small>
            <Btn kind="white" onClick={() => actions.setView({ kind: 'first_bot' })}>
              New Agent
            </Btn>
          </div>
        </div>
      </div>
    );
  }
  const fresh = !thread || listing;
  return (
    <div className={p('vchat')}>
      <Top
        title={fresh ? 'Chat' : thread.title}
        onClose={onClose}
        onNew={() => {
          setThread(null);
          setMessages([]);
          setListing(false);
          setBusy(false);
          box.current?.focus();
        }}
        onList={() => {
          list();
          setListing((v) => !v);
        }}
      />
      <div className={p('vcb')}>
        {fresh ? (
          <div className={p('vc-empty')}>
            {threads.length ? (
              <div className={p('vc-sess')}>
                <div className={p('vc-sh')}>Conversations</div>
                {threads.slice(0, listing ? 30 : 3).map((t) => (
                  <button key={t.id} type="button" className={p('vc-s')} onClick={() => void openThread(t.id)}>
                    <BotSigil id={bot.id} name={bot.name} size={16} />
                    <span className={p('two grow')}>
                      <span className={p('clip')}>{t.title || 'Conversation'}</span>
                      <small>{formatRelative(t.lastActiveAt)}</small>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            {listing ? null : (
              <div className={p('vc-hello')}>
                <BotSigil id={bot.id} name={bot.name} size={28} />
                <b>
                  {bot.name} in {name}
                </b>
                <small className={p('muted')}>
                  {works
                    ? 'Works in its own copy of this project, on its own branch. Your files stay as they are until you bring its work in'
                    : bot.repoId
                      ? 'Works in another project. It can answer about what you send it from here'
                      : 'Can answer about what you send it. Let it work here to have it read and change its own copy of this project'}
                </small>
                {!works && !bot.repoId ? (
                  <Btn kind="sm" onClick={() => void actions.transport.request('bot.update', { botId: bot.id, patch: { repoId } } as MethodParams['bot.update']).then(() => session.note(`${bot.name} works in ${name} now`), (e: unknown) => session.say(e))}>
                    Let It Work Here
                  </Btn>
                ) : null}
              </div>
            )}
          </div>
        ) : (
          <div
            className={p('vc-msgs')}
            role="log"
            aria-label={`Conversation with ${bot.name}`}
            onClick={(e) => {
              const link = (e.target as Element).closest('a');
              if (!link) return;
              e.preventDefault();
              if (/^https?:/i.test(link.href)) void openUrl(link.href);
            }}
          >
            {messages.map((m) => (
              <Said key={m.id} m={m} bot={bot} busy={busy && m === messages[messages.length - 1]} />
            ))}
            {waiting.length ? (
              <div className={p('gt-cn')}>
                <span className={p('two')}>
                  <b>{bot.name} Is Waiting for Your Yes</b>
                  <small className={p('muted')}>{waiting[0]!.intention}</small>
                </span>
                <Btn kind="sm" onClick={() => void actions.openThread(thread.id)}>
                  Review in Lobstack
                </Btn>
              </div>
            ) : null}
            {works && !busy && messages.length > 1 ? (
              <button type="button" className={`${p('link')} os-seechanges`} onClick={() => onChanges(thread.id)}>
                See {bot.name}’s Changes
              </button>
            ) : null}
            <div ref={end} />
          </div>
        )}
      </div>
      <form
        className={p('vc-box')}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className={p('ia-ctx')}>
          {with_ ? (
            <span className={p('ia-chip')}>
              <FileMark path={with_.path} />
              {baseName(with_.path)}
              {with_.from ? `:${with_.from}-${with_.to}` : ''}
              <button type="button" aria-label="Leave it out" onClick={() => setWith(null)}>
                <G i="x" s={10} />
              </button>
            </span>
          ) : null}
          <button
            type="button"
            className={p('ia-add')}
            title="The File in Front, or the Lines You Picked"
            onClick={() => {
              const a = about();
              if (a) setWith(a);
              else session.note('Open a file first');
            }}
          >
            <G i="plus" s={11} />
            Add Context
          </button>
        </div>
        <textarea
          ref={box}
          rows={2}
          value={text}
          placeholder={`Ask ${bot.name}`}
          aria-label={`Message ${bot.name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <div className={p('vc-row')}>
          <Pick label="Agent" value={bot.id} options={bots.map((b) => [b.id, b.name] as const)} onPick={setBotId} />
          <span className={p('grow')} />
          <button type="submit" className={p('ia-send')} aria-label="Send" disabled={!text.trim() || busy}>
            <G d="M12 19V5M6 11l6-6 6 6" s={14} w={2.2} />
          </button>
        </div>
      </form>
    </div>
  );
}

function Top({ title, onClose, onNew, onList }: { title: string; onClose: () => void; onNew?: () => void; onList?: () => void }): JSX.Element {
  return (
    <div className={p('vch')}>
      <b className={p('grow clip')}>{title}</b>
      {onNew ? (
        <Btn kind="ghost icon sm" title="New Chat" aria-label="New Chat" onClick={onNew}>
          <G i="plus" s={15} />
        </Btn>
      ) : null}
      {onList ? (
        <Btn kind="ghost icon sm" title="Conversations" aria-label="Conversations" onClick={onList}>
          <G d="M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7M3 4v4h4" s={15} />
        </Btn>
      ) : null}
      <Btn kind="ghost icon sm" title="Close Chat" aria-label="Close Chat" onClick={onClose}>
        <G i="x" s={14} />
      </Btn>
    </div>
  );
}

function Said({ m, bot, busy }: { m: Message; bot: Bot; busy: boolean }): JSX.Element | null {
  const html = useMemo(() => renderMarkdown(m.bodyMd), [m.bodyMd]);
  if (m.authorKind === 'human') return <div className={`${p('vc-me')} os-old os-said`} dangerouslySetInnerHTML={{ __html: html }} />;
  if (m.authorKind !== 'bot') return <small className={p('muted')}>{m.bodyMd}</small>;
  return (
    <div className={p('vc-ag')}>
      <div className={p('vc-who')}>
        <BotSigil id={bot.id} name={bot.name} size={16} />
        <b>{bot.name}</b>
        {busy ? <small className={p('muted')}>Working…</small> : null}
      </div>
      {m.bodyMd ? <div className="os-old os-said" dangerouslySetInnerHTML={{ __html: html }} /> : null}
    </div>
  );
}
