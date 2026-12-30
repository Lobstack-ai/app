import { describe, expect, it } from 'vitest';
import type { LocalToolSpec, Routine, WorkflowStep } from '@harness/core';
import { openStore, type Store } from '@harness/store';
import { EventBus } from './bus.js';
import { buildRoutineTools, buildSaveRoutineTool } from './routineTools.js';

/*
 * A bot making and changing workflows (W1, A4 for bots): `save_routine` and
 * `update_routine` take steps and a catch-up choice, held to what a bot may
 * write into work that runs later with nobody watching -- its own steps, an
 * approval that asks more and never less, tools from the routine's own.
 */

function world() {
  const store: Store = openStore({ file: ':memory:', workspaceName: 'Agency' });
  const bus = new EventBus();
  const events: string[] = [];
  bus.onAny((e) => events.push(e));
  const me = store.bots.create({ name: 'Prospecting', role: '', systemPrompt: '', approvalPolicy: 'ask_on_write' });
  const other = store.bots.create({ name: 'Ledger', role: '', systemPrompt: '' });
  const channel = store.channels.dmFor(me.id, me.name);
  const thread = store.threads.create({ channelId: channel.id, botId: me.id, title: 't' });
  const save = buildSaveRoutineTool({ store, bus, botId: me.id, threadId: thread.id });
  const tools = new Map(buildRoutineTools({ store, bus, botId: me.id }).map((t) => [t.name, t] as const));
  return { store, bus, events, me, other, thread, save, tools };
}

async function call(tool: LocalToolSpec, args: unknown): Promise<{ card: string; result: unknown }> {
  const card = tool.detailFor ? await tool.detailFor(args) : '';
  const result = await tool.handler(args);
  return { card, result };
}

const own = (store: Store, botId: string): Routine[] => store.routines.listByBot(botId);

