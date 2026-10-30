/**
 * Fixture answers for the canvas update's auto part: routines and workflows as
 * recipes, their history, a workflow run that moves while you watch, and a
 * dry run with the changes it would have made. Return undefined for a method
 * this part does not answer; the fixture client falls through to its own
 * switch.
 *
 * The routines live in the fixture client's own list (`bindFixtureRoutines`
 * hands it over), so `routine.update` and a bootstrap see the same rows.
 */
import { CHANNEL_TEAM_DEFAULTS } from '@harness/core';
import type {
  AutomationRun,
  Channel,
  Job,
  MethodParams,
  MethodResults,
  Routine,
  Run,
  ToolCall,
  WorkflowRun,
  WorkflowStep,
  WorkflowStepState,
} from '@harness/core';
import { nextRun } from '../../lib/cron.js';
import type { CanvasFixtureContext } from './canvas.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const loaded = Date.now();
const iso = (msAgo: number): string => new Date(loaded - msAgo).toISOString();
/** When a schedule next fires, as the daemon would have worked it out. */
const next = (cron: string): string | null => nextRun(cron, new Date(loaded))?.toISOString() ?? null;

/* ------------------------------------------------------------------ */
/* The workspace's share: a channel and two routines                   */
/* ------------------------------------------------------------------ */

export const AUTO_CHANNELS: Channel[] = [
  {
    id: 'ch_sales',
    workspaceId: 'default',
    kind: 'channel',
    name: '#sales',
    ...CHANNEL_TEAM_DEFAULTS,
    memberBotIds: ['bot_triage', 'bot_ledger'],
    archived: false,
    createdAt: iso(30 * DAY),
  },
];

const LEAD_STEPS: WorkflowStep[] = [
  {
    id: 'stp_research',
    title: 'Research leads',
    instructionMd:
      'Find the companies that visited the pricing page this week. Look each one up: what they do, how many people, and who runs sales.',
    botId: null,
    toolAllowlist: ['web/search', 'web/fetch', 'analytics/visits'],
    approval: null,
    onlyIf: null,
    forEach: null,
  },
  {
    id: 'stp_table',
    title: 'Add to Leads table',
    instructionMd: 'Add each company as a row in Leads with Status set to New. Skip any already there.',
    botId: 'bot_ledger',
    toolAllowlist: null,
    approval: null,
    onlyIf: 'the research found at least one company with 50 or more people',
    forEach: null,
  },
  {
    id: 'stp_draft',
    title: 'Draft emails',
    instructionMd: 'Draft a short first email from Sam to the head of sales. Leave it in Gmail drafts; do not send it.',
    botId: null,
    toolAllowlist: ['gmail/create_draft'],
    approval: 'ask_always',
    onlyIf: null,
    forEach: 'each row of Leads where Status is New',
  },
  {
    id: 'stp_post',
    title: 'Post summary to #sales',
    instructionMd: 'Post a summary in #sales: how many leads, one line on each, and the drafts waiting for Sam.',
    botId: null,
    toolAllowlist: null,
    approval: null,
    onlyIf: null,
    forEach: null,
  },
];

export const AUTO_ROUTINES: Routine[] = [
  {
    id: 'rtn_standup',
    botId: 'bot_repo',
    name: 'Daily standup notes',
    instructionMd:
      'Read what merged in api-gateway since yesterday and what is still open for review. Write the standup in three short parts: shipped, in review, stuck. Name the pull requests.',
    toolAllowlist: ['github/list_pull_requests', 'github/get_pull_request'],
    sourceThreadId: null,
    scheduleCron: '45 8 * * *',
    timezone: null,
    postChannelId: 'ch_eng',
    enabled: true,
    lastRunAt: iso(22 * HOUR),
    nextRunAt: next('45 8 * * *'),
    createdAt: iso(14 * DAY),
    catchUp: 'skip',
    steps: null,
  },
  {
    id: 'rtn_leads',
    botId: 'bot_triage',
    name: 'Weekly lead run',
    instructionMd: 'Turn this week’s pricing-page visitors into leads, drafts and a summary for the sales channel.',
    toolAllowlist: [],
    sourceThreadId: null,
    scheduleCron: '0 8 * * 1',
    timezone: null,
    postChannelId: 'ch_sales',
    enabled: true,
    lastRunAt: iso(3 * MIN),
    nextRunAt: next('0 8 * * 1'),
    createdAt: iso(10 * DAY),
    catchUp: 'once',
    steps: LEAD_STEPS,
  },
];

