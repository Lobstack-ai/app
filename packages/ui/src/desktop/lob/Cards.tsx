import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { jobProgress, joinNames, type Approval, type Bot, type Id, type JobPlan, type Message, type Run } from '@harness/core';
import { useActions, useAppState, useMessage } from '../../state/app.js';
import { botById, channelById } from '../../state/store.js';
import { askOutcome } from '../../components/AskCard.js';
import { canSaveAsWorkflow, useJob } from '../../components/JobCard.js';
import { reasonOf, setupAskOf, skillOf } from '../../components/SetupCard.js';
import { BotSigil } from '../../components/Sigil.js';
import { partStatus } from '../../components/TeamParts.js';
import { ASK_LETTERS, useAskKeys, useLettersWork, useSingleFlight } from '../../lib/askKeys.js';
import { scrollMotion } from '../../lib/presence.js';
import { stepLabel } from '../../lib/toolNames.js';
import { G, p } from '../p.js';
import { Btn, Link, Pop } from '../parts.js';
import { answer } from './Approval.js';
import { AppTile, ConnectApp } from './ConnectApp.js';
import { ReadingHere } from './ReadingHere.js';
import { Words } from './Words.js';

/** What sits between messages: a question, an app to connect, work handed over, several agents taking turns. */

/* ── A question with answers to press ── */