describe('save_routine with steps', () => {
  it('makes a workflow with its steps and catch-up choice, a step without an id given one', async () => {
    const { store, me, save, events } = world();
    const out = (await save.handler({
      name: 'Issue digest',
      instruction: 'A morning digest of new issues.',
      cron: '0 8 * * 1-5',
      catch_up: 'once',
      steps: [
        { title: 'Collect', instruction: 'Collect the new issues.', only_if: 'it is a weekday' },
        { instruction: 'Post the digest.', approval: 'ask_always', for_each: 'each new issue' },
      ],
    })) as { ok: boolean; steps: Array<{ id: string }>; catchUp: string };
    expect(out.ok).toBe(true);
    const [r] = own(store, me.id);
    expect(r!.catchUp).toBe('once');
    expect(r!.nextRunAt).not.toBeNull();
    expect(r!.steps).toEqual([
      expect.objectContaining({ title: 'Collect', instructionMd: 'Collect the new issues.', onlyIf: 'it is a weekday', botId: null, approval: null }),
      expect.objectContaining({ title: 'Post the digest.', approval: 'ask_always', forEach: 'each new issue' }),
    ]);
    expect(r!.steps!.every((s) => /^st_/.test(s.id))).toBe(true);
    expect(out.steps.map((s) => s.id)).toEqual(r!.steps!.map((s) => s.id));
    expect(events).toContain('routine.updated');
  });

  it('a routine without steps is saved exactly as before', async () => {
    const { store, me, save } = world();
    await save.handler({ name: 'Plain', instruction: 'Tidy the inbox.' });
    expect(own(store, me.id)[0]).toMatchObject({ steps: null, catchUp: 'ask', scheduleCron: null });
  });

  it('refuses, in words and before saving anything, a step it may not write', async () => {
    const { store, me, other, save } = world();
    const refused = async (steps: unknown, extra: Record<string, unknown> = {}) =>
      (await save.handler({ name: 'W', instruction: 'x', steps, ...extra })) as { ok: boolean; error: string };

    // Another bot's work is the person's to assign, not this bot's.
    expect((await refused([{ instruction: 'Pay it.', bot: 'Ledger' }])).error).toMatch(/a step you write runs as you/);
    expect((await refused([{ instruction: 'Pay it.', bot: other.id }])).error).toMatch(/runs as you/);
    // Naming itself is fine.
    expect((await refused([{ instruction: 'Do it.', bot: 'Prospecting' }])).ok).toBe(true);
    // Asking less than it usually does is not.
    expect((await refused([{ instruction: 'x', approval: 'auto' }])).error).toMatch(/more than Prospecting usually does, never less/);
    expect((await refused([{ instruction: '' }])).error).toMatch(/needs an instruction/);
    expect((await refused([{ instruction: 'x', bot: 'Nobody' }])).error).toMatch(/no agent called "Nobody"/);
    expect((await refused([{ instruction: 'x' }], { catch_up: 'often' })).error).toMatch(/catch_up is one of/);
    expect(own(store, me.id)).toHaveLength(1);
  });

  it('a step’s tools must be among the routine’s own', async () => {
    const { store, me, thread, save } = world();
    // The thread used one tool successfully, so that is the routine's list.
    const msg = store.messages.create({ threadId: thread.id, authorKind: 'bot', authorId: me.id, bodyMd: '' });
    const run = store.runs.create({ messageId: msg.id, threadId: thread.id, botId: me.id, prompt: 'p', initiator: 'person' });
    const st = store.steps.create({ runId: run.id, kind: 'tool', summary: 'github/list_issues' });
    const tc = store.toolCalls.create({ stepId: st.id, runId: run.id, server: 'github', tool: 'list_issues', args: {}, isReadOnly: true });
    store.toolCalls.complete(tc.id, { ok: true, result: 'ok' });
    store.runs.finish(run.id, 'done');

    const wider = (await save.handler({ name: 'W', instruction: 'x', steps: [{ instruction: 'x', tools: ['github/delete_repo'] }] })) as { error: string };
    expect(wider.error).toMatch(/github\/delete_repo is not among this routine's tools/);
    const narrow = (await save.handler({ name: 'W', instruction: 'x', steps: [{ instruction: 'x', tools: ['github/list_issues', 'harness/skip_step'] }] })) as { ok: boolean };
    expect(narrow.ok).toBe(true);
    expect(own(store, me.id)[0]!.toolAllowlist).toEqual(['github/list_issues']);
  });
});

describe('update_routine and list_routines with steps', () => {
  function withWorkflow() {
    const w = world();
    const steps: WorkflowStep[] = [
      { id: 'st_a', title: 'Collect', instructionMd: 'Collect.', botId: null, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
      // A person gave this one to Ledger in the editor.
      { id: 'st_b', title: 'Reconcile', instructionMd: 'Reconcile.', botId: w.other.id, toolAllowlist: null, approval: null, onlyIf: null, forEach: null },
    ];
    const r = w.store.routines.create({ botId: w.me.id, name: 'Month end', instructionMd: 'Close the month.', toolAllowlist: [], steps });
    return { ...w, r };
  }

  it('lists its steps and catch-up choice', async () => {
    const { tools } = withWorkflow();
    const listed = (await tools.get('list_routines')!.handler({})) as { routines: Array<Record<string, unknown>> };
    expect(listed.routines[0]).toMatchObject({
      catch_up: 'ask',
      steps: [
        { id: 'st_a', title: 'Collect', instruction: 'Collect.' },
        { id: 'st_b', title: 'Reconcile', instruction: 'Reconcile.', bot: 'Ledger' },
      ],
    });
  });

  it('replaces the steps keeping their ids, may keep a step a person gave another bot, and shows both on the card', async () => {
    const { store, r, other, tools } = withWorkflow();
    const upd = tools.get('update_routine')!;
    const { card } = await call(upd, {
      routine: 'Month end',
      catch_up: 'skip',
      steps: [
        { id: 'st_a', title: 'Collect', instruction: 'Collect, then sort.' },
        { id: 'st_b', title: 'Reconcile', instruction: 'Reconcile.', bot: 'Ledger' },
        { title: 'Report', instruction: 'Report.' },
      ],
    });
    expect(card).toContain('Missed times: ask the person → skip them');
    expect(card).toContain('Steps, before:');
    expect(card).toContain('3. Report');
    expect(card).toContain('(by Ledger)');
    const after = store.routines.require(r.id);
    expect(after.catchUp).toBe('skip');
    expect(after.steps!.map((s) => s.id).slice(0, 2)).toEqual(['st_a', 'st_b']);
    expect(after.steps![0]!.instructionMd).toBe('Collect, then sort.');
    expect(after.steps![1]!.botId).toBe(other.id);
  });

  it('cannot hand a step it wrote to another bot, and [] makes it one step again', async () => {
    const { store, r, tools } = withWorkflow();
    const upd = tools.get('update_routine')!;
    expect(() => upd.detailFor!({ routine: 'Month end', steps: [{ id: 'st_a', instruction: 'Collect.', bot: 'Ledger' }] })).toThrow(/runs as you/);
    expect(() => upd.detailFor!({ routine: 'Month end', catch_up: 'never' })).toThrow(/catch_up is one of/);
    await call(upd, { routine: 'Month end', steps: [] });
    expect(store.routines.require(r.id).steps).toBeNull();
    // Still a setup change: it always asks.
    expect(upd.kind).toBe('setup');
  });
});