/** The fixture client's routine list, so updates and bootstraps agree. */
let routines: Routine[] = AUTO_ROUTINES;
export function bindFixtureRoutines(list: Routine[]): void {
  routines = list;
}
const routineOf = (id: string): Routine | undefined => routines.find((r) => r.id === id);

/* ------------------------------------------------------------------ */
/* Workflow runs                                                       */
/* ------------------------------------------------------------------ */

const blank = (stepId: string): WorkflowStepState => ({
  stepId,
  status: 'waiting',
  runId: null,
  summary: null,
  costUsd: 0,
  startedAt: null,
  endedAt: null,
  pendingApprovals: 0,
});

/** What each step of the lead workflow says when it is done. */
const RESULTS: Record<string, { summary: string; dry: string; cost: number; ms: number }> = {
  stp_research: { summary: 'Found 5 companies; 3 have more than 50 people.', dry: 'Found 5 companies; 3 have more than 50 people.', cost: 0.0412, ms: 74_000 },
  stp_table: { summary: 'Added 3 rows to Leads: Northwind, Fabrikam, Tailspin.', dry: 'Would add 3 rows to Leads.', cost: 0.0068, ms: 12_000 },
  stp_draft: { summary: 'Drafted 3 emails in Gmail drafts.', dry: 'Would draft 3 emails.', cost: 0.0231, ms: 41_000 },
  stp_post: { summary: 'Posted the summary in #sales.', dry: 'Would post a summary in #sales.', cost: 0.0034, ms: 6_000 },
};

const SIMULATED: Record<string, Array<{ server: string; tool: string; said: string }>> = {
  stp_research: [],
  stp_table: [
    { server: 'tables', tool: 'add_row', said: 'Add Northwind Traders to Leads (142 people, Status New)' },
    { server: 'tables', tool: 'add_row', said: 'Add Fabrikam to Leads (88 people, Status New)' },
    { server: 'tables', tool: 'add_row', said: 'Add Tailspin Toys to Leads (61 people, Status New)' },
  ],
  stp_draft: [
    { server: 'gmail', tool: 'create_draft', said: 'Draft “Quick question about your pricing visit” to dana@northwind.example' },
    { server: 'gmail', tool: 'create_draft', said: 'Draft “Saw Fabrikam on our pricing page” to lee@fabrikam.example' },
    { server: 'gmail', tool: 'create_draft', said: 'Draft “Tailspin and Lobstack” to ari@tailspin.example' },
  ],
  stp_post: [{ server: 'builtin', tool: 'post_message', said: 'Post a 4-line summary in #sales' }],
};

function doneState(stepId: string, endedAgo: number, runId: string, dry = false): WorkflowStepState {
  const r = RESULTS[stepId]!;
  return {
    stepId,
    status: 'done',
    runId,
    summary: dry ? r.dry : r.summary,
    costUsd: r.cost,
    startedAt: iso(endedAgo + r.ms),
    endedAt: iso(endedAgo),
    pendingApprovals: 0,
  };
}

const workflows = new Map<string, WorkflowRun>();

