import { useEffect, useMemo, useRef, useState } from 'react';
import {
  botReadiness,
  formatUsd,
  readinessLevel,
  type Bot,
  type HomeOverview,
  type HumanCheckNote,
  type LibraryEntry,
  type ReadinessItem,
  type RunSummary,
} from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { botById, knownRepos, presenceFor, type AppState } from '../state/store.js';
import { botHueStyle } from '../lib/botColor.js';
import { formatRelative } from '../lib/format.js';
import { useReadinessFix } from '../components/Readiness.js';
import { useImprovementCountsLoaded } from '../components/Improvements.js';
import { checkNotes, useCheckNotes } from '../components/canvas/checkNotes.js';
import type { ViewerTarget } from '../components/ArtifactViewer.js';
import { openInCanvas } from '../components/Canvas.js';
import { BotSigil } from '../components/Sigil.js';
import { liveForRun } from '../lib/liveRuns.js';
import { LobstackSignIn } from '../components/LobstackSignIn.js';
import { entryTarget } from './Library.js';
import { Check, ChevronRight, Page } from '../components/Icon.js';
import { Skeleton, SkeletonRows } from '../components/Skeleton.js';
import { EmptyState } from '../components/EmptyState.js';
import { STARTER_JOBS } from '../lib/starterJobs.js';
import { readHomeCounts, writeHomeCounts, type HomeCounts } from '../lib/homeLayout.js';
import { groupWorking, homeHeadline, inProgress } from '../lib/homeNumbers.js';
import './views.css';
import './home.css';

/*
 * HOME.
 *
 * The first screen of a workspace, as opposed to the last conversation you
 * happened to have open. It answers three questions in the order a person
 * asks them on sitting down: does anything need me, what is running, and what
 * happened while I was gone. Everything on it is a way into somewhere else --
 * Home owns no data and edits nothing.
 *
 * Approvals, routines and presence are live client state already; the runs
 * across every thread, the documents and today's spend come from one
 * `home.overview` call, refetched when that live state moves.
 */

const HIDE_KEY = 'lob.home.gettingStarted.hidden';

