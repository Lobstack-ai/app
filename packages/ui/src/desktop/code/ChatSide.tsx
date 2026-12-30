import { useEarlier } from '../../lib/earlier.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseHistoryLink, type Approval, type Artifact, type AstacChecked, Bot, CodeProposal, CodeSessionRow, Message, Run, Step, Thread, ToolCall } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { dmChannelFor } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { createDictation, withTranscript, type DictationState } from '../../lib/dictation.js';
import { formatRelative } from '../../lib/format.js';
import { renderMarkdown } from '../../lib/markdown.js';
import { openUrl } from '../../lib/openUrl.js';
import { startRecording } from '../../lib/record.js';
import { transcribe } from '../../lib/transcribe.js';
import { prepareEars } from '../../lib/speech.js';
import { ApprovalCard } from '../lob/Approval.js';
import { SetupCard } from '../lob/Cards.js';
import { Made } from '../lob/FileTile.js';
import { Chip, Steps } from '../lob/Steps.js';
import { artifactTarget } from '../../components/ArtifactViewer.js';
import { setupAskOf } from '../../components/SetupCard.js';
import { openFile } from '../openFile.js';
import { CodingAgentButton, CodingLogo, CODING_AGENTS, ModelButton } from '../ModelPicker.js';
import { changeModels } from '../models.js';
import { G, p } from '../p.js';
import { heldBack } from '../pause.js';
import { startedIn } from '../spaces.js';
import { Btn, Pick, Pop } from '../parts.js';
import { coderId, readyCoder, type Coder } from './coder.js';
import { diffLines, near } from './diff.js';
import { DiffRows, FileMark, spotOf } from './parts.js';
import { baseName, isAstac, type CodeSession } from './session.js';
import { ideas, theirWords, wordsWith, type Attached, type Mode } from './words.js';

/**
 * Chat: a coding agent beside the code. It is the same conversation as in
 * Lobstack, on the same engine, with the same rules.
 *
 * It works in its own copy of the project, brought up to date each time it is
 * asked something. What it changes there shows here one file at a time, and
 * only your yes puts a file into the project.
 */
interface Settled {
  proposal: CodeProposal;
  after: string;
  yes: boolean;
}

