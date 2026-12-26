import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApprovalPolicy, Bot, BotTemplate, Connector, ConnectorCatalogEntry, Id, Skill } from '@harness/core';
import { BOT_TEMPLATES, BOT_TEMPLATE_GROUPS, CONNECTOR_BLOCKER_LABELS, skillLibrary, starterSkill, templateAvatar } from '@harness/core';
import { BotSigil } from '../components/Sigil.js';
import { ConnectorTile } from '../components/ConnectorIcon.js';
import { Check } from '../components/Icon.js';
import { LobstackMark } from '../components/LobstackMark.js';
import { STARTER_JOBS, freeName, jobTemplate, starterJob, type StarterJob } from '../lib/starterJobs.js';
import { APPROVAL_POLICIES } from '../lib/policy.js';
import { offeredEntry, sameService } from '../lib/connector.js';
import { useActions, useAppState, type Actions } from '../state/app.js';
import { startIntro } from '../lib/chatIntro.js';
import './views.css';

/**
 * Making an agent.
 *
 * It opens on one question -- what do you want help with? -- and a handful of
 * jobs in a person's words (`lib/starterJobs.ts`). Picking one goes through
 * three short steps: the job, the agent it makes (with the one connector worth
 * suggesting, never required), and a first task to try, put in the agent's
 * conversation ready to send. "Start blank" and the full catalogue sit on the
 * same first screen, so neither path is hidden behind the other; `JobPicker`
 * says why it is this order now and was the other way round before.
 *
 * The templates themselves live in `@harness/core`, shared with the daemon's
 * first-run seed, so the agents a new workspace starts with and the agents
 * offered here can no longer be two different lists.
 */

export interface Draft {
  /** The template it started from, or null for a blank. Never persisted. */
  from: BotTemplate | null;
  name: string;
  role: string;
  systemPrompt: string;
  approvalPolicy: ApprovalPolicy;
  skillIds: Id[];
  /** Connected connectors to give it from the first message. */
  connectorIds: Id[];
  /**
   * The template's skills this workspace does not have yet. Installed from the
   * library when the agent is created, then bound to it -- an agent made from a
   * written-up job starts with its methods, not with a note to go and find them.
   */
  librarySlugs: string[];
  /** Make the template's schedule into a routine alongside the agent. */
  scheduleOn: boolean;
}

export const BLANK: Draft = {
  from: null,
  name: '',
  role: '',
  systemPrompt: '',
  approvalPolicy: 'ask_on_write',
  skillIds: [],
  connectorIds: [],
  librarySlugs: [],
  scheduleOn: false,
};

/** Every connector kind a template names, needed first. */
export const templateKinds = (t: BotTemplate): string[] => [...t.connectorKinds, ...t.moreConnectorKinds];

/**
 * A template, as a first draft of the form.
 *
 * `skills` is the workspace's own list, because a template names the starter
 * skills it wants by SLUG -- it is static data in `@harness/core` and cannot
 * know an id that only exists once a particular workspace has the skill. A slug
 * that matches nothing is skipped: a workspace can have removed a starter skill,
 * and a template quietly wanting one more than it gets is better than a create
 * screen that refuses to open.
 *
 * This used to be `skillIds: []` unconditionally, which is why four starter
 * skills shipped in every workspace attached to nothing and a bot whose stated
 * job was reviewing pull requests had to be told separately that the code-review
 * skill was relevant to it.
 */
export const fromTemplate = (
  t: BotTemplate,
  skills: readonly Skill[],
  connectors: readonly Connector[] = [],
): Draft => ({
  from: t,
  name: t.name,
  role: t.role,
  systemPrompt: t.systemPrompt,
  approvalPolicy: t.approvalPolicy,
  skillIds: t.skillSlugs
    .map((slug) => skills.find((s) => s.slug === slug)?.id)
    .filter((id): id is Id => Boolean(id)),
  // Only slugs the app ships: a library install of anything else would fail.
  librarySlugs: t.skillSlugs.filter((slug) => !skills.some((s) => s.slug === slug) && starterSkill(slug) !== undefined),
  // Everything already connected that the job names, ticked. Unticking is one click; finding it later is a trip.
  connectorIds: connectors.filter((c) => templateKinds(t).some((k) => sameService(c.kind, k))).map((c) => c.id),
  // Off until the person ticks it: an unattended schedule is a decision, not a default.
  scheduleOn: false,
});

/**
 * Where the screen is. `form` remembers where Back goes, because the full form
 * is reached three ways: blank, from the catalogue, and from a ready agent.
 */
type Stage =
  | { at: 'pick' }
  | { at: 'browse' }
  | { at: 'ready'; job: StarterJob }
  | { at: 'task'; job: StarterJob }
  | { at: 'form'; back: Stage };

/** A starter job, as a first draft: its template, with a name nobody here has yet. */
export function jobDraft(
  job: StarterJob,
  skills: readonly Skill[],
  connectors: readonly Connector[],
  names: readonly string[],
): Draft {
  const t = jobTemplate(job);
  return { ...fromTemplate(t, skills, connectors), name: freeName(job.name ?? t.name, names) };
}