function readHidden(): boolean {
  try {
    return globalThis.localStorage?.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeHidden(hidden: boolean): void {
  try {
    if (hidden) globalThis.localStorage?.setItem(HIDE_KEY, '1');
    else globalThis.localStorage?.removeItem(HIDE_KEY);
  } catch {
    /* A private window: the card comes back next launch, which is fine. */
  }
}

/** The overview, refetched shortly after anything live changes. */
function useOverview(): HomeOverview | null {
  const state = useAppState();
  const actions = useActions();
  const [data, setData] = useState<HomeOverview | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    // Debounced: a run finishing moves presence, approvals and artifacts in
    // one burst, and one fetch after the burst is the same answer as five.
    const t = setTimeout(
      () => {
        void actions.homeOverview().then((d) => {
          if (d && mine === seq.current) setData(d);
        });
      },
      data ? 400 : 0,
    );
    return () => clearTimeout(t);
    // `data` is read only to skip the delay on the first fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, state.presence, state.pendingApprovals, state.routines, state.missedRoutines, state.workspace?.id]);

  return data;
}

function liveBots(state: AppState): Bot[] {
  return state.bots.filter((b) => !b.archived);
}

function readinessOf(state: AppState, bot: Bot): ReadinessItem[] {
  return botReadiness({
    bot,
    auth: state.auth,
    models: state.models,
    repos: knownRepos(state),
    connectors: state.connectors,
    presence: presenceFor(state, bot.id),
  });
}

/* ------------------------------------------------------------------ */
/* Getting started                                                     */
/* ------------------------------------------------------------------ */

const BRIEF_PROMPT =
  'Write a one-page brief on how a small team could put AI agents to work this quarter: three concrete uses, what each needs, and the first step for each. Format it as a document I can share.';

function Step({
  done,
  optional,
  title,
  detail,
  children,
}: {
  done: boolean;
  optional?: boolean;
  title: string;
  detail: string;
  children?: React.ReactNode;
}): JSX.Element {
  return (
    <li className={`gs__step${done ? ' is-done' : ''}`}>
      <span className="gs__mark" aria-label={done ? 'Done' : 'Not yet'}>
        {done ? <Check size={12} /> : null}
      </span>
      <span className="gs__text">
        <span className="gs__title">
          {title}
          {optional && !done ? <span className="gs__opt">optional</span> : null}
        </span>
        <span className="gs__detail">{detail}</span>
        {!done && children ? <span className="gs__actions">{children}</span> : null}
      </span>
    </li>
  );
}

/**
 * A first run that is not over until a bot has done real work.
 *
 * "Real" is decided by the daemon, not by this card: a run you started that
 * finished having used a tool or written a file. A chat reply does not tick
 * step three, because "it answered me" is not the same as "it did something",
 * and the second is what makes a person come back.
 */
function GettingStarted({ first, onHide }: { first: HomeOverview['firstRun']; onHide: () => void }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const bots = liveBots(state);

  const engine = state.auth?.authenticated === true;
  const worked = first.realTasks > 0;
  const documented = first.documents > 0;

  // The bot a "Try" button hands the task to: the first one that can work.
  const ready = bots.find((b) => readinessLevel(readinessOf(state, b)) !== 'block');
  const withRepo = bots
    .map((b) => ({ bot: b, repo: state.repos.find((r) => r.id === b.repoId && r.state === 'ready') }))
    .find((x) => x.repo);

  if (worked && documented) return null;
  // One list, so the count can never disagree with the steps shown (it said
  // "1 of 3" over four steps). Choosing a job is done once an agent exists.
  const hasAgent = bots.length > 0;
  const steps = [engine, hasAgent, worked, documented];
  const done = steps.filter(Boolean).length;

  return (
    <section className="gs" aria-label="Getting started">
      <header className="gs__head">
        <div>
          <h2 className="gs__heading">Get your first real piece of work done</h2>
          <p className="gs__sub">
            {done} of {steps.length} done. Setup ends when an agent has finished a task with its tools — not when it has said hello.
          </p>
        </div>
        <button type="button" className="btn btn--quiet btn--sm" onClick={onHide}>
          Hide
        </button>
      </header>
      <ol className="gs__steps">
        <Step
          done={engine}
          title="Log In"
          detail={engine ? 'Your agents have an AI account to think with.' : 'Nothing can run until your agents have an AI account.'}
        >
          {/* On Lobstack, setting up is logging in -- the same button as the
              gate's, right here. Anything else goes to its settings. */}
          {state.engine === 'lobstack' && (!engine || state.provider?.lobstack.hasKey) ? (
            // Logged in, a line saying as whom; not yet, the button (or the
            // code it is waiting on). Never a second button once there is a key.
            <LobstackSignIn
              variant={engine ? 'compact' : 'inline'}
              onUseKey={() => actions.setView({ kind: 'settings', tab: 'ai' })}
            />
          ) : (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => actions.setView({ kind: 'settings', tab: 'ai' })}
            >
              Choose an AI account
            </button>
          )}
        </Step>
        {/*
          Job first. This step used to be "Give an agent something to work
          with" -- a repository, a folder or a connector -- which asked a
          new person to set up tools before they had seen what an agent does.
          Now it asks what they want help with; each job suggests the one
          connector it works best with on its own screen (FirstBot.tsx).
        */}
        <Step
          done={hasAgent}
          title="Choose what you want help with"
          detail={
            hasAgent
              ? `${bots.length === 1 ? 'An agent is' : `${bots.length} agents are`} ready to work.`
              : 'Each one gives you an agent that already knows the job, and a first task to try.'
          }
        >
          {STARTER_JOBS.slice(0, 4).map((job) => (
            <button
              key={job.id}
              type="button"
              className="btn btn--sm"
              onClick={() => actions.setView({ kind: 'first_bot', job: job.id })}
            >
              {job.ask}
            </button>
          ))}
          <button type="button" className="btn btn--sm btn--quiet" onClick={() => actions.setView({ kind: 'first_bot' })}>
            More jobs
          </button>
        </Step>
        <Step
          done={worked}
          title="Have an agent finish a real task"
          detail={
            worked
              ? `${first.realTasks} task${first.realTasks === 1 ? '' : 's'} done with tools.`
              : 'Pick one. It opens in the agent’s conversation, ready to send — you see exactly what it will be asked.'
          }
        >
          {ready ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => void actions.openBotWith(ready.id, BRIEF_PROMPT)}
            >
              Try: write a one-page brief
            </button>
          ) : null}
          {withRepo ? (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() =>
                void actions.openBotWith(
                  withRepo.bot.id,
                  `Review ${withRepo.repo!.name}: how it is organised, what looks risky, and the three things you would fix first. Write it up as a document.`,
                )
              }
            >
              Try: review {withRepo.repo!.name}
            </button>
          ) : null}
        </Step>
        <Step
          done={documented}
          title="Get the result as a document"
          detail={
            documented
              ? 'It is in Recent documents, ready to export to Word or PDF.'
              : 'Ask for it “as a document” and it arrives as a file you can export to Word or PDF.'
          }
        />
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Needs you                                                           */
/* ------------------------------------------------------------------ */

