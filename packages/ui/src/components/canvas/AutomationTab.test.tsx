import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AutomationRun, Job, WorkflowRun } from '@harness/core';
import { Actions, RuntimeProvider } from '../../state/app.js';
import { Store } from '../../state/store.js';
import { FixtureTransport } from '../../client/fixtures.js';
import { canSaveAsWorkflow } from '../JobCard.js';
import { AutomationTab } from './AutomationTab.js';
import { WorkflowRunView } from './WorkflowRunTab.js';
import { HistoryList, workflowLine } from './workflow/AutomationHistory.js';
import { groupHistory, runView } from './workflow/history.js';

async function setup() {
  const store = new Store();
  const transport = new FixtureTransport();
  const actions = new Actions(store, transport);
  await actions.boot();
  const wrap = (el: JSX.Element): string => renderToStaticMarkup(<RuntimeProvider runtime={{ store, actions, transport }}>{el}</RuntimeProvider>);
  return { store, actions, transport, wrap };
}

/** What a person sees: tags and hidden tooltip text gone, whitespace collapsed. */
const text = (html: string): string => html.replace(/<span[^>]* hidden=""[^>]*>[^<]*<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '’').replace(/\s+/g, ' ');

describe('a routine’s recipe', () => {
  it('reads as when, who, does, asks before, posts to, if missed', async () => {
    const { wrap } = await setup();
    const out = text(wrap(<AutomationTab kind="routine" id="rtn_standup" />));
    const order = ['WHEN', 'Every day at 08:45', 'WHO', 'Repo Watcher', 'DOES', 'Read what merged', 'ASKS BEFORE', 'Asks before it changes anything', 'POSTS TO', '#eng', 'IF MISSED', 'Skips what it missed'];
    let at = -1;
    for (const want of order) {
      const i = out.toUpperCase().indexOf(want.toUpperCase(), at + 1);
      expect(i, `${want} after position ${at}`).toBeGreaterThan(at);
      at = i;
    }
    // Read first: the run buttons are there and no editor is.
    expect(out).toContain('Run now');
    expect(out).toContain('Dry run');
    expect(out).not.toContain('Split into steps');
  });

  it('a workflow lists its steps, the bot that differs, and the steps that ask differently', async () => {
    const { wrap } = await setup();
    const out = text(wrap(<AutomationTab kind="routine" id="rtn_leads" />));
    for (const want of ['Workflow · 4 steps', 'Research leads', 'Add to Leads table', 'Draft emails', 'Post summary to #sales', 'Only if', 'For each', 'each row of Leads where Status is New', 'Runs once when the computer wakes', '#sales']) {
      expect(out).toContain(want);
    }
    expect(out).toContain('Step 3 · Draft emails');
    expect(out).toContain('With Ledger on a step');
  });

  it('a routine that is gone says so instead of drawing an empty recipe', async () => {
    const { wrap } = await setup();
    expect(text(wrap(<AutomationTab kind="routine" id="rtn_nope" />))).toContain('This schedule is gone');
  });
});

describe('a trigger’s recipe', () => {
  it('says what wakes it, that nobody is watching, and its limits; Test instead of Run now', async () => {
    const { wrap, actions } = await setup();
    // Triggers are not in the bootstrap; the tab asks for them when it opens before the Triggers page has.
    await actions.refreshTriggers();
    await actions.refreshTriggerCatalog();
    const out = text(wrap(<AutomationTab kind="trigger" id="trg_orders" />));
    expect(out).toContain('A webhook sent to its own lobstack.ai address, signed by the Lobstack Console');
    expect(out).toContain('Only when headers.x-lobstack-event');
    expect(out).toContain('Nobody is watching, so it only reads and reports');
    expect(out).toContain('At most 6 a minute and 100 a day.');
    expect(out).toContain('#ops');
    expect(out).toContain('Test');
    expect(out).not.toContain('IF MISSED');
    expect(out).not.toContain('Run now');
  });
});

describe('a trigger opened before the Triggers page', () => {
  it('waits for the list rather than calling the trigger gone', async () => {
    const { wrap } = await setup();
    const out = text(wrap(<AutomationTab kind="trigger" id="trg_orders" />));
    expect(out).not.toContain('gone');
    expect(out).toContain('Loading');
  });
});

