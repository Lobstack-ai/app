import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bot, CodeProposal, CodeSessionRow, Message, Step, Thread, ToolCall } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { dmChannelFor } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { createDictation, withTranscript, type DictationState } from '../../lib/dictation.js';
import { formatRelative } from '../../lib/format.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { openUrl } from '../../lib/openUrl.js';
import { startRecording } from '../../lib/record.js';
import { stepLabel } from '../../lib/toolNames.js';
import { transcribe } from '../../lib/transcribe.js';
import { CodingAgentButton, CodingLogo, CODING_AGENTS, ModelButton } from '../ModelPicker.js';
import { changeModels, modelFor, modelOf, useModels } from '../models.js';
import { G, p } from '../p.js';
import { startedIn } from '../spaces.js';
import { Btn, Pick, Pop } from '../parts.js';
import { coderId, readyCoder, STARTS, type Coder } from './coder.js';
import { diffLines, near, places } from './diff.js';
import { FileMark, spotOf } from './parts.js';
import { baseName, isAstac, type CodeSession } from './session.js';

/**
 * Chat: a coding agent beside the code. It is the same conversation as in
 * Lobstack, on the same engine, with the same rules.
 *
 * It works in its own copy of the project, brought up to date each time it is
 * asked something. What it changes there shows here one file at a time, and
 * only your yes puts a file into the project.
 */
export type Mode = 'Agent' | 'Ask' | 'Plan';
export interface Attached {
  path: string;
  /** The lines picked in the editor, when some are. */
  from?: number;
  to?: number;
  text?: string;
}

/** Between what the person wrote and what Lobstack Code adds for the agent. */
const MARK = '\n\n---\nIn Lobstack Code, ';
const MODES: Record<Mode, string> = {
  Agent: 'You work in your own copy of the project. Make the change they ask for there, as small as it can be. They see each file you changed and say yes or no to it, so don’t commit or push. If they only asked a question, answer it.',
  Ask: 'Answer the question. Don’t change any file.',
  Plan: 'Write a short plan of the changes first. Don’t change any file.',
};
export function wordsWith(words: string, project: string, mode: Mode, open: string | null, about: readonly Attached[]): string {
  const lines = [
    `the project ${project}.`,
    ...(open ? [`The file in front of them is \`${open}\`.`] : []),
    ...about.filter((a) => !a.text).map((a) => `They added \`${a.path}\`.`),
    MODES[mode],
    ...about.filter((a) => a.text).map((a) => `Lines ${a.from} to ${a.to} of \`${a.path}\`:\n\n\`\`\`${/\.([a-z0-9]+)$/i.exec(a.path)?.[1] ?? ''}\n${a.text!.slice(0, 12_000)}\n\`\`\``),
  ];
  return `${words}${MARK}${lines.join('\n')}`;
}
export const theirWords = (body: string): string => body.split(MARK)[0]!;

interface Settled {
  proposal: CodeProposal;
  after: string;
  yes: boolean;
}