/** A sign-in problem says so, and with what; anything else, that the agent can't work. */
export function blockedTitle(name: string, item: ReadinessItem): string {
  if (item.fixLabel === 'Fix sign-in') return `${name} can’t sign in to ${item.label}`;
  if (item.key === 'engine') return `${name} has no AI account to work with`;
  return `${name} can’t do its job`;
}

function BlockedBot({ bot, item }: { bot: Bot; item: ReadinessItem }): JSX.Element {
  const fix = useReadinessFix(bot.id);
  const actions = useActions();
  return (
    <li className="hrow">
      <BotSigil id={bot.id} name={bot.name} size={22} />
      <span className="hrow__main">
        <span className="hrow__title">{blockedTitle(bot.name, item)}</span>
        <span className="hrow__meta">{item.detail}</span>
      </span>
      {/* To fix carries the page's strongest button (A-17): an agent that
          cannot work outranks one waiting for an answer. */}
      {item.fix && item.fixLabel ? (
        <button type="button" className="btn btn--sm btn--primary" onClick={() => fix(item.fix!)}>
          {item.fixLabel}
        </button>
      ) : (
        <button type="button" className="btn btn--sm btn--primary" onClick={() => void actions.openBot(bot.id)}>
          Open
        </button>
      )}
    </li>
  );
}

/**
 * A site that asked one of your agents to prove it is a person, during a run
 * nobody was watching. Open it in that agent's own browser, pass the check
 * once, close the window: the agent's later runs reuse the pass.
 */
function CheckNoteRow({ note, bot }: { note: HumanCheckNote; bot: Bot | undefined }): JSX.Element {
  const actions = useActions();
  const name = bot?.name ?? 'An agent';
  const dismiss = (): void => {
    checkNotes.drop(note.id);
    void actions.transport.request('browser.dismissCheckNote', { id: note.id }).catch(() => undefined);
  };
  return (
    <li className="hrow">
      <BotSigil id={note.botId} name={bot?.name} size={22} />
      <span className="hrow__main">
        <span className="hrow__title">{note.host} wants a human check</span>
        <span className="hrow__meta">
          {name} skipped it in a run nobody was watching · {formatRelative(note.at)}. Pass it once in {name}’s browser and
          later runs can read the site.
        </span>
      </span>
      <button type="button" className="btn btn--sm btn--quiet" onClick={dismiss}>
        Dismiss
      </button>
      <button
        type="button"
        className="btn btn--sm"
        onClick={() => {
          void actions.transport
            .request('bot.browserSignIn', { botId: note.botId, url: note.url, humanCheck: true })
            .then(dismiss, (err: unknown) => actions.store.toast('error', err instanceof Error ? err.message : String(err)));
        }}
      >
        Open {note.host}
      </button>
    </li>
  );
}