/** Where a link in what it wrote goes: a file it made here, one in the project, or another conversation. It used to go nowhere. */
export function whereTo(href: string, made: readonly Artifact[], messages: readonly Message[], project: readonly string[]): { kind: 'made'; file: Artifact } | { kind: 'project'; path: string } | { kind: 'message'; id: string } | { kind: 'elsewhere'; threadId: string; messageId: string | null } | null {
  const past = parseHistoryLink(href);
  if (past) {
    if (!messages.some((m) => m.id === past.messageId)) return { kind: 'elsewhere', threadId: past.threadId, messageId: past.messageId };
    const its = made.find((x) => x.messageId === past.messageId);
    return its ? { kind: 'made', file: its } : { kind: 'message', id: past.messageId! };
  }
  let path = href.split(/[?#]/)[0]!;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* as it was written */
  }
  path = path.replace(/^\.?\//, '');
  if (!path) return null;
  const file = [...made].reverse().find((x) => x.name === path || x.title === path);
  if (file) return { kind: 'made', file };
  const there = project.find((x) => x === path) ?? project.filter((x) => x.endsWith(`/${path}`));
  return typeof there === 'string' ? { kind: 'project', path: there } : there.length === 1 ? { kind: 'project', path: there[0]! } : null;
}

const GOING = new Set<Run['status']>(['queued', 'running', 'awaiting_approval']);
const put = <T extends { id: string }>(list: readonly T[], x: T): T[] => (list.some((y) => y.id === x.id) ? list.map((y) => (y.id === x.id ? x : y)) : [...list, x]);

export function ChatSide({ session: s, coder, mode, setMode, about, ask, onClose }: { session: CodeSession; coder: Coder; mode: Mode; setMode: (m: Mode) => void; /** What is picked in the editor. */ about: () => Attached | null; /** Asked for from a menu: these words, or just the box. */ ask: { words?: string; seq: number }; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { agent } = coder;
  const [thread, setThread] = useState<Thread | null>(null);
  const bot = (thread ? state.bots.find((b) => b.id === thread.botId) : null) ?? coder.bot;
  const [sessions, setSessions] = useState<CodeSessionRow[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  /* What it did for each answer: the same steps, clock and receipt as in Lobstack. */
  const [runs, setRuns] = useState<Run[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [calls, setCalls] = useState<ToolCall[]>([]);
  /* Files it made in the conversation, not in the project: a document, a picture. */
  const [made, setMade] = useState<Artifact[]>([]);
  const [run, setRun] = useState<{ id: string; quiet: boolean } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  const [proposals, setProposals] = useState<CodeProposal[]>([]);
  const [settled, setSettled] = useState<Settled[]>([]);
  const [text, setText] = useState('');
  const [added, setAdded] = useState<Attached[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [earlier, setEarlier] = useState(0);
  const { want, setWant } = coder;
  const box = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const repoId = s.place?.repoId;
  const name = s.root?.name ?? '';
  const open = s.at.kind === 'file' ? s.at.path : null;
  const file = open ? baseName(open) : null;
  const allProblems = [...s.problems, ...s.far.filter((x) => !s.docs.has(x.path))].filter((x) => x.bad);
  /* The folders that have been read: enough to know an empty project, or one with Astac in it. */
  const known = [...s.folders.values()].flat().filter((e) => e.kind === 'file' && !/^(\.|readme)/i.test(e.name));
  const empty = s.folders.has('') && known.length === 0 && ![...s.folders.values()].flat().some((e) => e.kind === 'folder' && !e.name.startsWith('.'));
  const astac = (open !== null && isAstac(open)) || known.some((e) => isAstac(e.path)) || (s.files ?? []).some(isAstac);
  const busy = run !== null;

  const list = useCallback(() => {
    if (s.place) void s.ask('code.sessions', {}).then((r) => setSessions(r.sessions), () => undefined);
  }, [s]);
  const fresh = useCallback(() => {
    setThread(null);
    setMessages([]);
    setEarlier(0);
    setProposals([]);
    setSettled([]);
    setListing(false);
    setRun(null);
    setRuns([]);
    setSteps([]);
    setCalls([]);
    setMade([]);
    setProblem(null);
  }, []);
  useEffect(() => {
    fresh();
    list();
  }, [s, fresh, list]);

  const at = thread?.id;
  const here = useRef(at);
  here.current = at;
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
      setEarlier(v.earlier ?? 0);
      setRuns(v.runs);
      setSteps(v.steps);
      setCalls(v.toolCalls);
      setMade(v.artifacts);
      const going = v.runs.find((r) => GOING.has(r.status));
      if (going) setRun({ id: going.id, quiet: false });
      const of = state.bots.find((b) => b.id === v.thread.botId);
      if (of) coder.pick(coderId(of));
      await readProposals(id);
    } catch (err) {
      s.say(err);
    }
  };

  const older = useEarlier(body, messages[0]?.id, async () => {
    const before = messages[0]?.id;
    if (!at || !before) return;
    try {
      const v = await actions.transport.request('thread.earlier', { threadId: at, before });
      /* Another session was opened while this was read. */
      if (here.current !== at) return;
      setMessages((was) => [...v.messages.filter((m) => !was.some((x) => x.id === m.id)), ...was]);
      setRuns((was) => [...v.runs.filter((r) => !was.some((x) => x.id === r.id)), ...was]);
      setSteps((was) => [...v.steps.filter((r) => !was.some((x) => x.id === r.id)), ...was]);
      setCalls((was) => [...v.toolCalls.filter((r) => !was.some((x) => x.id === r.id)), ...was]);
      setMade((was) => [...v.artifacts.filter((r) => !was.some((x) => x.id === r.id)), ...was]);
      setEarlier(v.earlier ?? 0);
    } catch (err) {
      s.say(err);
    }
  });

  const messagesNow = useRef(messages);
  messagesNow.current = messages;
  /* The conversation as it goes. */
  useEffect(() => {
    if (!at) return undefined;
    const step = ({ step: st, toolCall }: { step: Step; toolCall: ToolCall | null }): void => {
      setSteps((was) => put(was, st));
      if (toolCall) setCalls((was) => put(was, toolCall));
    };
    const offs = [
      actions.listen('message.created', ({ message }) => message.threadId === at && setMessages((was) => put(was, message))),
      actions.listen('message.updated', ({ message }) => message.threadId === at && setMessages((was) => put(was, message))),
      actions.listen('message.delta', (d) => {
        if (d.threadId === at) setMessages((was) => was.map((m) => (m.id === d.messageId ? { ...m, bodyMd: m.bodyMd + d.text } : m)));
      }),
      actions.listen('artifact.created', ({ artifact }) => setMade((was) => (messagesNow.current.some((m) => m.id === artifact.messageId) ? put(was, artifact) : was))),
      actions.listen('step.created', step),
      actions.listen('step.updated', step),
      actions.listen('run.updated', ({ run: now }) => {
        if (now.threadId !== at) return;
        setRuns((was) => put(was, now));
        /* Waiting for a yes is still going: what it has changed so far isn't finished, and mustn't be shown as if it were. */
        if (GOING.has(now.status)) return setRun((r) => r ?? { id: now.id, quiet: false });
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
  const waiting = at ? state.pendingApprovals.filter((a) => a.threadId === at) : [];
  const waitingN = waiting.length;
  const lastSeen = useRef<string | undefined>(undefined);
  /* The newest answer is always in view, unless the person has gone up to read. */
  useEffect(() => {
    const el = body.current;
    const last = messages.at(-1);
    const mine = last?.authorKind === 'human' && last.id !== lastSeen.current;
    lastSeen.current = last?.id;
    if (el && (mine || el.scrollHeight - el.scrollTop - el.clientHeight < 160)) el.scrollTop = el.scrollHeight;
  }, [messages, busy, steps.length, waitingN, proposals.length, settled.length]);

  const send = async (words: string): Promise<void> => {
    if (!words || busy) return busy ? s.note('It’s still working. Stop it first, or wait') : undefined;
    if (!s.place) return s.note('Open a project first');
    if (heldBack(actions)) return undefined;
    if (s.dirty().length && !(await s.saveAll())) return s.note('Save your files first, so it works on what you see');
    setProblem(null);
    setListing(false);
    setRun({ id: '', quiet: mode !== 'Agent' });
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
      /* What it changes in its copy waits here for a yes, so it isn't stopped for one at every line on the way. */
      await s.ask('code.handOver', { threadId: t.id, edits: mode === 'Agent' });
      await readProposals(t.id);
      const { message, botMessage, runId } = await actions.transport.request('message.send', { threadId: t.id, body: wordsWith(words, name, mode, {
        open: open ? { path: open, text: s.docs.get(open)?.model?.getValue() ?? null } : null,
        about: added,
        problems: allProblems,
        astac: astac || /\bastac\b/i.test(words),
        empty,
      }) });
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

  const settle = async (x: CodeProposal, yes: boolean, quiet = false): Promise<void> => {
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
      if (yes && !quiet) s.note(`Applied to ${short}. It shows in Source control`);
    } catch (err) {
      s.say(err);
    }
  };

  /** Every one is on the screen above it. Each still goes in on its own, so one that has changed since stays behind. */
  const settleAll = async (): Promise<void> => {
    for (const x of proposals) await settle(x, true, true);
    s.note('Applied. They show in Source control');
  };

  /* Voice: press to talk, press again when done. What it heard goes in the box, for the person to read first. */
  const [speech, setSpeech] = useState<DictationState>({ kind: 'idle' });
  const mic = useMemo(() => createDictation({ record: startRecording, toText: transcribe, prepare: prepareEars }, setSpeech), []);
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

  const has = thread !== null && messages.length > 0;
  const now = run ? runs.find((r) => r.id === run.id) : undefined;
  const tips = s.place ? ideas({ open, astac: open ? isAstac(open) : astac, empty, problems: open ? allProblems.filter((x) => x.path === open).length : 0, begun: has }) : [];
  const lastAsked = messages.filter((m) => m.authorKind === 'human').map((m) => theirWords(m.bodyMd)).at(-1);
  return (
    <div className={p('vchat')}>
      <div className={p('vch')}>
        <b className={p('grow clip')}>{has ? (earlier > 0 && thread?.title.trim()) || theirWords(messages[0]!.bodyMd) : 'Chat'}</b>
        <Btn kind="ghost icon" title="New Chat" aria-label="New Chat" onClick={() => (fresh(), box.current?.focus())}>
          <G i="plus" s={18} />
        </Btn>
        <Btn kind="ghost icon" title="Sessions" aria-label="Sessions" aria-pressed={listing} onClick={() => (list(), setListing(!listing))}>
          <G d="M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7M3 4v4h4" s={18} />
        </Btn>
        <Btn kind="ghost icon" title="Close Chat" aria-label="Close Chat" onClick={onClose}>
          <G i="x" s={17} />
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
              const href = link.getAttribute('href') ?? '';
              if (/^https?:/i.test(href)) return void openUrl(href);
              const goes = whereTo(href, made, messages, s.files ?? []);
              if (goes?.kind === 'made') openFile(artifactTarget(goes.file));
              else if (goes?.kind === 'project') void s.openFile(goes.path);
              else if (goes?.kind === 'message') body.current?.querySelector(`[data-m="${goes.id}"]`)?.scrollIntoView({ block: 'start' });
              else if (goes?.kind === 'elsewhere') void actions.openThreadAt(goes.threadId, goes.messageId);
              else s.note('That isn’t a file here. Ask it to put the words in its answer');
            }}
          >
            {earlier > 0 ? (
              <Btn kind="ghost" className="code-older" aria-busy={older.busy} disabled={older.busy} onClick={older.show}>
                {older.busy ? 'Reading…' : 'Show Earlier Messages'}
              </Btn>
            ) : null}
            {messages.map((m, i) => {
              if (m.authorKind === 'human') return <div key={m.id} className={p('vc-me')}>{theirWords(m.bodyMd)}</div>;
              if (m.authorKind !== 'bot') return m.bodyMd ? <small key={m.id} className={p('muted')}>{m.bodyMd}</small> : null;
              const its = runs.find((r) => r.messageId === m.id);
              const end = i === messages.length - 1;
              return (
                <div key={m.id} data-m={m.id} className={p('vc-ag')}>
                  {messages[i - 1]?.authorKind === 'bot' ? null : <Who bot={bot} coder={coder} note={coder.modelName} />}
                  <Did m={m} run={its} steps={steps} calls={calls} onReceipt={() => its && actions.setView({ kind: 'run', runId: its.id })} />
                  <Made files={made.filter((x) => x.messageId === m.id)} />
                  {settled.filter((x) => x.after === m.id).map((x) => (
                    <Change key={x.proposal.path + x.proposal.id} session={s} x={x.proposal} said={x.yes ? 'yes' : 'no'} />
                  ))}
                  {end ? <Asked list={waiting} /> : null}
                  {end && !busy && proposals.length ? (
                    <>
                      {proposals.length > 1 ? (
                        <div className="code-many">
                          <span>{proposals.length} files to look at</span>
                          <button type="button" className={p('link')} onClick={() => void settleAll()}>
                            Approve All {proposals.length}
                          </button>
                        </div>
                      ) : null}
                      {proposals.map((x) => (
                        <Change key={x.path + x.id} session={s} x={x} onYes={() => void settle(x, true)} onNo={() => void settle(x, false)} onFix={(words) => void send(words)} />
                      ))}
                    </>
                  ) : null}
                </div>
              );
            })}
            {busy && messages.at(-1)?.authorKind !== 'bot' ? <div className={p('vc-ag')}><Who bot={bot} coder={coder} note="Getting your project ready" /></div> : null}
            {problem ? (
              <div className="code-bad" role="alert">
                <p className={p('errt')}>{problem}</p>
                {lastAsked ? (
                  <button type="button" className={p('link')} onClick={() => void send(lastAsked)}>
                    Try Again
                  </button>
                ) : null}
              </div>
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
            <G i="plus" s={13} />
            Add Context
          </button>
        </div>
        <textarea
          ref={box}
          rows={2}
          value={text}
          placeholder={speech.kind === 'listening' ? 'Listening…' : speech.kind === 'thinking' ? 'Writing down what you said…' : speech.kind === 'preparing' ? 'Getting voice ready…' : mode === 'Agent' ? `Tell ${agent.name} what to build or change` : `Ask ${agent.name}${file ? ` about ${file}` : ''}`}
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
          {coder.model ? (
            <ModelButton
              value={coder.model}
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
          <Btn kind="ghost icon" title="Voice" aria-label={speech.kind === 'listening' ? 'Stop listening' : 'Voice'} aria-pressed={speech.kind === 'listening'} disabled={speech.kind === 'thinking' || speech.kind === 'preparing'} onClick={talk}>
            <G i="mic" s={18} />
          </Btn>
          {busy ? (
            <button type="button" className={p('ia-send')} aria-label="Stop" title="Stop" disabled={!run?.id} onClick={() => run?.id && void actions.interrupt(run.id)}>
              <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true">
                <rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" />
              </svg>
            </button>
          ) : (
            <button type="submit" className={p('ia-send')} aria-label="Send" disabled={!text.trim()}>
              <G d="M12 19V5M6 11l6-6 6 6" s={16} w={2.2} />
            </button>
          )}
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
          {mode === 'Agent' ? 'Asks before every change' : 'Changes nothing'}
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

/** One answer: what it did on the way there, then its words. */
function Did({ m, run, steps, calls, onReceipt }: { m: Message; run: Run | undefined; steps: readonly Step[]; calls: readonly ToolCall[]; onReceipt: () => void }): JSX.Element {
  const html = useMemo(() => renderMarkdown(m.bodyMd), [m.bodyMd]);
  const mine = useMemo(() => steps.filter((x) => x.runId === run?.id), [steps, run?.id]);
  const its = useMemo(() => calls.filter((x) => x.runId === run?.id), [calls, run?.id]);
  const going = run !== undefined && GOING.has(run.status);
  return (
    <>
      {run ? <Steps run={run} steps={mine} calls={its} end={going ? undefined : <Chip kind="receipt" text="Receipt" tip="Who said yes, what it ran on and what it cost" onClick={onReceipt} />} /> : null}
      {m.bodyMd ? <div className={p('lvt')} dangerouslySetInnerHTML={{ __html: html }} /> : null}
    </>
  );
}

/** What it needs a yes for: the same card as everywhere, with the money, PIN and "from now on" that some of them have. */
const Asked = ({ list }: { list: readonly Approval[] }): JSX.Element => (
  <>
    {list.map((a) => (setupAskOf(a) ? <SetupCard key={a.id} approval={a} /> : <ApprovalCard key={a.id} approval={a} />))}
  </>
);

/** What the language says about a program it wrote, before a yes to it. */
function useChecked(s: CodeSession, x: CodeProposal, on: boolean): AstacChecked | null {
  const [it, setIt] = useState<AstacChecked | null>(null);
  const text = on && isAstac(x.path) ? x.after : null;
  useEffect(() => {
    if (!text) return undefined;
    let here = true;
    void s.ask('code.astacCheck', { text }).then((c) => here && setIt(c), () => undefined);
    return () => void (here = false);
  }, [s, text]);
  return it;
}

/** One file it changed, and the yes it waits for. */
function Change({ session: s, x, said, onYes, onNo, onFix }: { session: CodeSession; x: CodeProposal; said?: 'yes' | 'no'; onYes?: () => void; onNo?: () => void; onFix?: (words: string) => void }): JSX.Element {
  const lines = useMemo(() => (x.binary ? [] : diffLines(x.before ?? '', x.after ?? '')), [x]);
  const checked = useChecked(s, x, !said);
  const wrong = checked?.problems ?? [];
  const [add, cut] = [lines.filter((l) => l.mark === '+').length, lines.filter((l) => l.mark === '-').length];
  return (
    <div className="code-change">
      <div className={p('ia-diff')}>
        <div className={p('ia-dh')} title={x.path}>
          <FileMark path={x.path} />
          <span className={p('grow clip')}>{x.path}</span>
          <small className={p('muted')}>
            {x.binary ? 'Not text' : x.after === null ? 'Deletes this file' : x.before === null ? 'New file' : null}
            {x.binary ? null : (
              <>
                {' '}
                <span className={p('vc-add')}>+{add}</span> <span className={p('vc-del')}>−{cut}</span>
              </>
            )}
          </small>
        </div>
        {said ? null : <DiffRows rows={near(lines, 2)} />}
      </div>
      {checked ? (
        wrong.length ? (
          <div className="code-check" role="status">
            <span className={p('errt')}>
              {wrong.length === 1 ? '1 problem' : `${wrong.length} problems`}. Line {wrong[0]!.line}: {wrong[0]!.msg}
            </span>
            <button type="button" className={p('link')} onClick={() => onFix?.(`Fix ${wrong.length === 1 ? 'this problem' : 'these problems'} in ${x.path}:\n${wrong.slice(0, 8).map((w) => `Line ${w.line}: ${w.msg}`).join('\n')}`)}>
              Ask It to Fix {wrong.length === 1 ? 'This' : 'These'}
            </button>
          </div>
        ) : (
          <div className="code-check" role="status">
            <G i="check" s={12} />
            <span>No problems found by the checker</span>
          </div>
        )
      ) : null}
      {said ? (
        <small className={said === 'yes' ? p('goldt') : p('muted')}>{said === 'yes' ? `You approved · applied to ${baseName(x.path)}` : 'Declined · nothing changed'}</small>
      ) : (
        <div className={p('row g8')}>
          <Btn kind="gold sm grow" onClick={onYes}>
            Approve
          </Btn>
          <Btn kind="subtle sm grow" onClick={onNo}>
            Decline
          </Btn>
        </div>
      )}
    </div>
  );
}