function seed(): void {
  // Running now: research done, the table step under way.
  workflows.set('wf_live', {
    id: 'wf_live',
    routineId: 'rtn_leads',
    threadId: 'th_triage_morning',
    status: 'running',
    dryRun: false,
    steps: LEAD_STEPS,
    state: [
      doneState('stp_research', 40_000, 'run_wfl_1'),
      { ...blank('stp_table'), status: 'running', runId: 'run_wfl_2', startedAt: iso(38_000) },
      blank('stp_draft'),
      blank('stp_post'),
    ],
    startedAt: iso(116_000),
    endedAt: null,
  });
  // Yesterday's dry run: every step done, nothing changed.
  workflows.set('wf_dry', {
    id: 'wf_dry',
    routineId: 'rtn_leads',
    threadId: 'th_triage_morning',
    status: 'done',
    dryRun: true,
    steps: LEAD_STEPS,
    state: [
      doneState('stp_research', 26 * HOUR - 60_000, 'run_wfd_1', true),
      doneState('stp_table', 26 * HOUR - 74_000, 'run_wfd_2', true),
      doneState('stp_draft', 26 * HOUR - 116_000, 'run_wfd_3', true),
      doneState('stp_post', 26 * HOUR - 122_000, 'run_wfd_4', true),
    ],
    startedAt: iso(26 * HOUR),
    endedAt: iso(26 * HOUR - 122_000),
  });
  // Last week's: the table step could not reach Leads.
  workflows.set('wf_failed', {
    id: 'wf_failed',
    routineId: 'rtn_leads',
    threadId: 'th_triage_morning',
    status: 'failed',
    dryRun: false,
    steps: LEAD_STEPS,
    state: [
      doneState('stp_research', 7 * DAY - 60_000, 'run_wff_1'),
      {
        ...blank('stp_table'),
        status: 'failed',
        runId: 'run_wff_2',
        summary: 'The Leads table was renamed to Pipeline, so there was nowhere to add the rows.',
        costUsd: 0.0021,
        startedAt: iso(7 * DAY - 61_000),
        endedAt: iso(7 * DAY - 66_000),
      },
      blank('stp_draft'),
      blank('stp_post'),
    ],
    startedAt: iso(7 * DAY),
    endedAt: iso(7 * DAY - 66_000),
  });
}
seed();

/**
 * Move a running workflow along, step by step, emitting `workflow.updated`
 * the way the daemon does. A step marked to ask always stops on an approval
 * and stays there: the fixture has no one to approve it.
 */
function animate(ctx: CanvasFixtureContext, id: string, gap = 3200): void {
  const tick = (): void => {
    const run = workflows.get(id);
    if (!run || run.status !== 'running') return;
    const at = run.state.findIndex((s) => s.status === 'running');
    const now = new Date().toISOString();
    const state = run.state.map((s) => ({ ...s }));
    if (at < 0) {
      const next = state.findIndex((s) => s.status === 'waiting');
      if (next < 0) return;
      state[next] = { ...state[next]!, status: 'running', runId: `run_${id}_${next + 1}`, startedAt: now };
    } else {
      const cur = state[at]!;
      const step = run.steps.find((s) => s.id === cur.stepId)!;
      if (step.approval === 'ask_always' && !run.dryRun && cur.pendingApprovals === 0) {
        state[at] = { ...cur, pendingApprovals: 1 };
        publish(ctx, { ...run, state });
        return; // waits for a person, as a real one would
      }
      const r = RESULTS[cur.stepId] ?? { summary: 'Done.', dry: 'Done; nothing changed.', cost: 0.002, ms: 4000 };
      state[at] = { ...cur, status: 'done', summary: run.dryRun ? r.dry : r.summary, costUsd: r.cost, endedAt: now, pendingApprovals: 0 };
      const next = state.findIndex((s) => s.status === 'waiting');
      if (next >= 0) state[next] = { ...state[next]!, status: 'running', runId: `run_${id}_${next + 1}`, startedAt: now };
    }
    const finished = state.every((s) => s.status === 'done' || s.status === 'skipped');
    publish(ctx, { ...run, state, status: finished ? 'done' : 'running', endedAt: finished ? now : null });
    if (!finished) ctx.later(gap, tick);
  };
  ctx.later(gap, tick);
}

function publish(ctx: CanvasFixtureContext, run: WorkflowRun): void {
  workflows.set(run.id, run);
  ctx.emit('workflow.updated', { run });
}

let seq = 0;
const animating = new Set<string>();