describe('history', () => {
  const row = (over: Partial<AutomationRun>): AutomationRun => ({
    runId: 'r',
    threadId: 'th',
    status: 'done',
    outcome: null,
    startedAt: '2026-10-02T10:00:00.000Z',
    endedAt: '2026-10-02T10:01:30.000Z',
    costUsd: 0.0186,
    summary: 'Sorted 23 emails.',
    dryRun: false,
    workflowRunId: null,
    test: false,
    ...over,
  });

  it('shows status in words, duration, cost and the dry-run and test tags', () => {
    const now = Date.parse('2026-10-02T10:10:00.000Z');
    const html = renderToStaticMarkup(
      <HistoryList
        kind="routine"
        now={now}
        onOpenThread={() => undefined}
        onOpenRun={() => undefined}
        entries={groupHistory([
          row({}),
          row({ runId: 'd', dryRun: true, startedAt: '2026-10-02T09:00:00.000Z', summary: 'Would have filed 2 issues.' }),
          row({ runId: null, threadId: null, status: null, outcome: 'filtered', costUsd: 0, summary: 'Did not pass the filter.', test: true, startedAt: '2026-10-01T09:00:00.000Z' }),
        ])}
      />,
    );
    const out = text(html);
    expect(out).toContain('Sorted 23 emails. Done · 10 mins ago · 1m 30s · $0.019');
    expect(out).toContain('Would have filed 2 issues. Done');
    expect(out).toContain('Dry run');
    expect(out).toContain('Did not pass the filter. Refused');
    expect(out).toContain('Test');
    // A refusal started no run, so there is no conversation to open from it.
    expect(html.match(/<button/g)?.length).toBe(2);
  });

  it('an empty history says what will appear there', () => {
    const out = text(renderToStaticMarkup(<HistoryList kind="trigger" now={0} entries={[]} onOpenThread={() => undefined} onOpenRun={() => undefined} />));
    expect(out).toContain('No runs yet');
    expect(out).toContain('turned away');
  });

  it('a workflow run says how far it got', () => {
    const base = { kind: 'workflow' as const, key: 'k', workflowRunId: 'w', startedAt: '', endedAt: null, costUsd: 0, dryRun: false, test: false, summary: null };
    const steps = [{ run: row({}), title: 'a' }, { run: row({}), title: 'b' }];
    expect(workflowLine({ ...base, mark: 'done', steps, total: 2 })).toBe('All 2 steps done');
    expect(workflowLine({ ...base, mark: 'running', steps, total: 4 })).toBe('Step 2 of 4 running');
    expect(workflowLine({ ...base, mark: 'waiting', steps, total: 4 })).toBe('Waiting on you at step 2 of 4');
    expect(workflowLine({ ...base, mark: 'failed', steps, total: 4 })).toBe('Stopped at step 2 of 4');
  });
});