/**
 * A template's schedule, made into a routine for the agent it made.
 *
 * Every template schedule runs as one step on ask-on-write, whatever the
 * agent itself is set to. On "Never ask" a scheduled run would otherwise
 * reply, label and close things with nobody watching; on "Always ask" it
 * would refuse its own reads. Ask-on-write unattended reads and posts its
 * findings, and refuses every change -- exactly what the box promises.
 *
 * Shared with the chat intro (components/ChatIntro.tsx), which offers the same
 * schedule as a yes or no.
 */
export async function createTemplateRoutine(
  actions: Actions,
  bot: Pick<Bot, 'id' | 'name'>,
  schedule: NonNullable<BotTemplate['schedule']>,
): Promise<boolean> {
  const made = await actions.createRoutine({
    botId: bot.id,
    name: schedule.name,
    instructionMd: schedule.instruction,
    scheduleCron: schedule.cron,
    enabled: true,
    steps: [
      {
        id: 'step_1',
        title: schedule.name,
        instructionMd: schedule.instruction,
        botId: null,
        toolAllowlist: null,
        approval: 'ask_on_write',
        onlyIf: null,
        forEach: null,
      },
    ],
  });
  if (!made.ok) actions.notify('warn', `${bot.name} was created, but its schedule was not: ${made.message}`);
  return made.ok;
}

/**
 * The whole agent, in order: its skills first (an install is idempotent, so a
 * double click costs nothing), then the agent with its skills and connectors.
 * A skill that fails to install is skipped -- the toast says why -- rather
 * than stopping the agent. The schedule is the caller's.
 */
export async function makeAgent(actions: Actions, draft: Draft, opts: { open?: boolean } = {}): Promise<Bot | null> {
  const installed: Id[] = [];
  for (const slug of draft.librarySlugs) {
    const skill = await actions.addSkillFromLibrary(slug);
    if (skill) installed.push(skill.id);
  }
  const skillIds = [...draft.skillIds, ...installed];
  // Help Desk, Counsel, Ledger...: Lob dressed for the job (core avatars.ts LOB_JOBS).
  const avatar = templateAvatar(draft.from?.id);
  return actions.createBot(
    {
      name: draft.name.trim(),
      role: draft.role.trim(),
      systemPrompt: draft.systemPrompt,
      approvalPolicy: draft.approvalPolicy,
      ...(skillIds.length > 0 ? { skillIds } : {}),
      ...(draft.connectorIds.length > 0 ? { connectorIds: draft.connectorIds } : {}),
      ...(avatar ? { avatar } : {}),
    },
    opts,
  );
}

/**
 * One agent, one click (UX 7): a job made into its agent under the job's own
 * name, its intro started, and its conversation opened with the first task
 * typed in the box -- as a team opens with its starter question. Nothing is
 * sent; the person reads the task and presses Send. There is no naming step:
 * the name in the conversation's header renames it (TopBar's `CrumbRename`).
 *
 * Used by the welcome's job cards and by Simple mode's first-agent picker.
 */
export async function startJobAgent(
  actions: Actions,
  job: StarterJob,
): Promise<{ ok: true; bot: Bot } | { ok: false; message: string }> {
  const s = actions.store.getSnapshot();
  const draft = jobDraft(job, s.skills, s.connectors, s.bots.map((b) => b.name));
  const bot = await makeAgent(actions, draft, { open: false });
  if (!bot) return { ok: false, message: 'Your agent was not set up. Try again.' };
  // Before the conversation opens, so it never renders without its intro.
  startIntro(bot.id, job.id, bot.name);
  await actions.openBotWith(bot.id, job.firstTask);
  return { ok: true, bot };
}