/** Everything Needs you lists, worked out once for the section and for Home's layout memory. */
function useNeedsYou(): {
  approvals: AppState['pendingApprovals'];
  shown: AppState['pendingApprovals'];
  blocked: { bot: Bot; item: ReadinessItem }[];
  paused: Bot[];
  missed: AppState['missedRoutines'];
  checks: readonly HumanCheckNote[];
  improvements: { bot: Bot; n: number }[];
  improvementTotal: number;
  /** What Needs you counts: exactly what Approvals lists. */
  total: number;
  /** Rows under "To fix": agents that can't work, checks and missed schedules. */
  fixes: number;
  /** Agents that can't work until something is fixed (the headline's number). */
  cantWork: number;
  /** Rows drawn, for the next loading shape (lib/homeLayout.ts). */
  rows: number;
  /** False until approvals and suggestions have both been read. */
  loaded: boolean;
} {
  const state = useAppState();
  const approvals = useMemo(
    () => [...state.pendingApprovals].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [state.pendingApprovals],
  );
  const blocked = useMemo(
    () =>
      liveBots(state)
        .map((bot) => ({ bot, item: readinessOf(state, bot).find((i) => i.level === 'block') }))
        .filter((x): x is { bot: Bot; item: ReadinessItem } => x.item !== undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.bots, state.auth, state.models, state.repos, state.reposLoaded, state.connectors, state.presence],
  );
  const paused = liveBots(state).filter((b) => presenceFor(state, b.id).budgetPaused);
  const missed = state.missedRoutines;
  const shown = approvals.slice(0, 4);
  /* Bots that learn, step 2: suggestions waiting on a Keep, per bot. */
  const counts = useImprovementCountsLoaded();
  const improvements = liveBots(state)
    .map((bot) => ({ bot, n: counts?.[bot.id] ?? 0 }))
    .filter((x) => x.n > 0);
  const improvementTotal = improvements.reduce((a, x) => a + x.n, 0);
  /* Suggestions never block work, so they do not light the count: they sit
     below, under "When you have a minute" (docs/specs/trust-ux.md). */
  /* Human checks a run nobody watched met (humanCheck.ts): pass each once, and later runs read the site. */
  const checks = useCheckNotes();
  /* UX 12: the count is Approvals' count. What else needs a hand -- an agent
     that can't sign in, a budget pause, a check, a missed schedule -- is
     listed under its own "To fix" line with its own number. */
  const total = approvals.length;
  const fixes = blocked.length + paused.length + missed.length + checks.length;
  const cantWork = new Set([...blocked.map((b) => b.bot.id), ...paused.map((b) => b.id)]).size;
  const rows =
    (total === 0 && fixes === 0 ? 1 : shown.length + (approvals.length > shown.length ? 1 : 0)) +
    (fixes > 0 ? fixes + 1 : 0) +
    (improvements.length > 0 ? improvements.length + 1 : 0);
  return {
    approvals,
    shown,
    blocked,
    paused,
    missed,
    checks,
    improvements,
    improvementTotal,
    total,
    fixes,
    cantWork,
    rows,
    loaded: state.approvalsLoaded && counts !== null,
  };
}

/** Needs you before the daemon has said what needs you: its shape, not "Nothing needs you". */
function NeedsYouLoading({ rows }: { rows: number }): JSX.Element {
  return (
    <section className="hsect" aria-label="Needs you">
      <h2 className="sect__title">Needs you</h2>
      <SkeletonRows rows={Math.max(1, rows)} lead="sigil" trail ruled label="Loading what needs you" />
    </section>
  );
}