function startWorkflow(ctx: CanvasFixtureContext, routine: Routine, dryRun: boolean, from?: { run: WorkflowRun; stepId: string }): WorkflowRun {
  seq += 1;
  const id = `wf_new_${seq}`;
  const steps = from ? from.run.steps : (routine.steps ?? []);
  const fromAt = from ? steps.findIndex((s) => s.id === from.stepId) : 0;
  const now = new Date().toISOString();
  const run: WorkflowRun = {
    id,
    routineId: routine.id,
    threadId: 'th_triage_morning',
    status: 'running',
    dryRun,
    steps,
    // A resume keeps what the steps before it produced.
    state: steps.map((s, i) =>
      i < fromAt && from
        ? { ...(from.run.state.find((x) => x.stepId === s.id) ?? blank(s.id)) }
        : i === fromAt
          ? { ...blank(s.id), status: 'running', runId: `run_${id}_${i + 1}`, startedAt: now }
          : blank(s.id),
    ),
    startedAt: now,
    endedAt: null,
  };
  workflows.set(id, run);
  animate(ctx, id, dryRun ? 1800 : 3200);
  return run;
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

const row = (over: Partial<AutomationRun> & Pick<AutomationRun, 'startedAt'>): AutomationRun => ({
  runId: null,
  threadId: 'th_triage_morning',
  status: 'done',
  outcome: null,
  endedAt: null,
  costUsd: 0,
  summary: null,
  dryRun: false,
  workflowRunId: null,
  test: false,
  ...over,
});

function stepRows(wf: WorkflowRun): AutomationRun[] {
  return wf.state
    .filter((s) => s.runId)
    .map((s) =>
      row({
        runId: s.runId,
        threadId: wf.threadId,
        status: s.status === 'running' ? (s.pendingApprovals ? 'awaiting_approval' : 'running') : s.status === 'done' ? 'done' : s.status === 'failed' ? 'failed' : 'cancelled',
        startedAt: s.startedAt ?? wf.startedAt,
        endedAt: s.endedAt,
        costUsd: s.costUsd,
        summary: s.summary,
        dryRun: wf.dryRun,
        workflowRunId: wf.id,
      }),
    );
}

function routineRuns(routineId: string): AutomationRun[] {
  const own = [...workflows.values()].filter((w) => w.routineId === routineId).flatMap(stepRows);
  if (routineId === 'rtn_leads') return own;
  // A one-step routine: eight runs, a little of everything.
  const summary = routineId === 'rtn_standup' ? 'Shipped 4 pull requests; 2 in review; nothing stuck.' : 'Sorted 23 emails: 4 bugs filed, 9 answered, 2 escalated.';
  return [
    ...own,
    row({ runId: 'run_triage', startedAt: iso(9 * MIN + 84_000), endedAt: iso(9 * MIN), costUsd: 0.0186, summary }),
    row({ runId: 'run_triage', startedAt: iso(26 * MIN), endedAt: iso(25 * MIN), costUsd: 0.0041, summary: 'Would have filed 2 issues and sent 3 replies.', dryRun: true }),
    row({ runId: 'run_triage', startedAt: iso(1 * DAY + 3 * MIN), endedAt: iso(1 * DAY), costUsd: 0.0201, summary }),
    row({ runId: 'run_triage', status: 'failed', startedAt: iso(2 * DAY + 40_000), endedAt: iso(2 * DAY), costUsd: 0.0012, summary: 'Gmail refused the sign-in; the token had expired.' }),
    row({ runId: 'run_triage', startedAt: iso(3 * DAY + 95_000), endedAt: iso(3 * DAY), costUsd: 0.0174, summary }),
    row({ runId: null, threadId: null, status: null, outcome: 'skipped', startedAt: iso(4 * DAY), summary: 'Missed while the computer was asleep, and skipped.' }),
    row({ runId: 'run_triage', status: 'cancelled', startedAt: iso(5 * DAY + 20_000), endedAt: iso(5 * DAY), costUsd: 0.0009, summary: 'Stopped by you.' }),
    row({ runId: 'run_triage', startedAt: iso(6 * DAY + 70_000), endedAt: iso(6 * DAY), costUsd: 0.0166, summary, test: true }),
  ];
}

function triggerRuns(): AutomationRun[] {
  return [
    row({ runId: 'run_ledger', threadId: 'th_ledger_payout', outcome: 'ran', startedAt: iso(14 * MIN + 31_000), endedAt: iso(14 * MIN), costUsd: 0.0093, summary: 'Usage passed 80% of the monthly limit on the Acme key. Nobody needs to act yet.' }),
    row({ runId: null, threadId: null, status: null, outcome: 'filtered', startedAt: iso(52 * MIN), summary: 'Did not pass the filter: key.created is not a usage event.' }),
    row({ runId: 'run_ledger', threadId: 'th_ledger_payout', outcome: 'ran', startedAt: iso(2 * HOUR), endedAt: iso(2 * HOUR - 18_000), costUsd: 0.0031, summary: 'Would have posted a two-line alert in #ops.', dryRun: true, test: true }),
    row({ runId: null, threadId: null, status: null, outcome: 'signature', startedAt: iso(3 * HOUR), summary: 'Refused: the signature did not match the secret.' }),
    row({ runId: 'run_ledger', threadId: 'th_ledger_payout', outcome: 'ran', status: 'failed', startedAt: iso(9 * HOUR), endedAt: iso(9 * HOUR - 5_000), costUsd: 0.0011, summary: 'The Console did not answer in time.' }),
    row({ runId: 'run_ledger', threadId: 'th_ledger_payout', outcome: 'ran', startedAt: iso(1 * DAY), endedAt: iso(1 * DAY - 27_000), costUsd: 0.0088, summary: 'Spend crossed $40 today, mostly the nightly eval job.' }),
    row({ runId: null, threadId: null, status: null, outcome: 'daily', startedAt: iso(2 * DAY), summary: 'Over the daily limit, so it was skipped.' }),
    row({ runId: 'run_ledger', threadId: 'th_ledger_payout', outcome: 'ran', startedAt: iso(6 * DAY), endedAt: iso(6 * DAY - 22_000), costUsd: 0.0079, summary: 'A test event arrived and was read.', test: true }),
  ];
}

/* ------------------------------------------------------------------ */
/* A step run, for run.get                                             */
/* ------------------------------------------------------------------ */

function stepRun(runId: string): MethodResults['run.get'] | undefined {
  const wf = [...workflows.values()].find((w) => w.state.some((s) => s.runId === runId));
  if (!wf) return undefined;
  const st = wf.state.find((s) => s.runId === runId)!;
  const run: Run = {
    id: runId,
    messageId: `msg_${runId}`,
    threadId: wf.threadId,
    botId: wf.steps.find((s) => s.id === st.stepId)?.botId ?? routineOf(wf.routineId)?.botId ?? 'bot_triage',
    status: st.status === 'done' ? 'done' : st.status === 'failed' ? 'failed' : 'running',
    prompt: '',
    error: st.status === 'failed' ? st.summary : null,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    costUsd: st.costUsd,
    startedAt: st.startedAt ?? wf.startedAt,
    endedAt: st.endedAt,
    routineId: wf.routineId,
    initiator: 'routine',
    dryRun: wf.dryRun,
    workflowRunId: wf.id,
  };
  const toolCalls: ToolCall[] = wf.dryRun
    ? (SIMULATED[st.stepId] ?? []).map((c, i) => ({
        id: `${runId}_tc${i}`,
        stepId: `${runId}_s`,
        runId,
        server: c.server,
        tool: c.tool,
        argsJson: '{}',
        resultJson: JSON.stringify({ wouldHave: c.said }),
        isReadOnly: false,
        ok: true,
        injection: null,
        createdAt: run.startedAt,
        simulated: true,
      }))
    : [];
  return { run, steps: [], toolCalls };
}

/* ------------------------------------------------------------------ */
/* The answers                                                         */
/* ------------------------------------------------------------------ */

let jobs: Job[] = [];
/** The fixture's delegated jobs, for `workflow.fromJob`. */
export function bindFixtureJobs(list: Job[]): void {
  jobs = list;
}

export function canvasAutoFixture(method: string, params: Record<string, unknown>, ctx: CanvasFixtureContext): unknown {
  switch (method) {
    case 'routine.runs':
      return routineRuns(String(params['routineId'])).slice(0, Number(params['limit'] ?? 50));
    case 'trigger.runs':
      return triggerRuns().slice(0, Number(params['limit'] ?? 50));
    case 'workflow.list': {
      const id = String(params['routineId']);
      return [...workflows.values()].filter((w) => w.routineId === id).sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    }
    case 'workflow.get': {
      const id = String(params['workflowRunId']);
      const run = workflows.get(id);
      if (!run) throw new Error('That workflow run is not here any more.');
      // The live one starts moving the first time somebody looks at it.
      if (run.status === 'running' && !animating.has(id)) {
        animating.add(id);
        animate(ctx, id);
      }
      return run;
    }
    case 'workflow.resume': {
      const q = params as MethodParams['workflow.resume'];
      const from = workflows.get(q.workflowRunId);
      const routine = from ? routineOf(from.routineId) : undefined;
      if (!from || !routine) throw new Error('That workflow run is not here any more.');
      const run = startWorkflow(ctx, routine, from.dryRun, { run: from, stepId: q.fromStepId });
      animating.add(run.id);
      return run;
    }
    case 'workflow.cancel': {
      const run = workflows.get(String(params['workflowRunId']));
      if (!run) throw new Error('That workflow run is not here any more.');
      const now = new Date().toISOString();
      const next: WorkflowRun = {
        ...run,
        status: 'cancelled',
        endedAt: now,
        state: run.state.map((s) => (s.status === 'running' ? { ...s, status: 'cancelled', endedAt: now, pendingApprovals: 0 } : s)),
      };
      publish(ctx, next);
      return next;
    }
    case 'workflow.fromJob': {
      const q = params as MethodParams['workflow.fromJob'];
      const job = jobs.find((j) => j.id === q.jobId);
      if (!job?.plan) throw new Error('That job has no plan to save.');
      seq += 1;
      const routine: Routine = {
        id: `rtn_job_${seq}`,
        botId: job.ownerBotId,
        name: q.name,
        instructionMd: job.brief,
        toolAllowlist: [],
        sourceThreadId: job.threadId,
        scheduleCron: null,
        timezone: null,
        postChannelId: null,
        enabled: false,
        lastRunAt: null,
        nextRunAt: null,
        createdAt: new Date().toISOString(),
        catchUp: 'ask',
        steps: job.plan.steps.map((s, i) => ({
          id: `stp_job_${seq}_${i + 1}`,
          title: '',
          instructionMd: s.text,
          botId: null,
          toolAllowlist: null,
          approval: null,
          onlyIf: null,
          forEach: null,
        })),
      };
      routines.push(routine);
      ctx.emit('routine.updated', { routine });
      return routine;
    }
    case 'routine.run': {
      const q = params as MethodParams['routine.run'];
      const routine = routineOf(q.routineId);
      if (!routine) return undefined;
      routine.lastRunAt = new Date().toISOString();
      ctx.emit('routine.updated', { routine });
      if (routine.steps && routine.steps.length > 0) {
        const run = startWorkflow(ctx, routine, q.dryRun === true);
        animating.add(run.id);
        return { runId: run.state[0]?.runId ?? 'run_triage', workflowRunId: run.id };
      }
      return { runId: 'run_triage', workflowRunId: null };
    }
    case 'trigger.test': {
      const q = params as MethodParams['trigger.test'];
      return {
        outcome: 'ran',
        runId: 'run_ledger',
        threadId: 'th_ledger_payout',
        message: q.dryRun
          ? 'Started a dry run with a sample event. It reads for real and changes nothing.'
          : 'Fired once with a sample event.',
      } satisfies MethodResults['trigger.test'];
    }
    case 'run.get':
      return stepRun(String(params['runId']));
    default:
      return undefined;
  }
}