export function FirstBot(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const asked = state.view.kind === 'first_bot' ? state.view.job : undefined;
  const browsing = state.view.kind === 'first_bot' && state.view.browse === true;
  const names = state.bots.map((b) => b.name);
  const opening = (): { stage: Stage; draft: Draft | null; task: string } => {
    const job = asked ? starterJob(asked) : undefined;
    if (job) return { stage: { at: 'ready', job }, draft: jobDraft(job, state.skills, state.connectors, names), task: job.firstTask };
    return { stage: browsing ? { at: 'browse' } : { at: 'pick' }, draft: null, task: '' };
  };
  const [stage, setStage] = useState<Stage>(() => opening().stage);
  const [draft, setDraft] = useState<Draft | null>(() => opening().draft);
  const [task, setTask] = useState(() => opening().task);
  const [busy, setBusy] = useState(false);
  const first = state.bots.length === 0;

  // Home's "what do you want help with?" links straight to a job, possibly
  // while this screen is already open: start again from what was asked for.
  useEffect(() => {
    const o = opening();
    setStage(o.stage);
    setDraft(o.draft);
    setTask(o.task);
    // Only a new ask resets the screen; the rest is read fresh inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, browsing]);

  // The connector registry, for naming what a template works on. Idempotent
  // and cached in the store, so this costs one request per session at most.
  useEffect(() => {
    void actions.refreshCatalog();
  }, [actions]);

  /*
   * A connector connected from this screen -- the "Connect Attio" button opens
   * its sign-in in the drawer -- is given to the agent being made, if the job
   * names it. Only connectors that are NEW since the last look, so one the
   * person unticked on the full form is not ticked again behind their back.
   */
  const seen = useRef(new Set(state.connectors.map((c) => c.id)));
  useEffect(() => {
    const fresh = state.connectors.filter((c) => !seen.current.has(c.id));
    for (const c of state.connectors) seen.current.add(c.id);
    const from = draft?.from;
    if (!from || fresh.length === 0) return;
    const wanted = fresh.filter((c) => templateKinds(from).some((k) => sameService(c.kind, k))).map((c) => c.id);
    if (wanted.length > 0) setDraft((d) => (d ? { ...d, connectorIds: [...d.connectorIds, ...wanted] } : d));
  }, [state.connectors, draft?.from]);

  /*
   * The daemon refuses a duplicate name with a CONFLICT, and on a seeded
   * workspace the very first template most people open is already taken --
   * `Triage` is one of the three agents they can see in the rail. Catching it
   * here turns a failed button press into a rename.
   */
  const taken = useMemo(() => {
    const name = draft?.name.trim().toLowerCase() ?? '';
    if (!name) return false;
    return state.bots.some((b) => b.name.trim().toLowerCase() === name);
  }, [draft?.name, state.bots]);

  const create = async (firstTask?: string): Promise<void> => {
    if (!draft || busy || taken) return;
    setBusy(true);
    const bot = await makeAgent(actions, draft);
    const schedule = draft.from?.schedule;
    if (bot && schedule && draft.scheduleOn) await createTemplateRoutine(actions, bot, schedule);
    /*
     * The first task goes into the agent's own conversation, in the box, and
     * stops there: the person reads it and presses Send. `createBot` has
     * already opened the conversation; this puts the text in it.
     */
    if (bot && firstTask?.trim()) await actions.openBotWith(bot.id, firstTask.trim());
    setBusy(false);
    if (!bot) return;
    setDraft(null);
    setStage({ at: 'pick' });
  };

  /*
   * Simple mode, first agent: no "Meet {name}" form. Picking the job makes the
   * agent as the job drafts it, and the agent introduces itself in its own
   * conversation instead (components/ChatIntro.tsx) -- its name, what it can
   * do, the app it works best with, what it asks first, a task to try. The
   * schedule is offered there as a yes or no rather than made here.
   *
   * The intro is started BEFORE the conversation opens, so the conversation
   * never renders without it, and the first task is typed in the box
   * (`startJobAgent`). Every later "New agent" keeps the form.
   */
  const chat = state.simple && first;
  const [making, setMaking] = useState<string | null>(null);
  const startChat = async (job: StarterJob): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setMaking(job.id);
    await startJobAgent(actions, job);
    setMaking(null);
    setBusy(false);
  };

  const patch = (p: Partial<Draft>): void => setDraft((d) => (d ? { ...d, ...p } : d));
  const pickJob = (job: StarterJob): void => {
    setDraft(jobDraft(job, state.skills, state.connectors, names));
    setTask(job.firstTask);
    setStage({ at: 'ready', job });
  };
  const leaveForm = (back: Stage): void => {
    if (back.at === 'pick' || back.at === 'browse') setDraft(null);
    setStage(back);
  };

  const name = draft?.name.trim() || 'your agent';
  const head = ((): { title: string; lead: string } => {
    switch (stage.at) {
      case 'pick':
        return {
          title: 'What do you want help with?',
          lead: 'Pick one and you get an agent that already knows how to do it. You can change anything about it later, or start blank.',
        };
      case 'browse':
        return {
          title: 'Every written-up job',
          lead: 'Each one is a first draft of an agent: what it does, the skills it starts with, and what it asks you first. Rewrite as much as you like.',
        };
      case 'ready':
        return {
          title: `Meet ${name}`,
          lead: `${stage.job.blurb} Here is what it already knows, and what it always asks you first.`,
        };
      case 'task':
        return {
          title: `Give ${name} a first task`,
          lead: 'Try it on something real. You can edit this before it goes, and nothing runs until you press Send.',
        };
      case 'form':
        return {
          title: first ? 'Start with one agent' : 'New agent',
          lead: 'An agent is a name, a job, and how much rope you give it. Nothing here is a type it is stuck with — every field can be rewritten now, and again at any point afterwards.',
        };
    }
  })();

  // The chat path has one screen here; its other two steps happen in the conversation.
  const step = chat ? 0 : stage.at === 'pick' ? 1 : stage.at === 'ready' ? 2 : stage.at === 'task' ? 3 : 0;

  return (
    <div className="page page--reading">
      <header className={`page__head first__head${step > 0 ? ' first__head--guided' : ''}`}>
        {stage.at === 'pick' ? <LobstackMark size={56} className="first__mark" /> : null}
        {step > 0 ? <Steps at={step} /> : null}
        <h1 className="page__title first__title">{head.title}</h1>
        <p className="first__lead">{head.lead}</p>
      </header>

      <div className="page__body page__body--narrow first__body">
        {stage.at === 'pick' ? (
          <JobPicker
            onPick={(job) => (chat ? void startChat(job) : pickJob(job))}
            making={making}
            chat={chat}
            onBlank={() => {
              setDraft(BLANK);
              setStage({ at: 'form', back: { at: 'pick' } });
            }}
            onBrowse={() => setStage({ at: 'browse' })}
            onTeam={() => actions.setView({ kind: 'new_channel' })}
          />
        ) : stage.at === 'browse' ? (
          <Catalogue
            onPick={(t) => {
              setDraft(fromTemplate(t, state.skills, state.connectors));
              setStage({ at: 'form', back: { at: 'browse' } });
            }}
            onBack={() => setStage({ at: 'pick' })}
          />
        ) : !draft ? null : stage.at === 'ready' ? (
          <Ready
            job={stage.job}
            draft={draft}
            taken={taken}
            onPatch={patch}
            onNext={() => setStage({ at: 'task', job: stage.job })}
            onDetails={() => setStage({ at: 'form', back: stage })}
            onBack={() => leaveForm({ at: 'pick' })}
          />
        ) : stage.at === 'task' ? (
          <FirstTask
            name={name}
            task={task}
            busy={busy}
            onTask={setTask}
            onCreate={(withTask) => void create(withTask ? task : undefined)}
            onBack={() => setStage({ at: 'ready', job: stage.job })}
          />
        ) : (
          <Form
            draft={draft}
            taken={taken}
            busy={busy}
            onPatch={patch}
            onCreate={() => void create()}
            onBack={() => leaveForm(stage.back)}
          />
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The guided path                                                     */
/* ------------------------------------------------------------------ */

const STEP_NAMES = ['Choose a job', 'Your agent', 'First task'] as const;

/** Where you are in the three guided steps. Words, not dots: "2 of 3" says nothing about what 3 is. */
export function Steps({ at }: { at: number }): JSX.Element {
  return (
    <ol className="fsteps" aria-label="Steps">
      {STEP_NAMES.map((label, i) => (
        <li key={label} className={`fsteps__step${i + 1 === at ? ' is-on' : ''}${i + 1 < at ? ' is-done' : ''}`}>
          <span className="fsteps__n">{i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

/**
 * What do you want help with?
 *
 * WHY THIS NOW COMES FIRST
 *
 * The screen used to open on two paths -- "Describe it yourself" and "Start
 * from a written-up job" -- because a screen of cards had read as "these are
 * the only roles". That fixed the wrong-impression problem and left a newer
 * one: a person who has never seen an agent work does not know what to
 * describe, and the catalogue asks them to think in roles (Pipeline, Ledger)
 * rather than in the job they came with. A G2 reviewer called the app "a bit
 * technical for new users", and this is the first screen they meet.
 *
 * So it opens on the jobs, in a person's words, and the blank path stays on
 * the same screen -- named, one click, not behind anything -- as does the full
 * catalogue. Exported for the tests, as `Catalogue` is.
 */
export function JobPicker({
  onPick,
  onBlank,
  onBrowse,
  onTeam,
  chat = false,
  making = null,
}: {
  onPick: (job: StarterJob) => void;
  onBlank: () => void;
  onBrowse: () => void;
  /** "Set up a whole team": New channel's team cards. Absent, no card. */
  onTeam?: () => void;
  /** Simple mode's first agent: picking a job makes it, and it introduces itself. */
  chat?: boolean;
  /** The job being made into an agent right now, if any. */
  making?: string | null;
}): JSX.Element {
  return (
    <>
      <div className="jobs" aria-busy={making ? true : undefined}>
        {STARTER_JOBS.map((job) => (
          <button
            key={job.id}
            type="button"
            className={`job${making === job.id ? ' is-making' : ''}`}
            disabled={making !== null}
            onClick={() => onPick(job)}
          >
            <span className="job__ask">{job.ask}</span>
            <span className="job__blurb">{making === job.id ? 'Setting up your agent…' : job.blurb}</span>
          </button>
        ))}
      </div>

      {/*
        A whole team, one quiet card under the jobs (agent channels, step 9):
        someone setting up agents for sales or the books usually wants the
        set, not one. It goes to New channel's "Start from a team", which in
        Simple mode is the only way there -- the rail lists channels only once
        one exists (step 6), so this card is Simple's door to a team.
      */}
      {onTeam ? (
        <button type="button" className="job jobs__team" disabled={making !== null} onClick={onTeam}>
          <span className="job__ask">Set up a whole team</span>
          <span className="job__blurb">
            Sales, Finance, Support or Marketing: a few agents in one channel, with a lead who hands out the work.
          </span>
        </button>
      ) : null}

      <div className="row-gap jobs__other">
        <button type="button" className="btn" onClick={onBlank}>
          Start blank
        </button>
        <button type="button" className="btn btn--quiet" onClick={onBrowse}>
          See all {BOT_TEMPLATES.length} jobs
        </button>
      </div>

      <p className="first__note">
        {chat
          ? 'Pick one and your agent opens in its own conversation with a first task typed in. Click its name at the top to rename it; you can change anything about it, or delete it, at any time.'
          : 'Nothing is created until you say so, and everything about an agent can be changed afterwards — what it is told, what it has learned, and what it is allowed to touch.'}
      </p>
    </>
  );
}

/** The skills a draft starts with, by title: the ones here, then the ones it will add. */
function skillTitles(draft: Draft, skills: readonly Skill[]): string[] {
  const library = new Map(skillLibrary([]).map((e) => [e.slug, e.title]));
  return [
    ...draft.skillIds.map((id) => skills.find((s) => s.id === id)?.title).filter((t): t is string => Boolean(t)),
    ...draft.librarySlugs.map((slug) => library.get(slug) ?? slug),
  ];
}

/**
 * The agent a job makes, before it exists: its name, what it knows, the one
 * connector worth suggesting, and what it asks first. One button forward; the
 * whole form is one click away for anyone who wants it.
 */
export function Ready({
  job,
  draft,
  taken,
  onPatch,
  onNext,
  onDetails,
  onBack,
}: {
  job: StarterJob;
  draft: Draft;
  taken: boolean;
  onPatch: (p: Partial<Draft>) => void;
  onNext: () => void;
  onDetails: () => void;
  onBack: () => void;
}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const t = draft.from ?? jobTemplate(job);
  const named = draft.name.trim();
  const knows = skillTitles(draft, state.skills);
  // Somebody already doing this job: say so, rather than quietly offering "Ledger 2".
  const base = (job.name ?? t.name).trim().toLowerCase();
  const twin = state.bots.find((b) => !b.archived && b.name.trim().toLowerCase() === base);

  return (
    <>
      {twin ? (
        <section className="block first__twin" role="note">
          <p>
            <strong>{twin.name}</strong> already does this job.
          </p>
          <div className="row-gap">
            <button type="button" className="btn btn--sm" onClick={() => void actions.openBot(twin.id)}>
              Open {twin.name}
            </button>
            <span className="hint">Or carry on to make a second one.</span>
          </div>
        </section>
      ) : null}

      <section className="block">
        <div className="ready__who">
          <BotSigil id={t.id} name={draft.name} size={40} avatar={templateAvatar(t.id) ?? undefined} />
          <label className="stack ready__name">
            <span className="label">Its name</span>
            <input
              className={`field${taken ? ' is-bad' : ''}`}
              value={draft.name}
              onChange={(e) => onPatch({ name: e.target.value })}
            />
          </label>
        </div>
        {taken ? <span className="err">There is already an agent called {named}. Pick another name.</span> : null}
      </section>

      {knows.length > 0 ? (
        <section className="block">
          <h2 className="sect-title block__title">What it already knows</h2>
          <ul className="ready__list">
            {knows.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
          <p className="hint">Each skill is a written method it follows for that kind of work.</p>
        </section>
      ) : null}

      <Suggested job={job} name={named || 'It'} />

      {t.schedule ? (
        <section className="block">
          <h2 className="sect-title block__title">On its own</h2>
          <label className="check">
            <input type="checkbox" checked={draft.scheduleOn} onChange={(e) => onPatch({ scheduleOn: e.target.checked })} />
            <span className="check__label">
              {t.schedule.label}: {t.schedule.name}
            </span>
          </label>
          <p className="hint">
            When nobody is watching it only reads, and posts what it found to its own conversation. Turn it off here
            or later in Automations.
          </p>
        </section>
      ) : null}

      <Asks template={t} guided />

      {/* One footer, pinned to the bottom of the window: Back and Next were
          split between the top of the page and below the fold. */}
      <div className="row-gap first__foot">
        <button type="button" className="btn btn--tall" onClick={onBack}>
          Back
        </button>
        <button type="button" className="btn btn--primary btn--tall" disabled={!named || taken} onClick={onNext}>
          Next: its first task
        </button>
        <button type="button" className="btn btn--quiet btn--tall" onClick={onDetails}>
          Change the details
        </button>
      </div>
    </>
  );
}

/**
 * The one connector worth suggesting for a job, and never a requirement: the
 * first task works with nothing connected, by pasting.
 *
 * Renders nothing until the catalogue has loaded, so a slow `connector.catalog`
 * shows no bare registry key.
 */
function Suggested({ job, name }: { job: StarterJob; name: string }): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  if (!job.connector) {
    return (
      <section className="block">
        <h2 className="sect-title block__title">What it needs</h2>
        <p className="hint hint--strong">Nothing to connect. It searches and reads the web on its own.</p>
      </section>
    );
  }
  const kind = job.connector;
  const entry = offeredEntry(state.catalog, kind) ?? state.catalog.find((e) => e.kind === `${kind}-hosted`);
  if (!entry) return null;
  const connected = state.connectors.some((c) => sameService(c.kind, kind));
  return (
    <section className="block">
      <h2 className="sect-title block__title">Works best with {entry.label}</h2>
      {connected ? (
        <p className="hint hint--strong ready__connected">
          <Check size={12} /> {entry.label} is connected, and {name} will use it.
        </p>
      ) : entry.status === 'requested' ? (
        <p className="hint">
          Connecting {entry.label} isn’t available yet. Paste what it needs into the conversation instead.
        </p>
      ) : (
        <>
          <div className="row-gap ready__connect">
            <ConnectorTile kind={entry.kind} size={22} />
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => actions.setDrawer({ kind: 'connector_add', connectorKind: entry.kind })}
            >
              Connect {entry.label}
            </button>
          </div>
          <p className="hint">
            Optional. Without it, paste what it needs into the conversation — the first task works either way.
          </p>
        </>
      )}
    </section>
  );
}

/**
 * One task to try, written for the job and editable. It is put in the agent's
 * conversation, not sent: "it opens ready to send" is a promise the person can
 * check before anything runs. Exported for the tests.
 */
export function FirstTask({
  name,
  task,
  busy,
  onTask,
  onCreate,
  onBack,
}: {
  name: string;
  task: string;
  busy: boolean;
  onTask: (task: string) => void;
  onCreate: (withTask: boolean) => void;
  onBack: () => void;
}): JSX.Element {
  return (
    <>
      <div className="row-gap first__back">
        <button type="button" className="btn" onClick={onBack} disabled={busy}>
          Back
        </button>
      </div>

      <section className="block">
        <textarea
          className="field"
          rows={8}
          value={task}
          aria-label="First task"
          onChange={(e) => onTask(e.target.value)}
        />
        <p className="hint">
          Fill in the parts in [square brackets]. It opens in {name}’s conversation, ready to send.
        </p>
      </section>

      <div className="row-gap">
        <button
          type="button"
          className="btn btn--primary btn--tall"
          disabled={busy || !task.trim()}
          onClick={() => onCreate(true)}
        >
          {busy ? 'Creating…' : `Create ${name} and open this task`}
        </button>
        <button type="button" className="btn btn--tall" disabled={busy} onClick={() => onCreate(false)}>
          Create without a task
        </button>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The catalogue                                                       */
/* ------------------------------------------------------------------ */

/**
 * Grouped, because a flat dozen is a wall.
 *
 * The headings name kinds of work rather than kinds of bot, so somebody
 * scanning for their own problem can discard four groups without reading the
 * entries inside them.
 *
 * Exported for the tests and nothing else: this package has no jsdom, so a
 * screen reached by a click cannot be reached at all unless the component
 * behind it can be rendered on its own.
 */
export function Catalogue({
  onPick,
  onBack,
}: {
  onPick: (t: BotTemplate) => void;
  onBack: () => void;
}): JSX.Element {
  return (
    <>
      <div className="row-gap first__back">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        <span className="hint">Or describe your own instead — nothing here is required.</span>
      </div>

      {BOT_TEMPLATE_GROUPS.map((group) => {
        const inGroup = BOT_TEMPLATES.filter((t) => t.group === group.id);
        if (inGroup.length === 0) return null;
        return (
          <section className="block" key={group.id}>
            <h2 className="sect-title block__title">{group.title}</h2>
            <p className="hint block__lede">{group.blurb}</p>
            <div className="suggests">
              {inGroup.map((t) => (
                <button key={t.id} type="button" className="suggest" onClick={() => onPick(t)}>
                  <span className="suggest__avatar">
                    {/*
                     * Keyed on the TEMPLATE's id, not the bot's.
                     *
                     * With no id at all -- which is what this passed -- BotSigil
                     * renders its neutral placeholder, so all of these cards
                     * showed the same generic tile and the grid was a wall of
                     * identical marks. `t.id` is a stable string, `autoAvatar`
                     * is a pure function of one, so each template now has its
                     * own character and the grid can be scanned.
                     *
                     * It is NOT a preview of the bot's mark, and cannot be: a
                     * bot's mark comes from the bot's own id so that it survives
                     * a rename, and that id does not exist until the bot does.
                     * This identifies the template -- except a job template's,
                     * which IS the face its agent will wear (`templateAvatar`).
                     */}
                    <BotSigil id={t.id} name={t.name} size={26} avatar={templateAvatar(t.id) ?? undefined} />
                  </span>
                  <span className="suggest__name">{t.name}</span>
                  <span className="suggest__blurb">{t.blurb}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* The form                                                            */
/* ------------------------------------------------------------------ */

/**
 * Everything about the bot that is worth deciding before it exists.
 *
 * Exported for the tests, as `Catalogue` is, and for the same reason.
 *
 * The four sections are the same four the profile drawer shows, in the same
 * order and under the same words, because the create screen is the first
 * lesson in what a bot is made of and teaching a different vocabulary here
 * costs the user the lesson.
 */
export function Form({
  draft,
  taken,
  busy,
  onPatch,
  onCreate,
  onBack,
}: {
  draft: Draft;
  taken: boolean;
  busy: boolean;
  onPatch: (p: Partial<Draft>) => void;
  onCreate: () => void;
  onBack: () => void;
}): JSX.Element {
  const state = useAppState();
  const named = draft.name.trim();

  return (
    <>
      <div className="row-gap first__back">
        <button type="button" className="btn" onClick={onBack} disabled={busy}>
          Back
        </button>
        <span className="hint">
          {draft.from
            ? `Starting from “${draft.from.name}”. Rewrite as much of it as you like.`
            : 'Starting from nothing.'}
        </span>
      </div>

      <section className="block">
        <h2 className="sect-title block__title">Who it is</h2>
        <label className="stack">
          <span className="label">Name</span>
          <input
            className={`field${taken ? ' is-bad' : ''}`}
            value={draft.name}
            autoFocus
            placeholder="Iris"
            onChange={(e) => onPatch({ name: e.target.value })}
          />
        </label>
        {taken ? (
          <span className="err">There is already an agent called {named}. Pick another name.</span>
        ) : null}
        <label className="stack">
          <span className="label">Role</span>
          <input
            className="field"
            value={draft.role}
            placeholder="handles inbound support triage"
            onChange={(e) => onPatch({ role: e.target.value })}
          />
        </label>
        <p className="hint">
          One line, in your words. It is shown beside the agent everywhere, and the agent is told it
          too — so it is a job description rather than a label.
        </p>
      </section>

      {/*
        The same field the profile calls "standing instructions", named the
        same way and doing the same thing, so moving between the two screens
        does not feel like learning a second concept.
      */}
      <section className="block">
        <h2 className="sect-title block__title">What it should do</h2>
        <textarea
          className="field"
          rows={10}
          value={draft.systemPrompt}
          placeholder={
            'What this agent does, what it should not do, and when it should come back to you ' +
            'rather than decide on its own.'
          }
          onChange={(e) => onPatch({ systemPrompt: e.target.value })}
        />
        <p className="hint">
          Read at the start of every conversation. You can keep working on it afterwards, and add
          skills and notes to it, from the agent’s own profile.
        </p>
      </section>

      {state.skills.length > 0 || draft.librarySlugs.length > 0 ? (
        <section className="block">
          <h2 className="sect-title block__title">Skills it starts with</h2>
          <LibrarySkills draft={draft} onPatch={onPatch} />
          <div className="checks">
            {state.skills.map((sk) => (
              <label key={sk.id} className="check">
                <input
                  type="checkbox"
                  checked={draft.skillIds.includes(sk.id)}
                  onChange={(e) =>
                    onPatch({
                      skillIds: e.target.checked
                        ? [...draft.skillIds, sk.id]
                        : draft.skillIds.filter((id) => id !== sk.id),
                    })
                  }
                />
                <span className="check__label" title={sk.description || undefined}>
                  {sk.title}
                </span>
              </label>
            ))}
          </div>
          <p className="hint">
            A skill is a written procedure for one kind of work. Each carries its own “when to use
            this”, so the agent follows the matching one and ignores the rest.
          </p>
        </section>
      ) : null}

      <section className="block">
        <h2 className="sect-title block__title">How much rope</h2>
        <div className="radios" role="radiogroup" aria-label="Approval policy">
          {APPROVAL_POLICIES.map((p) => (
            <label key={p.value} className={`radio${draft.approvalPolicy === p.value ? ' is-on' : ''}`}>
              <input
                type="radio"
                name="new-bot-policy"
                checked={draft.approvalPolicy === p.value}
                onChange={() => onPatch({ approvalPolicy: p.value })}
              />
              <span className="radio__main">
                <span className="radio__label">{p.label}</span>
                <span className="radio__blurb">{p.blurb}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      {draft.from ? <Reach template={draft.from} draft={draft} onPatch={onPatch} /> : null}
      {draft.from ? <Runs template={draft.from} draft={draft} onPatch={onPatch} /> : null}
      {draft.from ? <Asks template={draft.from} /> : null}
      {draft.from?.labs ? <LabsNeed need={draft.from.labs} on={state.workspace?.labsPayments === true} /> : null}

      <div className="row-gap">
        <button
          type="button"
          className="btn btn--primary btn--tall"
          disabled={busy || !named || taken}
          onClick={onCreate}
        >
          {busy ? 'Creating…' : named ? `Create ${named}` : 'Create'}
        </button>
        <button type="button" className="btn btn--tall" disabled={busy} onClick={onBack}>
          Cancel
        </button>
      </div>
    </>
  );
}

/**
 * A job that only works with a Labs feature says how to turn it on, before
 * the button: an x402 Payments Agent with no wallet answers every request
 * with "I have no wallet", which reads as a broken template.
 */
export function LabsNeed({ need, on }: { need: 'payments'; on: boolean }): JSX.Element {
  return (
    <section className="block">
      <h2 className="sect-title block__title">Before it can pay</h2>
      <p className="hint hint--strong">
        {need === 'payments' && on
          ? 'Agent Payments is on. Once the agent exists, open its profile, go to Wallet and create its wallet, then fund it from the testnet faucets shown there and set its spending rules. Test money only, on Monad testnet.'
          : 'This job pays for things, which needs Agent Payments: turn it on in Settings › Advanced › Early features. Then open the agent’s profile, go to Wallet and create its wallet, fund it from the testnet faucets shown there and set its spending rules. Test money only, on Monad testnet.'}
      </p>
    </section>
  );
}

/**
 * The template's skills this workspace does not have, ticked: they are added
 * from the library when the agent is created. Unticking one drops it.
 */
function LibrarySkills({ draft, onPatch }: { draft: Draft; onPatch: (p: Partial<Draft>) => void }): JSX.Element | null {
  const wanted = draft.from?.skillSlugs.filter((slug) => starterSkill(slug) !== undefined) ?? [];
  const state = useAppState();
  const missing = wanted.filter((slug) => !state.skills.some((s) => s.slug === slug));
  if (missing.length === 0) return null;
  const titles = new Map(skillLibrary([]).map((e) => [e.slug, e.title]));
  return (
    <div className="checks">
      {missing.map((slug) => (
        <label key={slug} className="check">
          <input
            type="checkbox"
            checked={draft.librarySlugs.includes(slug)}
            onChange={(e) =>
              onPatch({
                librarySlugs: e.target.checked
                  ? [...draft.librarySlugs, slug]
                  : draft.librarySlugs.filter((s) => s !== slug),
              })
            }
          />
          <span className="check__label">
            {titles.get(slug) ?? slug} <span className="hint">· added from the library</span>
          </span>
        </label>
      ))}
    </div>
  );
}

/**
 * What the job works on: each connector it names, needed first, and for each
 * one whether it is connected (ticked, and given to the agent), can be
 * connected now, or is still waiting on someone.
 *
 * This used to be a warning and nothing else -- "tick the ones it should reach
 * in its profile once it exists" -- so every agent made from a template started
 * reaching nothing, even with all its tools connected. Now the connected ones
 * are attached at creation, and a missing one is one click from its sign-in.
 *
 * Renders nothing until the catalogue has loaded, so a slow or failed
 * `connector.catalog` shows no list of bare registry keys.
 */
function Reach({
  template,
  draft,
  onPatch,
}: {
  template: BotTemplate;
  draft: Draft;
  onPatch: (p: Partial<Draft>) => void;
}): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();

  const rows = useMemo(
    () =>
      templateKinds(template)
        .map((kind) => ({ kind, needed: template.connectorKinds.includes(kind), entry: offeredEntry(state.catalog, kind) }))
        .filter((r): r is { kind: string; needed: boolean; entry: ConnectorCatalogEntry } => r.entry !== undefined),
    [template, state.catalog],
  );
  if (rows.length === 0) return null;

  const connectedFor = (kind: string): Connector[] => state.connectors.filter((c) => sameService(c.kind, kind));
  const neededMissing = rows.filter((r) => r.needed && connectedFor(r.kind).length === 0);
  const toggle = (id: Id, on: boolean): void =>
    onPatch({ connectorIds: on ? [...draft.connectorIds, id] : draft.connectorIds.filter((x) => x !== id) });

  return (
    <section className="block">
      <h2 className="sect-title block__title">What it works on</h2>
      <ul className="reach">
        {rows.map(({ kind, needed, entry }) => {
          const connected = connectedFor(kind);
          return (
            <li key={kind} className="reach__row">
              <span className="reach__name">
                {entry.label}
                <span className="hint"> · {needed ? 'needed' : 'helps'}</span>
              </span>
              {connected.length > 0 ? (
                connected.map((c) => (
                  <label key={c.id} className="check">
                    <input
                      type="checkbox"
                      checked={draft.connectorIds.includes(c.id)}
                      onChange={(e) => toggle(c.id, e.target.checked)}
                    />
                    <span className="check__label">{c.label || entry.label}</span>
                  </label>
                ))
              ) : entry.status === 'requested' ? (
                <span className="chip">{entry.blocker ? CONNECTOR_BLOCKER_LABELS[entry.blocker] : 'coming'}</span>
              ) : (
                <button
                  type="button"
                  className="btn btn--quiet"
                  onClick={() => actions.setDrawer({ kind: 'connector_add', connectorKind: entry.kind })}
                >
                  Connect
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="hint hint--strong">
        {neededMissing.length > 0
          ? `${neededMissing.map((r) => r.entry.label).join(' and ')} ${neededMissing.length === 1 ? 'is' : 'are'} not connected yet. ` +
            'The agent will be able to think and write, but not reach what it needs until you connect it.'
          : 'Ticked ones are given to the agent when you create it. You can change them later in its profile.'}
      </p>
    </section>
  );
}

/** When it runs by itself: the template's schedule as one box, and what else starts it. */
function Runs({
  template,
  draft,
  onPatch,
}: {
  template: BotTemplate;
  draft: Draft;
  onPatch: (p: Partial<Draft>) => void;
}): JSX.Element | null {
  if (!template.schedule && !template.startsOn) return null;
  return (
    <section className="block">
      <h2 className="sect-title block__title">When it runs</h2>
      {template.schedule ? (
        <>
          <label className="check">
            <input type="checkbox" checked={draft.scheduleOn} onChange={(e) => onPatch({ scheduleOn: e.target.checked })} />
            <span className="check__label">
              {template.schedule.label}: {template.schedule.name}
            </span>
          </label>
          <p className="hint">
            On a schedule nobody is watching, so it only reads and posts what it found to its own thread, whatever
            you set above: anything it would send or change is left for you to do when you are there. Change the
            time or turn it off in Schedules.
          </p>
        </>
      ) : null}
      {template.startsOn ? <p className="hint">Also starts from: {template.startsOn}.</p> : null}
    </section>
  );
}

/** What it always stops and asks about, for this job in particular. */
function Asks({ template, guided = false }: { template: BotTemplate; guided?: boolean }): JSX.Element {
  return (
    <section className="block">
      <h2 className="sect-title block__title">What it asks you first</h2>
      <p className="hint">
        {guided
          ? 'Publishing in public and moving money always ask, however much rope you give it later.'
          : 'With the setting above. Publishing in public and moving money ask on every setting, even Never ask.'}
      </p>
      <ul className="asks">
        {template.alwaysAsks.map((line) => (
          <li key={line} className="hint hint--strong">
            {line}
          </li>
        ))}
      </ul>
    </section>
  );
}