function NeedsYou({ needs, guided = false }: { needs: ReturnType<typeof useNeedsYou>; guided?: boolean }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { approvals, shown, blocked, paused, missed, checks, improvements, improvementTotal, total, fixes, loaded } = needs;

  if (!loaded) return <NeedsYouLoading rows={readHomeCounts(state.workspace?.id).needs} />;

  return (
    <section className="hsect" aria-label="Needs you">
      <h2 className="sect__title">
        Needs you
        {total > 0 ? <span className="hsect__count hsect__count--hot">{total}</span> : null}
      </h2>
      {total === 0 && fixes === 0 && liveBots(state).length === 0 ? (
        /* A workspace with no agents yet: say what one is, and the one way to get one. */
        <EmptyState
          tight
          lob="default"
          title="No agents yet"
          note="An agent does one job for you, and asks before anything that matters goes out."
          action={
            // The getting-started card above already offers the jobs: one call to action, not two.
            guided ? undefined : (
              <button type="button" className="btn btn--primary btn--sm" onClick={() => actions.setView({ kind: 'first_bot' })}>
                Choose what you want help with
              </button>
            )
          }
        />
      ) : total === 0 && fixes === 0 ? (
        <EmptyState
          tight
          lob="happy"
          title={improvementTotal > 0 ? 'Nothing urgent.' : 'Nothing needs you.'}
          note="Your agents are either working or waiting for you to ask."
        />
      ) : total === 0 ? null : (
        <ul className="hlist">
          {shown.map((a) => {
            const bot = botById(state, a.botId);
            return (
              /* The whole row opens it (A-17); the button stays as the
                 keyboard's way in, and is quiet: four black Review buttons
                 outshouted the one real fault under To fix. */
              <li key={a.id} className="hrow hrow--link" onClick={() => void actions.openThread(a.threadId)}>
                <BotSigil id={a.botId} name={bot?.name} size={22} />
                <span className="hrow__main">
                  <span className="hrow__title" title={a.intention}>
                    {a.intention}
                  </span>
                  <span className="hrow__meta">
                    <span style={botHueStyle(a.botId)} className="hrow__bot">
                      {bot?.name ?? 'An agent'}
                    </span>{' '}
                    is waiting for your answer · {formatRelative(a.createdAt)}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    void actions.openThread(a.threadId);
                  }}
                >
                  Review
                </button>
              </li>
            );
          })}
          {approvals.length > shown.length ? (
            <li className="hrow hrow--more">
              <button type="button" className="hlink" onClick={() => actions.setView({ kind: 'approvals' })}>
                {approvals.length - shown.length} more waiting in Approvals
                {/* It stays in the app: a chevron, not the leaving-arrow (A-18). */}
                <ChevronRight size={11} />
              </button>
            </li>
          ) : null}
        </ul>
      )}
      {fixes > 0 ? (
        <>
          <h3 className="hsect__sub">
            To fix <span className="hsect__count">{fixes}</span>
          </h3>
          <ul className="hlist">
            {blocked.map(({ bot, item }) => (
              <BlockedBot key={bot.id} bot={bot} item={item} />
            ))}
            {paused.map((bot) => (
              <li key={`paused-${bot.id}`} className="hrow">
                <BotSigil id={bot.id} name={bot.name} size={22} />
                <span className="hrow__main">
                  <span className="hrow__title">{bot.name} is paused at its budget</span>
                  <span className="hrow__meta">
                    {formatUsd(presenceFor(state, bot.id).spendMtdUsd)} spent this month. Raise the budget to let it work.
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'budget' })}
                >
                  Change budget
                </button>
              </li>
            ))}
            {checks.map((n) => (
              <CheckNoteRow key={n.id} note={n} bot={botById(state, n.botId)} />
            ))}
            {missed.map((m) => {
              const routine = state.routines.find((r) => r.id === m.routineId);
              return (
                <li key={m.id} className="hrow">
                  {routine ? <BotSigil id={routine.botId} size={22} /> : <span className="hrow__dot" />}
                  <span className="hrow__main">
                    <span className="hrow__title">{routine?.name ?? 'A schedule'} didn’t run</span>
                    <span className="hrow__meta">
                      Missed {m.occurrences} time{m.occurrences === 1 ? '' : 's'} while the app was closed · last{' '}
                      {formatRelative(m.lastAt)}
                    </span>
                  </span>
                  <button type="button" className="btn btn--sm btn--primary" onClick={() => actions.setView({ kind: 'routines' })}>
                    Decide
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {improvementTotal > 0 ? (
        <>
          <h3 className="hsect__sub">
            When you have a minute <span className="hsect__count">{improvementTotal}</span>
          </h3>
          <ul className="hlist">
            {improvements.map(({ bot, n }) => (
              <li key={`imp-${bot.id}`} className="hrow">
                <BotSigil id={bot.id} name={bot.name} size={22} />
                <span className="hrow__main">
                  <span className="hrow__title">
                    {n} {n === 1 ? 'suggestion' : 'suggestions'}
                  </span>
                  <span className="hrow__meta">
                    <span style={botHueStyle(bot.id)} className="hrow__bot">
                      {bot.name}
                    </span>{' '}
                    suggests what it learned · nothing changes until you keep it
                  </span>
                </span>
                <button type="button" className="btn btn--sm" onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'learning' })}>
                  Review
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Runs                                                                */
/* ------------------------------------------------------------------ */

const OUTCOME: Record<string, string> = {
  done: 'Finished',
  failed: 'Failed',
  cancelled: 'Stopped',
  blocked: 'Waiting on you',
  running: 'Working',
  queued: 'Queued',
  awaiting_approval: 'Needs you',
};

/**
 * The same task, run several times while you were away, as one row (UX
 * sweep A-19: "Month-end check" was listed three times, once per agent).
 * Rows merge on title and outcome, so a failure never hides inside a group
 * of successes; the newest run of a group is the one the row opens.
 */
export function groupRepeats(runs: readonly RunSummary[]): RunSummary[][] {
  const out: RunSummary[][] = [];
  const at = new Map<string, RunSummary[]>();
  for (const r of runs) {
    const title = (r.threadTitle || r.run.prompt || '').trim();
    const key = `${r.run.status}\u0000${title}`;
    const group = title ? at.get(key) : undefined;
    if (group) group.push(r);
    else {
      const g = [r];
      out.push(g);
      if (title) at.set(key, g);
    }
  }
  return out;
}

/** "Repo Watcher, Inbox Triage and Ledger". */
function nameList(names: readonly string[]): string {
  const uniq = [...new Set(names)];
  return uniq.length <= 1 ? (uniq[0] ?? '') : `${uniq.slice(0, -1).join(', ')} and ${uniq[uniq.length - 1]}`;
}

function RunRow({
  summary,
  live,
  inGroup,
  repeats,
}: {
  summary: RunSummary;
  live?: boolean;
  inGroup?: boolean;
  /** The other runs of the same task this row stands for (A-19). */
  repeats?: readonly RunSummary[];
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { run, threadTitle } = summary;
  const all = [summary, ...(repeats ?? [])];
  const many = all.length > 1;
  const bot = botById(state, run.botId);
  const when = live ? `started ${formatRelative(run.startedAt)}` : formatRelative(run.endedAt ?? run.startedAt);
  const how = run.routineId ? 'on a schedule' : run.initiator === 'person' ? '' : 'started by an agent';
  return (
    <li className={`hrow${inGroup ? ' hrow--in-group' : ''}`}>
      {/* In a group the agent is named once, on the group's line. */}
      {/* Live work: the face moves with it (sigil.css); the row says the rest. */}
      {inGroup ? null : <BotSigil id={run.botId} name={bot?.name} size={22} state={live ? liveForRun(run) : null} className="sigil--told" />}
      <span className="hrow__main">
        <span className="hrow__title" title={run.prompt}>
          {threadTitle || run.prompt || 'Untitled conversation'}
        </span>
        {many ? (
          <span className="hrow__meta">
            {all.length} runs: {nameList(all.map((r) => botById(state, r.run.botId)?.name ?? 'an agent'))} · latest {when}
            {(() => {
              const cost = all.reduce((sum, r) => sum + (r.run.costUsd || 0), 0);
              return !live && cost > 0 ? ` · ${formatUsd(cost)}` : '';
            })()}
          </span>
        ) : (
          <span className="hrow__meta">
            {inGroup ? null : (
              <span style={botHueStyle(run.botId)} className="hrow__bot">
                {bot?.name ?? 'An agent'}
              </span>
            )}
            {inGroup ? [how, when].filter(Boolean).join(' · ') : `${how ? ` · ${how}` : ''} · ${when}`}
            {!live && run.costUsd > 0 ? ` · ${formatUsd(run.costUsd)}` : ''}
          </span>
        )}
      </span>
      <span className={`hstatus hstatus--${run.status}`}>
        {live ? <span className="hstatus__pulse" aria-hidden="true" /> : null}
        {OUTCOME[run.status] ?? run.status}
      </span>
      <button type="button" className="btn btn--sm btn--quiet" onClick={() => void actions.openThread(run.threadId)}>
        Open
      </button>
    </li>
  );
}

/** How many tasks Working now shows before "Show all". */
const WORKING_SHOWN = 5;

/**
 * UX 13: Working now is the tasks in progress, and only those -- one waiting
 * on you is in Needs you already -- grouped under the agent doing them, five
 * at a time.
 */
function WorkingNow({ runs, loadingRows }: { runs: RunSummary[] | undefined; loadingRows: number }): JSX.Element {
  const state = useAppState();
  const [all, setAll] = useState(false);
  if (runs === undefined) return <RunList title="Working now" runs={undefined} live empty="" loadingRows={loadingRows} />;
  const { groups, total, hidden } = groupWorking(runs, all ? Number.POSITIVE_INFINITY : WORKING_SHOWN);
  return (
    <section className="hsect" aria-label="Working now">
      <h2 className="sect__title">
        Working now
        {total > 0 ? <span className="hsect__count">{total}</span> : null}
      </h2>
      {total === 0 ? (
        <p className="hsect__empty">No agent is working right now.</p>
      ) : (
        <ul className="hlist">
          {groups.map((g) => {
            const bot = botById(state, g.botId);
            return (
              <li key={g.botId} className="hgroup">
                <div className="hgroup__head">
                  <BotSigil id={g.botId} name={bot?.name} size={22} />
                  <span className="hgroup__name" style={botHueStyle(g.botId)}>
                    {bot?.name ?? 'An agent'}
                  </span>
                  <span className="hgroup__n">
                    {g.total} {g.total === 1 ? 'task' : 'tasks'}
                  </span>
                </div>
                <ul className="hlist hgroup__runs">
                  {g.runs.map((r) => (
                    <RunRow key={r.run.id} summary={r} live inGroup />
                  ))}
                </ul>
              </li>
            );
          })}
          {hidden > 0 || all ? (
            <li className="hrow hrow--more">
              <button type="button" className="hlink" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${total}`}
              </button>
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

function RunList({
  title,
  runs,
  live,
  empty,
  loadingRows = 3,
}: {
  title: string;
  runs: RunSummary[] | undefined;
  live?: boolean;
  empty: string;
  /** How many rows to draw while loading: the last count seen (lib/homeLayout.ts). */
  loadingRows?: number;
}): JSX.Element {
  return (
    <section className="hsect" aria-label={title}>
      <h2 className="sect__title">
        {title}
        {runs && runs.length > 0 ? <span className="hsect__count">{runs.length}</span> : null}
      </h2>
      {runs === undefined ? (
        <SkeletonRows rows={Math.max(1, loadingRows)} lead="sigil" trail ruled label={`Loading ${title.toLowerCase()}`} />
      ) : runs.length === 0 ? (
        <p className="hsect__empty">{empty}</p>
      ) : (
        <ul className="hlist">
          {(live ? runs.map((r) => [r]) : groupRepeats(runs)).map(([first, ...rest]) => (
            <RunRow key={first!.run.id} summary={first!} live={live} repeats={rest} />
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Aside: documents and what's next                                    */
/* ------------------------------------------------------------------ */

function Documents({
  docs,
  onOpen,
  loadingRows = 3,
}: {
  docs: LibraryEntry[] | undefined;
  onOpen: (t: ViewerTarget) => void;
  loadingRows?: number;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  return (
    <section className="hsect" aria-label="Recent documents">
      <h2 className="sect__title">
        Recent documents
        <button type="button" className="hlink hsect__more" onClick={() => actions.setView({ kind: 'library' })}>
          All in Library
        </button>
      </h2>
      {docs === undefined ? (
        <SkeletonRows rows={Math.max(1, loadingRows)} lead="doc" label="Loading recent documents" />
      ) : docs.length === 0 ? (
        <p className="hsect__empty">Nothing yet. Ask any agent for something “as a document” and it lands here.</p>
      ) : (
        <ul className="hdocs">
          {docs.map((d) => {
            const a = d.artifact;
            const bot = botById(state, d.botId);
            return (
              <li key={a.id}>
                <button
                  type="button"
                  className="hdoc"
                  onClick={() => onOpen(entryTarget(d))}
                >
                  <span className="hdoc__icon">
                    <Page size={16} />
                  </span>
                  <span className="hdoc__main">
                    <span className="hdoc__name">{a.title || a.name}</span>
                    <span className="hdoc__meta">
                      {bot?.name ?? 'An agent'} · {formatRelative(a.createdAt)}
                      {d.versions.length > 0 ? ` · ${d.versions.length + 1} versions` : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ComingUp(): JSX.Element | null {
  const state = useAppState();
  const next = state.routines
    .filter((r) => r.enabled && r.nextRunAt)
    .sort((a, b) => Date.parse(a.nextRunAt!) - Date.parse(b.nextRunAt!))
    .slice(0, 4);
  if (next.length === 0) return null;
  return (
    <section className="hsect" aria-label="Coming up">
      <h2 className="sect__title">Coming up</h2>
      <ul className="hnext">
        {next.map((r) => {
          const bot = botById(state, r.botId);
          return (
            <li key={r.id} className="hnext__row">
              <span className="hnext__when">{formatRelative(r.nextRunAt)}</span>
              <span className="hnext__what">
                {r.name}
                <span className="hnext__bot" style={botHueStyle(r.botId)}>
                  {bot?.name ?? ''}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

export function Home(): JSX.Element {
  return <HomePage data={useOverview()} />;
}

/**
 * How long Home waits for the rest of its first answer before drawing what it
 * has. Locally everything lands in a few milliseconds; this is only for a
 * daemon that is slow or does not answer one of the calls.
 */
const SETTLE_MS = 1500;

/** The page for a given overview. Separate so a test can hand it one. */
export function HomePage({ data }: { data: HomeOverview | null }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [hidden, setHidden] = useState(readHidden);
  const needs = useNeedsYou();
  const wsId = state.workspace?.id;
  const [layout, setLayout] = useState<HomeCounts>(() => readHomeCounts(wsId));
  const [gaveUp, setGaveUp] = useState(false);

  /*
   * UX 1: no layout shift on load. Until the overview, the approvals and the
   * suggestions have all been read, the body is one loading shape sized to
   * what this workspace showed last time; then it is swapped for the real
   * body in one go. Section by section, each list that landed pushed the ones
   * under it down (CLS 0.2 on a warm launch).
   */
  const settled = (data !== null && needs.loaded) || gaveUp;
  useEffect(() => {
    if (settled) return undefined;
    const t = setTimeout(() => setGaveUp(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, [settled]);
  useEffect(() => setLayout(readHomeCounts(wsId)), [wsId]);
  useEffect(() => {
    if (!data || !needs.loaded) return;
    writeHomeCounts(wsId, {
      needs: needs.rows,
      working: Math.min(WORKING_SHOWN, data.working.filter((r) => inProgress(r.run.status)).length),
      recent: data.recent.length,
      docs: data.documents.length,
    });
  }, [wsId, data, needs.loaded, needs.rows]);

  const headline = homeHeadline({
    runs: (data?.working ?? []).map((r) => r.run),
    waiting: needs.total,
    cantWork: needs.cantWork,
    spendTodayUsd: data ? data.spendTodayUsd : null,
  });

  return (
    <div className="page">
      <header className="page__head">
        <h1 className="page__title">{state.workspace?.name ?? 'Home'}</h1>
        {/* UX 2: no "No agent is working" before anyone has asked. Until
            the overview and the approvals are in, the line is a grey bar
            the width of the sentence it will be. */}
        {data !== null && state.approvalsLoaded ? (
          <p className="page__sub">{headline}</p>
        ) : (
          <p className="page__sub home__sub-loading" role="status" aria-busy="true">
            <span className="sr-only">Loading what your agents are doing</span>
            <Skeleton w={300} h={12} />
          </p>
        )}
      </header>

      {settled ? (
        <div className="page__body home-room">
          {data && !hidden ? (
            <GettingStarted
              first={data.firstRun}
              onHide={() => {
                writeHidden(true);
                setHidden(true);
              }}
            />
          ) : null}

          <div className="home">
            <div className="home__main">
              <NeedsYou needs={needs} guided={Boolean(data && !hidden && !(data.firstRun.realTasks > 0 && data.firstRun.documents > 0))} />
              <WorkingNow runs={data?.working} loadingRows={layout.working} />
              <div className="home__recent">
                <RunList
                  title="Since you were away"
                  runs={data?.recent}
                  empty="Nothing finished in the last day. Work you put on a schedule shows up here with what it made."
                  loadingRows={layout.recent}
                />
              </div>
            </div>
            <aside className="home__aside">
              <Documents docs={data?.documents} onOpen={openInCanvas} loadingRows={layout.docs} />
              <ComingUp />
              {hidden && data && !(data.firstRun.realTasks > 0 && data.firstRun.documents > 0) ? (
                <button
                  type="button"
                  className="hlink"
                  onClick={() => {
                    writeHidden(false);
                    setHidden(false);
                  }}
                >
                  Show getting started
                </button>
              ) : null}
              {/* The quiet way out of simple mode, where somebody looking for
                  "the rest of it" would look: under everything else on Home. */}
              {state.simple ? (
                <p className="home__advanced">
                  Looking for the terminal or token counts?{' '}
                  <button type="button" className="hlink" onClick={() => actions.setSimple(false)}>
                    Show advanced
                  </button>
                </p>
              ) : null}
            </aside>
          </div>
        </div>
      ) : (
        <HomeLoading layout={layout} />
      )}
    </div>
  );
}

/**
 * The body before the first answer: every section's heading and its rows in
 * grey, as many as last time. Its own element tree, so when the real body
 * replaces it nothing that was on screen moves -- it is swapped, not pushed.
 */
function HomeLoading({ layout }: { layout: HomeCounts }): JSX.Element {
  return (
    <div className="page__body home-room" data-home-loading="">
      <div className="home">
        <div className="home__main">
          <NeedsYouLoading rows={layout.needs} />
          <RunList title="Working now" runs={undefined} live empty="" loadingRows={layout.working} />
          <RunList title="Since you were away" runs={undefined} empty="" loadingRows={layout.recent} />
        </div>
        <aside className="home__aside">
          <Documents docs={undefined} onOpen={openInCanvas} loadingRows={layout.docs} />
        </aside>
      </div>
    </div>
  );
}