export function Choices({ question, choices, open, picked = null, busy = false, offer = false, icons, onPick }: { question?: string | null; choices: readonly string[]; open: boolean; picked?: number | null; busy?: boolean; offer?: boolean; icons?: ReadonlyArray<ReactNode | null>; onPick: (i: number) => void }): JSX.Element {
  const keyed = open && !offer && !busy;
  useAskKeys(keyed, Math.min(choices.length, ASK_LETTERS.length), onPick);
  const letters = useLettersWork(keyed);
  return (
    <div className="lob-ask" role="group" aria-label={question ?? 'Your answer'}>
      {question ? <b>{question}</b> : null}
      <div className={p('gl')}>
        {choices.map((c, i) => (
          <button key={c} type="button" className={p('gl-r')} disabled={!open || busy} data-picked={picked === i || undefined} aria-pressed={picked === i} aria-keyshortcuts={keyed ? ASK_LETTERS[i] : undefined} onClick={() => onPick(i)}>
            {icons?.[i] ?? null}
            <span className={p('grow')}>{c}</span>
            {picked === i ? <G i="check" s={14} /> : keyed && letters && ASK_LETTERS[i] ? <kbd className={p('key')}>{ASK_LETTERS[i]}</kbd> : open ? <G i="chev_r" s={14} /> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Question({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const at = state.messageIds.indexOf(message.id);
  const next = useMessage(at >= 0 ? (state.messageIds[at + 1] ?? '') : '');
  const [sending, send] = useSingleFlight();
  const ask = message.ask;
  if (!ask || ask.choices.length < 2) return null;
  let open = at >= 0 && !next;
  let reply = next?.authorKind === 'human' ? next.bodyMd : null;
  /* A teammate's question sits under the lead's answer: the person's next words are the answer to it. */
  if (message.partOf && at >= 0) {
    const r = state.messageIds
      .slice(at + 1)
      .map((id) => actions.store.getMessage(id))
      .find((m) => m?.authorKind === 'human');
    open = !r;
    reply = r ? r.bodyMd : null;
  }
  const { picked } = askOutcome(ask.choices, reply);
  return <Choices question={ask.question} choices={ask.choices} open={open} picked={picked} offer={ask.offer === true} busy={sending} onPick={(i) => void send(() => actions.send(ask.choices[i]!, message.authorKind === 'bot' ? message.authorId : undefined))} />;
}

/* ── An app or a skill an agent needs ── */

export function SetupCard({ approval: a }: { approval: Approval }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const ask = setupAskOf(a);
  const agent = botById(state, a.botId)?.name ?? 'Your agent';
  const kind = ask && ask.type !== 'skill' ? ask.kind : null;
  const entry = kind ? state.catalog.find((e) => e.kind === kind) : undefined;
  const name = entry?.label ?? kind ?? '';
  const [had] = useState(() => (kind ? state.connectors.some((c) => c.kind === kind || (entry && c.label === entry.label)) : false));
  const waiting = a.state === 'pending';
  useEffect(() => {
    if (kind && waiting && state.catalog.length === 0) void actions.refreshCatalog();
  }, [kind, waiting, state.catalog.length, actions]);
  if (!ask) return null;
  const skill = ask.type === 'skill' ? skillOf(a.detail, ask.slug) : null;
  const giving = skill !== null || had || ask.type === 'grant';
  const title = skill ? `Add the skill ${skill.title}` : giving ? `Let ${agent} use ${name}` : `Connect ${name}`;
  const go = async (yes: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const wrong = await answer(actions, { approvalId: a.id, decision: yes ? 'approve_once' : 'deny', ...(yes ? {} : { feedback: 'Not now.' }) });
    setBusy(false);
    if (wrong) actions.store.toast('error', wrong);
  };
  if (!waiting) {
    const yes = a.state === 'granted';
    return (
      <div className={p('card done')} role="status">
        {kind ? <AppTile kind={kind} size={20} /> : <G i="book" s={14} />}
        <span>{yes ? (skill ? `Added ${skill.title}` : `${agent} can use ${name}`) : title}</span>
        <span className={p('muted')} style={{ marginLeft: 'auto' }}>
          {yes ? (skill || giving ? 'You approved' : 'Connected') : a.state === 'denied' ? 'Not now' : 'Not answered'}
        </span>
      </div>
    );
  }
  const reason = skill ? skill.description : reasonOf(a.detail);
  return (
    <div className={p('card apr')} role="group" aria-label={title} data-approval-id={a.id} id={`approval-${a.id}`} tabIndex={-1}>
      <div className={p('row g12')} style={{ marginBottom: 14 }}>
        {kind ? <AppTile kind={kind} size={36} /> : <span className={p('wl-ic')}>{<G i="book" s={16} />}</span>}
        <span className={p('two grow')}>
          <b>{title}</b>
          <small className={p('muted')}>{skill ? (skill.fromLibrary ? 'From the Store' : 'Written steps it follows') : giving ? `${name} is already connected. ${agent} carries on once you say yes` : (entry?.blurb ?? '').replace(/\bsign(s|ed|ing)? in\b/gi, (w) => w.replace(/sign/i, (x) => (x[0] === 'S' ? 'Log' : 'log')).replace(/logs? in/i, (x) => x)).replace(/\.$/, '')}</small>
        </span>
      </div>
      {reason ? <div className={p('apr-x')}>{reason}</div> : null}
      {giving ? (
        <div className={p('row g8 apr-f')} style={{ marginTop: 14 }}>
          <button type="button" className={p('btn gold')} disabled={busy} onClick={() => void go(true)}>
            Approve
          </button>
          <Btn kind="ghost" disabled={busy} onClick={() => void go(false)}>
            Not Now
          </Btn>
        </div>
      ) : entry ? (
        <ConnectApp entry={entry} who={agent} skipping={busy} onSkip={() => void go(false)} onConnected={() => void go(true)} />
      ) : (
        <p className={p('muted')}>Looking it up…</p>
      )}
    </div>
  );
}

/* ── Steps with who has each: work handed over, and agents taking turns ── */

export type StepState = 'done' | 'work' | 'wait' | 'held' | 'skip' | 'next';
export function StepMark({ s }: { s: StepState }): JSX.Element {
  return <i className={p('jb-i', s === 'next' ? '' : s)}>{s === 'done' ? <G i="check" s={12} w={2.6} /> : s === 'skip' ? <G d="M7 12h10" s={12} w={2.4} /> : null}</i>;
}
export function StepRow({ s, text, bot, after, onBot }: { s: StepState; text: ReactNode; bot?: Bot | undefined; after?: ReactNode; onBot?: () => void }): JSX.Element {
  return (
    <div className={p('jb-r')}>
      <StepMark s={s} />
      <span className={p('grow')}>{text}</span>
      {after}
      {bot ? (
        <button type="button" className={p('jb-a')} onClick={onBot}>
          <BotSigil id={bot.id} name={bot.name} size={20} />
          <span>{bot.name}</span>
        </button>
      ) : null}
    </div>
  );
}
export const Bar = ({ done, of }: { done: number; of: number }): JSX.Element => (
  <div className={p('jb-p')} role="progressbar" aria-valuenow={done} aria-valuemin={0} aria-valuemax={of}>
    <i style={{ width: `${Math.round((done / Math.max(1, of)) * 100)}%` }} />
  </div>
);

/** A job running in the background: its plan to approve, its steps, its result to look over. */
export function JobCard({ jobId, alone = false }: { jobId: Id; /** On Home, where it also says whose it is. */ alone?: boolean }): JSX.Element | null {
  const job = useJob(jobId);
  const state = useAppState();
  const actions = useActions();
  const [edit, setEdit] = useState<JobPlan | null>(null);
  const [change, setChange] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  if (!job) return null;
  const bot = botById(state, job.ownerBotId);
  const name = bot?.name ?? 'An agent';
  const progress = jobProgress(job);
  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const open = (): void => void actions.openThread(job.threadId);
  const away = state.thread?.id !== job.threadId || alone;
  const over = ['done', 'discarded', 'cancelled', 'failed'].includes(job.status);
  const steps = job.plan?.steps ?? [];
  const asking = job.status === 'awaiting_plan';
  const review = job.status === 'in_review';
  const say: Record<string, string> = {
    planning: `${name} is working out the steps`,
    awaiting_plan: 'Waiting for your yes',
    running: progress ? `Step ${Math.min(progress.done + 1, progress.total)} of ${progress.total}` : `${name} is on it`,
    in_review: 'Done. Have a look',
    changes_requested: 'Changing what you asked for',
    done: 'Finished',
    discarded: 'Not kept',
    cancelled: 'Stopped',
    failed: 'It ran into a problem',
  };
  const decide = (action: 'approve' | 'cancel', plan?: JobPlan): void => void act(() => actions.ask('job.decidePlan', { jobId: job.id, action, ...(plan ? { plan: { ...plan, steps: plan.steps.filter((s) => s.text.trim()) } } : {}) })).then(() => setEdit(null));

  if (over)
    return (
      <div className={p('jb over')}>
        <div className={p('jb-h')}>
          <StepMark s={job.status === 'done' ? 'done' : 'skip'} />
          <button type="button" className={p('two grow jb-t')} onClick={open}>
            <b>{job.title}</b>
            <small className={p('muted')}>{say[job.status]}</small>
          </button>
          {canSaveAsWorkflow(job) && saving === null ? (
            <Btn kind="ghost" onClick={() => setSaving(job.title)}>
              Do This Again…
            </Btn>
          ) : null}
        </div>
        {job.status === 'failed' && job.resultSummary ? <p className={p('jb-g')}>{job.resultSummary}</p> : null}
        {saving !== null ? <SaveAs jobId={job.id} name={saving} onDone={() => setSaving(null)} /> : null}
      </div>
    );

  return (
    <div className={p('jb')} role="group" aria-label={job.title} data-job={job.id}>
      <div className={p('jb-h')}>
        <span className={p('two grow')}>
          <b>{job.title}</b>
          <small className={p(asking || review ? 'amb' : 'muted')}>{say[job.status]}</small>
          {job.status === 'planning' ? <ReadingHere botId={job.ownerBotId} since={job.createdAt} /> : null}
        </span>
        {away ? (
          <Btn kind="ghost" onClick={open}>
            Watch
          </Btn>
        ) : null}
        {job.status === 'planning' || job.status === 'running' ? (
          <Btn kind="ghost" disabled={busy} onClick={() => void act(() => actions.ask('job.cancel', { jobId: job.id }))}>
            Stop
          </Btn>
        ) : null}
      </div>
      {progress && !asking ? <Bar done={progress.done} of={progress.total} /> : null}
      <div className={p('jb-l')}>
        {job.plan?.summary && asking && !edit ? <p className={p('muted')} style={{ margin: '0 0 6px', lineHeight: '20px' }}>{job.plan.summary}</p> : null}
        {edit
          ? edit.steps.map((s, i) => (
              <div key={i} className={p('jb-s next')}>
                <div className={p('jb-r')}>
                  <span className={p('pn')}>{i + 1}</span>
                  <input className={p('pedit grow')} value={s.text} autoFocus={s.text === ''} aria-label={`Step ${i + 1}`} placeholder="What should happen" onChange={(e) => setEdit({ ...edit, steps: edit.steps.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)) })} />
                  <Btn kind="ghost icon" aria-label={`Remove step ${i + 1}`} disabled={edit.steps.length < 2} onClick={() => setEdit({ ...edit, steps: edit.steps.filter((_, k) => k !== i) })}>
                    <G i="x" s={14} />
                  </Btn>
                </div>
              </div>
            ))
          : steps.map((s, i) => {
              const st: StepState = s.done ? 'done' : !asking && job.status === 'running' && i === steps.findIndex((x) => !x.done) ? 'work' : 'next';
              return (
                <div key={i} className={p('jb-s', st)}>
                  <StepRow s={st} text={s.text} {...(alone && i === 0 ? { bot, onBot: () => void actions.openBot(job.ownerBotId) } : {})} />
                </div>
              );
            })}
        {edit ? (
          <button type="button" className={p('pb-add')} onClick={() => setEdit({ ...edit, steps: [...edit.steps, { text: '' }] })}>
            <G i="plus" s={14} />
            Add a Step
          </button>
        ) : null}
        {job.reviewNote && !over ? <p className={p('muted')} style={{ margin: '6px 0' }}>You asked: {job.reviewNote}</p> : null}
        {review && job.resultSummary ? <Words text={job.resultSummary} /> : null}
        {change !== null ? (
          <form
            className={p('pbk-tell')}
            style={{ padding: '4px 0 12px' }}
            onSubmit={(e) => {
              e.preventDefault();
              if (change.trim()) void act(() => actions.ask('job.review', { jobId: job.id, action: 'changes', note: change })).then(() => setChange(null));
            }}
          >
            <textarea rows={2} autoFocus aria-label="What should change" placeholder="What should change?" value={change} onChange={(e) => setChange(e.target.value)} />
          </form>
        ) : null}
        {asking || review ? (
          <div className={p('row g8')} style={{ padding: '8px 0 10px' }}>
            {asking ? (
              <>
                <button type="button" className={p('btn gold')} disabled={busy} onClick={() => decide('approve', edit ?? undefined)}>
                  Approve
                </button>
                <Btn onClick={() => setEdit(edit ? null : job.plan)}>{edit ? 'Undo Changes' : 'Edit Steps'}</Btn>
                <Btn kind="ghost" disabled={busy} onClick={() => decide('cancel')}>
                  Not Now
                </Btn>
                {job.plan?.estimate ? (
                  <small className={p('muted')} style={{ marginLeft: 'auto' }}>
                    {job.plan.estimate}
                  </small>
                ) : null}
              </>
            ) : change !== null ? (
              <>
                <Btn kind="white" disabled={busy || !change.trim()} onClick={() => void act(() => actions.ask('job.review', { jobId: job.id, action: 'changes', note: change })).then(() => setChange(null))}>
                  Send It Back
                </Btn>
                <Btn kind="ghost" onClick={() => setChange(null)}>
                  Cancel
                </Btn>
              </>
            ) : (
              <>
                <Btn kind="white" disabled={busy} onClick={() => void act(() => actions.ask('job.review', { jobId: job.id, action: 'accept' }))}>
                  Keep It
                </Btn>
                <Btn onClick={() => setChange('')}>Ask for Changes</Btn>
                <Btn kind="ghost" disabled={busy} onClick={() => void act(() => actions.ask('job.review', { jobId: job.id, action: 'discard' }))}>
                  Don’t Keep It
                </Btn>
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SaveAs({ jobId, name, onDone }: { jobId: Id; name: string; onDone: () => void }): JSX.Element {
  const actions = useActions();
  const [text, setText] = useState(name);
  return (
    <form
      className={p('jb-q')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        void actions.ask('workflow.fromJob', { jobId, name: text.trim() }).then((r) => {
          if (!r) return;
          onDone();
          actions.store.toast('info', `Saved “${r.name}” as an automation. It’s off until you turn it on`, { label: 'Open', run: () => actions.setView({ kind: 'routines' }) });
        });
      }}
    >
      <input className={p('pedit grow')} autoFocus aria-label="Name for the automation" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onDone())} />
      <button type="submit" className={p('btn white')} disabled={!text.trim()}>
        Save
      </button>
      <Btn kind="ghost" onClick={onDone}>
        Cancel
      </Btn>
    </form>
  );
}

const go = (id: Id | null): void => {
  if (id) document.querySelector(`[data-message-id="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: scrollMotion(), block: 'start' });
};

/** Several agents named in one message: they take turns, each building on the last. */
export function Turns({ message }: { message: Message }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const relay = message.relay;
  if (!relay || relay.steps.length < 2) return null;
  const name = (id: Id): string => botById(state, id)?.name ?? 'An agent';
  const failed = relay.steps.find((s) => s.status === 'failed');
  const asked = relay.steps.find((s) => s.status === 'asked');
  const next = relay.steps.find((s) => s.status === 'waiting');
  const done = relay.steps.filter((s) => s.status === 'done').length;
  const live = relay.state === 'running' || relay.state === 'held';
  const act = (how: 'next' | 'retry' | 'stop'): void => {
    setBusy(true);
    void (how === 'stop' ? actions.ask('relay.stop', { messageId: message.id }) : actions.ask('relay.continue', { messageId: message.id, ...(how === 'retry' ? { retry: true } : {}) }))
      .then((out) => out && actions.store.handle('message.updated', { message: out }))
      .finally(() => setBusy(false));
  };
  const say = relay.state === 'running' ? 'Taking turns' : relay.state === 'held' ? (failed ? `${name(failed.botId)} didn’t finish` : asked ? `${name(asked.botId)} asked you something. Answer it, then carry on` : 'Waiting for you') : relay.state === 'done' ? 'Finished' : 'Stopped';
  const STATE: Record<string, StepState> = { working: 'work', done: 'done', failed: 'held', asked: 'wait', skipped: 'skip', waiting: 'next' };
  return (
    <div className={p('jb')} role="group" aria-label="Agents taking turns">
      <div className={p('jb-h')}>
        <span className={p('two grow')}>
          <b>{relay.plannedBy === 'model' && relay.why ? relay.why.replace(/\.$/, '') : `${relay.steps.length} agents, one after another`}</b>
          <small className={p(relay.state === 'held' ? 'amb' : 'muted')}>{say}</small>
        </span>
        {live ? (
          <Btn kind="ghost" disabled={busy} onClick={() => act('stop')}>
            Stop
          </Btn>
        ) : null}
      </div>
      <Bar done={done} of={relay.steps.length} />
      <div className={p('jb-l')}>
        {relay.steps.map((s, i) => (
          <div key={`${s.botId}-${i}`} className={p('jb-s', STATE[s.status] ?? 'next')}>
            <StepRow s={STATE[s.status] ?? 'next'} text={s.part} bot={botById(state, s.botId)} onBot={() => (s.messageId ? go(s.messageId) : void actions.openBot(s.botId))} />
            {s.status === 'failed' && s.error ? <div className={p('jb-say')}>{s.error}</div> : null}
          </div>
        ))}
        {relay.state === 'held' && (failed || next) ? (
          <div className={p('row g8')} style={{ padding: '8px 0 10px' }}>
            {failed ? (
              <Btn disabled={busy} onClick={() => act('retry')}>
                Try Again
              </Btn>
            ) : null}
            {next ? (
              <Btn kind={failed ? 'ghost' : 'white'} disabled={busy} onClick={() => act('next')}>
                {failed ? 'Skip This Step' : `Start ${name(next.botId)}`}
              </Btn>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Teammates' parts of one answer, folded under it. */
export function Parts({ messageId }: { messageId: Id }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const parts = useMemo(() => state.messageIds.map((id) => actions.store.getMessage(id)).filter((m): m is Message => m?.partOf === messageId), [state.messageIds, messageId, actions]);
  if (parts.length === 0) return null;
  const names = [...new Set(parts.map((x) => botById(state, x.authorId)?.name ?? 'A teammate'))];
  return (
    <div className={p('jb')} role="group" aria-label={`Worked on by ${joinNames(names)}`}>
      <div className={p('jb-h')}>
        <span className={p('two grow')}>
          <b>{joinNames(names)} worked on this</b>
        </span>
      </div>
      <div className={p('jb-l')}>
        {parts.map((x) => (
          <Part key={x.id} id={x.id} />
        ))}
      </div>
    </div>
  );
}
const TONE: Record<string, StepState> = { working: 'work', done: 'done', wait: 'wait', bad: 'held' };
function Part({ id }: { id: Id }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const m = useMessage(id);
  const [open, setOpen] = useState(false);
  if (!m) return null;
  const run: Run | undefined = state.runs.find((r) => r.messageId === m.id);
  const detail = run ? state.runDetails[run.id] : undefined;
  const latest = detail ? [...detail.steps].reverse().find((s) => s.kind === 'tool') : undefined;
  const doing = latest ? stepLabel(latest.summary, detail?.toolCalls.find((t) => t.stepId === latest.id)) : null;
  const status = partStatus(m, run, doing);
  const bot = botById(state, m.authorId);
  const body = m.bodyMd.trim();
  return (
    <div className={p('jb-s', TONE[status.tone] ?? 'next')}>
      <StepRow s={TONE[status.tone] ?? 'next'} text={status.label} bot={bot} onBot={() => bot && void actions.openBot(bot.id)} after={body ? <Link aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Read It'}</Link> : null} />
      {open && body ? (
        <div style={{ padding: '0 0 12px 30px' }}>
          <Words text={body} />
        </div>
      ) : null}
      {m.ask ? <Question message={m} /> : null}
    </div>
  );
}

/** In a team: who took your message, and handing it to someone else. */
export function TookIt({ message }: { message: Message }): JSX.Element | null {
  const actions = useActions();
  const state = useAppState();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const picked = message.route?.picked;
  if (!picked) return null;
  const name = botById(state, picked.botId)?.name ?? 'An agent';
  const mine = state.messageIds.map((id) => actions.store.getMessage(id)).filter((m) => m?.authorKind === 'human');
  const latest = mine.at(-1)?.id === message.id;
  const members = channelById(state, state.thread?.channelId)?.memberBotIds ?? [];
  const others = members.filter((id) => id !== picked.botId).flatMap((id) => (botById(state, id)?.archived === false ? [botById(state, id)!] : []));
  const along = picked.together ? (picked.agents ?? []).filter((id) => id !== picked.botId).flatMap((id) => botById(state, id)?.name ?? []) : [];
  const swap = (botId: Id): void =>
    void actions.ask('message.reassign', { messageId: message.id, botId }).then((out) => {
      if (!out) return;
      actions.store.handle('message.updated', { message: out.message });
      if (out.botMessage) actions.store.handle('message.created', { message: out.botMessage });
    });
  return (
    <div className="lob-took" title={picked.source === 'person' ? 'You chose who answers this' : picked.why}>
      <span className={p('muted sm')}>
        {name} {latest ? 'has this' : 'took this'}
        {along.length > 0 ? ` with ${joinNames(along)}` : ''}
      </span>
      {latest && others.length > 0 && message.route?.intent !== 'delegate' ? (
        <Link
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setAt({ x: r.right - 180, y: r.bottom + 6 });
          }}
        >
          Give It to Someone Else
        </Link>
      ) : null}
      {at ? <Pop id="ctxmenu" at={at} onClose={() => setAt(null)} rows={others.map((b) => ({ label: b.name, run: () => swap(b.id) }))} /> : null}
    </div>
  );
}