describe('the live workflow run', () => {
  const steps = [
    { id: 'a', title: 'Research', instructionMd: 'find', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
    { id: 'b', title: 'Add rows', instructionMd: 'add', botId: 'bot_ledger', toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
    { id: 'c', title: 'Draft', instructionMd: 'Draft a short email.', botId: null, toolAllowlist: null, approval: 'ask_always' as const, onlyIf: null, forEach: null },
  ];
  const at = '2026-10-02T10:00:00.000Z';
  const base: WorkflowRun = {
    id: 'wf',
    routineId: 'rtn_leads',
    threadId: 'th',
    status: 'running',
    dryRun: false,
    steps,
    state: [
      { stepId: 'a', status: 'done', runId: 'r1', summary: 'Found 5 companies.', costUsd: 0.04, startedAt: at, endedAt: '2026-10-02T10:01:00.000Z', pendingApprovals: 0 },
      { stepId: 'b', status: 'running', runId: 'r2', summary: null, costUsd: 0, startedAt: '2026-10-02T10:01:00.000Z', endedAt: null, pendingApprovals: 1 },
      { stepId: 'c', status: 'waiting', runId: null, summary: null, costUsd: 0, startedAt: null, endedAt: null, pendingApprovals: 0 },
    ],
    startedAt: at,
    endedAt: null,
  };
  const draw = (run: WorkflowRun, would: Record<string, string[]> = {}): string =>
    text(
      renderToStaticMarkup(
        <WorkflowRunView
          run={run}
          view={runView(run, Date.parse('2026-10-02T10:02:00.000Z'))}
          name="Weekly lead run"
          workflowBotId="bot_triage"
          bots={[]}
          would={would}
          busy={null}
          onOpenThread={() => undefined}
          onOpenRecipe={null}
          onCancel={() => undefined}
          onResume={() => undefined}
        />,
      ),
    );

  it('the bar has the name, the status, the cost and the time; Cancel while it runs', () => {
    const out = draw(base);
    expect(out).toContain('Weekly lead run');
    expect(out).toContain('Waiting on you · 1 approval · $0.040 · 2m 00s');
    expect(out).toContain('Cancel');
    expect(out).toContain('Found 5 companies.');
    expect(out).toContain('Open');
    // The step that has not started shows what it will do.
    expect(out).toContain('Draft a short email.');
    expect(out).not.toContain('Resume from here');
  });

  it('a failed run offers Resume from here on the failed step, and no Cancel', () => {
    const out = draw({
      ...base,
      status: 'failed',
      endedAt: '2026-10-02T10:01:30.000Z',
      state: [base.state[0]!, { ...base.state[1]!, status: 'failed', pendingApprovals: 0, summary: 'Leads was renamed to Pipeline.' }, base.state[2]!],
    });
    expect(out).toContain('Leads was renamed to Pipeline.');
    expect(out).toContain('Resume from here');
    expect(out).not.toContain('Cancel');
  });

  it('a dry run says nothing was changed and lists what each step would have done', () => {
    const out = draw(
      { ...base, dryRun: true, status: 'done', endedAt: '2026-10-02T10:01:30.000Z', state: base.state.map((s) => ({ ...s, status: 'done' as const, pendingApprovals: 0 })) },
      { r1: [], r2: ['Add Northwind to Leads'] },
    );
    expect(out).toContain('Dry run — nothing was changed');
    expect(out).toContain('Done · Dry run');
    expect(out).toContain('Would have Add Northwind to Leads');
    expect(out).toContain('Only read; nothing it would have changed.');
  });
});

describe('save as workflow', () => {
  const job = (status: Job['status'], steps = 2): Pick<Job, 'plan' | 'status'> => ({
    status,
    plan: { summary: '', steps: Array.from({ length: steps }, (_, i) => ({ text: `step ${i}` })), tools: [], estimate: '' },
  });

  it('is offered once a plan has been approved, and not before', () => {
    expect(canSaveAsWorkflow(job('running'))).toBe(true);
    expect(canSaveAsWorkflow(job('in_review'))).toBe(true);
    expect(canSaveAsWorkflow(job('done'))).toBe(true);
    expect(canSaveAsWorkflow(job('awaiting_plan'))).toBe(false);
    expect(canSaveAsWorkflow(job('planning'))).toBe(false);
    expect(canSaveAsWorkflow(job('discarded'))).toBe(false);
    expect(canSaveAsWorkflow(job('done', 0))).toBe(false);
    expect(canSaveAsWorkflow({ status: 'done', plan: null })).toBe(false);
  });
});

describe('the fixtures behind it', () => {
  it('a workflow saved from a job arrives as an off routine, one step per plan step', async () => {
    const { actions, store } = await setup();
    const made = await actions.ask('workflow.fromJob', { jobId: 'job_audit', name: 'Fastify audit' });
    expect(made).toMatchObject({ name: 'Fastify audit', enabled: false, scheduleCron: null });
    expect(made!.steps!.map((s) => s.instructionMd)).toEqual([
      'List the services that depend on fastify 4',
      'Search each for reply.status(), the logger option and plugin encapsulation',
      'Write a table: service, file, change needed',
    ]);
    await new Promise((r) => setTimeout(r, 10));
    expect(store.getSnapshot().routines.some((r) => r.id === made!.id)).toBe(true);
  });

  it('a routine’s history has every kind of row, and a workflow’s runs are listed for it', async () => {
    const { actions } = await setup();
    const rows = await actions.ask('routine.runs', { routineId: 'rtn_sweep' });
    expect(rows).toHaveLength(8);
    expect(new Set(rows!.map((r) => r.status))).toEqual(new Set(['done', 'failed', null, 'cancelled']));
    expect(rows!.some((r) => r.dryRun)).toBe(true);
    expect(rows!.some((r) => r.test)).toBe(true);
    const runs = await actions.ask('workflow.list', { routineId: 'rtn_leads' });
    expect(runs!.map((r) => r.status).sort()).toEqual(['done', 'failed', 'running']);
  });

  it('a dry run’s step reports its would-be changes as simulated calls', async () => {
    const { actions } = await setup();
    const d = await actions.ask('run.get', { runId: 'run_wfd_3' });
    expect(d!.run.dryRun).toBe(true);
    expect(d!.toolCalls.every((c) => c.simulated === true)).toBe(true);
    expect(d!.toolCalls).toHaveLength(3);
  });

  it('a routine saved with steps and catch-up keeps them', async () => {
    const { actions, store } = await setup();
    await actions.updateRoutine('rtn_sweep', { catchUp: 'all' });
    expect(store.getSnapshot().routines.find((r) => r.id === 'rtn_sweep')?.catchUp).toBe('all');
  });
});