export function ChatSide({ session: s, coder, mode, setMode, about, ask, onClose }: { session: CodeSession; coder: Coder; mode: Mode; setMode: (m: Mode) => void; /** What is picked in the editor. */ about: () => Attached | null; /** Asked for from a menu: these words, or just the box. */ ask: { words?: string; seq: number }; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const models = useModels();
  const { agent } = coder;
  const [thread, setThread] = useState<Thread | null>(null);
  const bot = (thread ? state.bots.find((b) => b.id === thread.botId) : null) ?? coder.bot;
  const [sessions, setSessions] = useState<CodeSessionRow[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [run, setRun] = useState<{ id: string; act: string; quiet: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [proposals, setProposals] = useState<CodeProposal[]>([]);
  const [settled, setSettled] = useState<Settled[]>([]);
  const [text, setText] = useState('');
  const [added, setAdded] = useState<Attached[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [want, setWant] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const repoId = s.place?.repoId;
  const name = s.root?.name ?? '';
  const open = s.at.kind === 'file' ? s.at.path : null;
  const file = open ? baseName(open) : null;
  const busy = run !== null;

  const list = useCallback(() => {
    if (s.place) void s.ask('code.sessions', {}).then((r) => setSessions(r.sessions), () => undefined);
  }, [s]);
  const fresh = useCallback(() => {
    setThread(null);
    setMessages([]);
    setProposals([]);
    setSettled([]);
    setListing(false);
    setRun(null);
    setProblem(null);
  }, []);
  useEffect(() => {
    fresh();
    list();
  }, [s, fresh, list]);

  const at = thread?.id;
  const readProposals = useCallback(
    async (id: string, put = false): Promise<void> => {
      const { proposals: now } = await s.ask('code.proposals', { threadId: id }).catch(() => ({ proposals: [] as CodeProposal[] }));
      // It was asked to change nothing: whatever it did in its copy is put back.
      if (put) for (const x of now) await s.ask('code.settle', { threadId: id, path: x.path, id: x.id, yes: false }).catch(() => undefined);
      setProposals(put ? [] : now);
    },
    [s],
  );
  const openSession = async (id: string): Promise<void> => {
    try {
      const v = await actions.transport.request('thread.get', { threadId: id });
      fresh();
      setThread(v.thread);
      setMessages(v.messages);
      const going = v.runs.find((r) => r.status === 'running' || r.status === 'queued');
      if (going) setRun({ id: going.id, act: 'Working', quiet: false });
      const of = state.bots.find((b) => b.id === v.thread.botId);
      if (of) coder.pick(coderId(of));
      await readProposals(id);
    } catch (err) {
      s.say(err);
    }
  };

  /* The conversation as it goes. */
  useEffect(() => {
    if (!at) return undefined;
    const put = (m: Message): void => setMessages((was) => (was.some((x) => x.id === m.id) ? was.map((x) => (x.id === m.id ? m : x)) : [...was, m]));
    const step = ({ step: st, toolCall }: { step: Step; toolCall: ToolCall | null }): void => setRun((r) => (r && st.runId === r.id && toolCall ? { ...r, act: stepLabel(st.summary, toolCall) } : r));
    const offs = [
      actions.listen('message.created', ({ message }) => message.threadId === at && put(message)),
      actions.listen('message.updated', ({ message }) => message.threadId === at && put(message)),
      actions.listen('message.delta', (d) => {
        if (d.threadId !== at) return;
        setMessages((was) => was.map((m) => (m.id === d.messageId ? { ...m, bodyMd: m.bodyMd + d.text } : m)));
        setRun((r) => (r ? { ...r, act: 'Writing' } : r));
      }),
      actions.listen('step.created', step),
      actions.listen('step.updated', step),
      actions.listen('run.updated', ({ run: now }) => {
        if (now.threadId !== at) return;
        if (now.status === 'running' || now.status === 'queued') return setRun((r) => r ?? { id: now.id, act: 'Reading the project', quiet: false });
        setRun((r) => {
          void readProposals(at, r?.quiet).then(() => s.look());
          return null;
        });
        if (now.status === 'failed' && now.error) setProblem(now.error);
        list();
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [actions, at, s, list, readProposals]);
  /* The newest answer is always in view, unless the person has gone up to read. */
  useEffect(() => {
    const el = body.current;
    if (el && (el.scrollHeight - el.scrollTop - el.clientHeight < 160 || messages.at(-1)?.authorKind === 'human')) el.scrollTop = el.scrollHeight;
  }, [messages, busy, proposals.length, settled.length]);

  const send = async (words: string): Promise<void> => {
    if (!words || busy) return busy ? s.note('It’s still working. Stop it first, or wait') : undefined;
    if (!s.place) return s.note('Open a project first');
    if (s.dirty().length && !(await s.saveAll())) return s.note('Save your files first, so it works on what you see');
    setProblem(null);
    setListing(false);
    setRun({ id: '', act: 'Reading the project', quiet: mode !== 'Agent' });
    try {
      const mine = thread ? state.bots.find((b) => b.id === thread.botId) : undefined;
      const it = await readyCoder(actions, s, agent, mine ?? coder.bot);
      if (want) {
        await changeModels(actions, 'models.set', { botId: it.id, model: want });
        setWant(null);
      }
      let t = thread;
      if (!t) {
        const channel = dmChannelFor(actions.store.getSnapshot(), it.id);
        if (!channel) throw new Error(`${it.name} isn’t ready yet. Try again in a moment`);
        t = await actions.transport.request('thread.create', { channelId: channel.id, botId: it.id, title: words.slice(0, 80), ...startedIn(it.id) });
        setThread(t);
      }
      await s.ask('code.handOver', { threadId: t.id });
      await readProposals(t.id);
      const { message, botMessage, runId } = await actions.transport.request('message.send', { threadId: t.id, body: wordsWith(words, name, mode, open, added) });
      setMessages((was) => [...was, ...[message, botMessage].filter((m): m is Message => m !== null && !was.some((x) => x.id === m.id))]);
      setRun((r) => (r && runId ? { ...r, id: runId } : r));
      setText('');
      setAdded([]);
      list();
    } catch (err) {
      setRun(null);
      s.say(err);
    }
  };

  const seen = useRef(ask.seq);
  useEffect(() => {
    if (ask.seq === seen.current) return;
    seen.current = ask.seq;
    box.current?.focus();
    if (ask.words) void send(ask.words);
  });

  const settle = async (x: CodeProposal, yes: boolean): Promise<void> => {
    if (!at) return;
    const short = baseName(x.path);
    if (yes && s.docs.get(x.path)?.dirty) return s.note(`Save ${short} first, so nothing of yours is lost`);
    try {
      const r = await s.ask('code.settle', { threadId: at, path: x.path, id: x.id, yes });
      if (!r.ok) {
        await readProposals(at);
        return s.note(r.why === 'moved' ? `${short} changed since. Ask again so nothing of yours is lost` : `${bot?.name ?? agent.name} changed ${short} again. Look at it once more`);
      }
      setProposals((was) => was.filter((y) => y.path !== x.path));
      setSettled((was) => [...was, { proposal: x, after: messages.at(-1)?.id ?? '', yes }]);
      await s.look();
      list();
      if (yes) s.note(`Applied to ${short}. It shows in Source control`);
    } catch (err) {
      s.say(err);
    }
  };

  /* Voice: press to talk, press again when done. What it heard goes in the box, for the person to read first. */
  const [speech, setSpeech] = useState<DictationState>({ kind: 'idle' });
  const mic = useMemo(() => createDictation({ record: startRecording, toText: transcribe }, setSpeech), []);
  useEffect(() => () => mic.abandon(), [mic]);
  const talk = (): void => {
    if (speech.kind === 'listening') {
      void mic.release().then((said) => {
        if (said === null) return;
        setText((was) => withTranscript(was, said));
        box.current?.focus();
      });
    } else if (speech.kind === 'idle' || speech.kind === 'problem') void mic.press();
  };
  useEffect(() => {
    if (speech.kind === 'problem') s.note(speech.message);
  }, [speech, s]);

  const waiting = at ? state.pendingApprovals.filter((a) => a.threadId === at) : [];
  const has = thread !== null && messages.length > 0;
  const tips = open ? (isAstac(open) ? ['Explain what this agent does', 'Write a test for it'] : ['Explain this file', 'Look for mistakes in this file']) : [];
  const v = models;
  const model = v ? (want ?? (bot ? modelFor(v, bot.id) : v.default)) : null;
  /* A coding agent runs only its makers' models. Anything else on it means its own choice stands. */
  const fits = v && model ? agent.makers.includes(modelOf(v, model).maker) : false;
  const able = v ? v.models.filter((m) => agent.makers.includes(m.maker)) : [];
  const first = [...able.filter((m) => m.pays), ...able];
  const shownModel = v && !fits ? (first.find((m) => STARTS[agent.id]?.test(m.name)) ?? first[0])?.id : model;

  const last = messages.at(-1)?.id;
  const cards = (after: string): Settled[] => settled.filter((x) => x.after === after);
  return (
    <div className={p('vchat')}>
      <div className={p('vch')}>
        <b className={p('grow clip')}>{has ? theirWords(messages[0]!.bodyMd) : 'Chat'}</b>
        <Btn kind="ghost icon sm" title="New Chat" aria-label="New Chat" onClick={() => (fresh(), box.current?.focus())}>
          <G i="plus" s={15} />
        </Btn>
        <Btn kind="ghost icon sm" title="Sessions" aria-label="Sessions" aria-pressed={listing} onClick={() => (list(), setListing(!listing))}>
          <G d="M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7M3 4v4h4" s={15} />
        </Btn>
        <Btn kind="ghost icon sm" title="Close Chat" aria-label="Close Chat" onClick={onClose}>
          <G i="x" s={14} />
        </Btn>
      </div>
      <div ref={body} className={p('vcb')}>
        {has && !listing ? (
          <div
            className={p('vc-msgs')}
            role="log"
            aria-label={`Conversation with ${bot?.name ?? agent.name}`}
            onClick={(e) => {
              const link = (e.target as Element).closest('a');
              if (!link) return;
              e.preventDefault();
              if (/^https?:/i.test(link.href)) void openUrl(link.href);
            }}
          >
            {messages.map((m) => (
              <div key={m.id} style={{ display: 'contents' }}>
                <Said m={m} bot={bot} coder={coder} model={v && shownModel ? modelOf(v, shownModel).name : ''} live={busy && m.id === last ? (run?.act ?? null) : null} onStop={() => run?.id && void actions.interrupt(run.id)} />
                {cards(m.id).map((x) => (
                  <Change key={x.proposal.path + x.proposal.id} x={x.proposal} bot={bot} coder={coder} model={v && shownModel ? modelOf(v, shownModel).name : ''} said={x.yes ? 'yes' : 'no'} />
                ))}
              </div>
            ))}
            {proposals.map((x) => (
              <Change key={x.path + x.id} x={x} bot={bot} coder={coder} model={v && shownModel ? modelOf(v, shownModel).name : ''} busy={busy} onYes={() => void settle(x, true)} onNo={() => void settle(x, false)} />
            ))}
            {waiting.map((a) => (
              <div key={a.id} className={p('vc-ag')}>
                <Who bot={bot} coder={coder} note="Needs your yes" />
                <p>{a.intention}</p>
                {a.detail && a.detail !== a.intention ? (
                  <div className={p('ia-diff')}>
                    <div className={p('idiff')}>
                      {a.detail.split('\n').slice(0, 14).map((l, i) => (
                        <div key={i} className={p('dl')}>
                          <span />
                          {l || ' '}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                <div className={p('row g8')}>
                  {/* Money asks for a PIN too, which only its own card can. */}
                  <Btn kind="gold sm grow" onClick={() => void (a.kind === 'payment' ? actions.openThread(a.threadId) : actions.decide(a.id, 'approve_once'))}>
                    {a.kind === 'payment' ? 'Review' : 'Approve'}
                  </Btn>
                  <Btn kind="subtle sm grow" onClick={() => void actions.decide(a.id, 'deny')}>
                    Decline
                  </Btn>
                </div>
              </div>
            ))}
            {problem ? (
              <p className={p('errt')} role="alert">
                {problem}
              </p>
            ) : null}
          </div>
        ) : (
          <div className={p('vc-empty')}>
            {sessions.length ? (
              <div className={p('vc-sess')}>
                <div className={p('vc-sh')}>Sessions</div>
                {sessions.slice(0, listing ? 30 : 3).map((x) => {
                  const of = state.bots.find((b) => b.id === x.botId);
                  const its = of ? CODING_AGENTS.find((c) => c.id === coderId(of))! : null;
                  return (
                    <button key={x.threadId} type="button" className={p('vc-s')} onClick={() => void openSession(x.threadId)}>
                      {of && its?.id === 'lobstack' && of.name !== 'Lobstack' ? <BotSigil id={of.id} name={of.name} size={14} /> : its ? <CodingLogo agent={its} size={14} /> : null}
                      <span className={p('two grow')}>
                        <span className={p('clip')}>{theirWords(x.title) || 'Conversation'}</span>
                        <small>
                          <span className={p('vc-add')}>+{x.added}</span> <span className={p('vc-del')}>−{x.removed}</span> · {formatRelative(x.at)}
                        </small>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            <div className={p('vc-hello')}>
              <CodingLogo agent={agent} size={28} />
              <b>{name ? `${agent.name} in ${name}` : agent.name}</b>
              <small className={p('muted')}>Works in this project only. Every change waits for your yes, and every command it runs gets a receipt</small>
              {tips.length ? (
                <div className={p('ia-sugs')}>
                  {tips.map((t) => (
                    <button key={t} type="button" className={p('ia-sug')} onClick={() => void send(t)}>
                      <G d="M5 12h14M13 6l6 6-6 6" s={12} />
                      <span>{t}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
      {has && !listing && tips.length && !busy ? (
        <div className={p('vc-sugs')}>
          {tips.map((t) => (
            <button key={t} type="button" className={p('vc-sug')} onClick={() => void send(t)}>
              {t}
            </button>
          ))}
        </div>
      ) : null}
      <form
        className={p('vc-box', speech.kind === 'listening' && 'listening')}
        onSubmit={(e) => {
          e.preventDefault();
          void send(text.trim());
        }}
      >
        <div className={p('ia-ctx')}>
          {open ? (
            <span className={p('ia-chip')}>
              <FileMark path={open} />
              {file}
            </span>
          ) : null}
          {added.map((a, i) => (
            <span key={i} className={p('ia-chip')}>
              <FileMark path={a.path} />
              {baseName(a.path)}
              {a.from ? `:${a.from}-${a.to}` : ''}
              <button type="button" aria-label={`Remove ${baseName(a.path)}`} onClick={() => setAdded(added.filter((_, k) => k !== i))}>
                <G i="x" s={10} />
              </button>
            </span>
          ))}
          <button
            type="button"
            className={p('ia-add')}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              void s.allFiles().catch(() => []).then(() => setMenu(spotOf({ clientX: r.left - 4, clientY: r.top - 6 })));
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
          placeholder={speech.kind === 'listening' ? 'Listening…' : speech.kind === 'thinking' ? 'Writing down what you said…' : speech.kind === 'preparing' ? 'Getting voice ready…' : `Ask ${agent.name}${file ? ` about ${file}` : ''}`}
          aria-label={`Message ${agent.name}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(text.trim());
            }
          }}
        />
        <div className={p('vc-row')}>
          <Pick kind="vc-sel" label="Mode" value={mode} options={[['Agent', 'Agent'], ['Ask', 'Ask'], ['Plan', 'Plan']]} onPick={setMode} />
          {shownModel ? (
            <ModelButton
              value={shownModel}
              who={agent.name}
              kind="sm"
              allow={agent.makers}
              onPick={(id) => {
                if (bot) return changeModels(actions, 'models.set', { botId: bot.id, model: id });
                setWant(id);
                return undefined;
              }}
            />
          ) : null}
          <span className={p('grow')} />
          <Btn kind="ghost icon sm" title="Voice" aria-label={speech.kind === 'listening' ? 'Stop listening' : 'Voice'} aria-pressed={speech.kind === 'listening'} disabled={speech.kind === 'thinking' || speech.kind === 'preparing'} onClick={talk}>
            <G i="mic" s={14} />
          </Btn>
          <button type="submit" className={p('ia-send')} aria-label="Send" disabled={busy}>
            <G d="M12 19V5M6 11l6-6 6 6" s={14} w={2.2} />
          </button>
        </div>
      </form>
      <div className={p('vc-foot')}>
        <CodingAgentButton
          value={agent.id}
          onPick={(id) => {
            coder.pick(id);
            setWant(null);
            // Another agent starts its own conversation: this one stays with the one that has it.
            if (thread && coderId(bot ?? { runtime: null }) !== id) fresh();
          }}
        />
        <span className={p('vc-perm')}>
          <G d="M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z" s={11} />
          Asks before every change
        </span>
      </div>
      {menu ? (
        <Pop
          at={menu}
          onClose={() => setMenu(null)}
          rows={[
            ...((): Array<{ label: string; note?: string; run: () => void } | null> => {
              const a = about();
              return a?.text ? [{ label: 'The Lines You Picked', note: `${a.from}-${a.to}`, run: () => setAdded([...added, a]) }, null] : [];
            })(),
            ...contextFiles(s, open, added).map((path) => ({ label: path, run: () => setAdded([...added, { path }]) })),
            ...(contextFiles(s, open, added).length ? [] : [{ label: 'No other files here', disabled: true, run: () => undefined }]),
          ]}
        />
      ) : null}
    </div>
  );
}
/** Open files first, then the rest of the project's, ten in all. */
function contextFiles(s: CodeSession, open: string | null, added: readonly Attached[]): string[] {
  const out = new Set([...s.tabs.flatMap((t) => (t.kind === 'file' ? [t.path] : [])), ...(s.files ?? [])]);
  return [...out].filter((f) => f !== open && !added.some((a) => a.path === f)).slice(0, 10);
}

function Who({ bot, coder, note }: { bot: Bot | null; coder: Coder; note: string }): JSX.Element {
  const own = bot && coder.agent.id === 'lobstack' && bot.name !== 'Lobstack';
  return (
    <div className={p('vc-who')}>
      {own ? <BotSigil id={bot.id} name={bot.name} size={16} /> : <CodingLogo agent={coder.agent} size={16} />}
      <b>{own ? bot.name : coder.agent.name}</b>
      <small className={p('muted')}>{note}</small>
    </div>
  );
}

function Said({ m, bot, coder, model, live, onStop }: { m: Message; bot: Bot | null; coder: Coder; model: string; live: string | null; onStop: () => void }): JSX.Element | null {
  const html = useMemo(() => renderMarkdown(m.bodyMd), [m.bodyMd]);
  if (m.authorKind === 'human') return <div className={p('vc-me')}>{theirWords(m.bodyMd)}</div>;
  if (m.authorKind !== 'bot') return m.bodyMd ? <small className={p('muted')}>{m.bodyMd}</small> : null;
  return (
    <div className={p('vc-ag')}>
      <Who bot={bot} coder={coder} note={model} />
      {m.bodyMd ? <div className={p('lvt')} dangerouslySetInnerHTML={{ __html: html }} /> : null}
      {live ? (
        <div className={p('lv-act')} role="status">
          <i className={p('jb-i work')} />
          <span className={p('clip')}>{live}</span>
          <button type="button" className={p('link')} onClick={onStop}>
            Stop
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** One file it changed, and the yes it waits for. */
function Change({ x, bot, coder, model, said, busy, onYes, onNo }: { x: CodeProposal; bot: Bot | null; coder: Coder; model: string; said?: 'yes' | 'no'; busy?: boolean; onYes?: () => void; onNo?: () => void }): JSX.Element {
  const lines = useMemo(() => (x.binary ? [] : diffLines(x.before ?? '', x.after ?? '')), [x]);
  const n = places(lines);
  const short = near(lines, 1);
  return (
    <div className={p('vc-ag')}>
      <Who bot={bot} coder={coder} note={model} />
      <p>{x.before === null && !x.binary ? `New file ${x.path}` : x.after === null && !x.binary ? `Delete ${x.path}` : `Change to ${x.path}`}</p>
      <div className={p('ia-diff')}>
        <div className={p('ia-dh')}>
          <FileMark path={x.path} />
          <span className={p('grow')}>{baseName(x.path)}</span>
          <small className={p('muted')}>{x.binary ? 'Not text' : `${n} change${n === 1 ? '' : 's'}`}</small>
        </div>
        <div className={p('idiff')}>
          {short.slice(0, 400).map((l, i) =>
            l === null ? (
              <div key={i} className={p('dg')}>
                ···
              </div>
            ) : (
              <div key={i} className={p('dl', l.mark === '+' && 'da', l.mark === '-' && 'dr')}>
                <span>{l.mark === ' ' ? '' : l.mark}</span>
                {l.text || ' '}
              </div>
            ),
          )}
          {short.length > 400 ? <div className={p('dg')}>{short.length - 400} more lines</div> : null}
        </div>
      </div>
      {said ? (
        <small className={p(said === 'yes' ? 'goldt' : 'muted')}>{said === 'yes' ? `You approved · applied to ${baseName(x.path)}` : 'Declined · nothing changed'}</small>
      ) : (
        <div className={p('row g8')}>
          <Btn kind="gold sm grow" disabled={busy} onClick={onYes}>
            Approve
          </Btn>
          <Btn kind="subtle sm grow" disabled={busy} onClick={onNo}>
            Decline
          </Btn>
        </div>
      )}
    </div>
  );
}
