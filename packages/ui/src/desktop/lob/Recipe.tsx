import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { formatUsd, MAX_WORKFLOW_STEPS, type AutomationRun, type Routine, type WorkflowRun, type WorkflowStep } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { groupHistory, MARK_WORDS, runView, simulatedLines, type HistoryEntry, type Mark } from '../../components/canvas/workflow/history.js';
import { newStepId, stepProblems } from '../../components/canvas/workflow/steps.js';
import { firstLine } from '../../components/canvas/workflow/recipe.js';
import { workflowLine } from '../../components/canvas/workflow/AutomationHistory.js';
import { cronToEnglish } from '../../lib/cron.js';
import { formatDuration, formatRelative } from '../../lib/format.js';
import { G, p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { StepMark, type StepState } from './Cards.js';
import { recipe, useRecipe } from './recipeWords.js';
import { StepsEditor } from './StepsEditor.js';

/** An automation's own steps, everything it has done, and one run of it as it goes. On the plan's sheet. */
export function RecipeHost(): JSX.Element | null {
  const at = useRecipe();
  if (!at) return null;
  return at.kind === 'run' ? <RunSheet key={at.id} id={at.id} /> : <Steps key={at.id} kind={at.kind} id={at.id} />;
}

const MARK: Record<Mark, StepState> = { done: 'done', running: 'work', waiting: 'wait', failed: 'held', refused: 'skip', skipped: 'skip', cancelled: 'skip', pending: 'next' };

const TONE: Partial<Record<Mark, string>> = { waiting: p('amb'), failed: p('errt') };

function Box({ title, note, foot, onEscape, children }: { title: string; note: string; foot: ReactNode; /** False keeps it open: there is something to lose. */ onEscape?: () => boolean; children: ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const esc = useRef(onEscape);
  esc.current = onEscape;
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu')) return;
      e.preventDefault();
      e.stopPropagation();
      if (esc.current?.() !== false) recipe.close();
    };
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('keydown', key, true);
      from?.focus?.({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div id="plan" onPointerDown={(e) => e.target === e.currentTarget && onEscape?.() !== false && recipe.close()}>
      <div className={p('planbox')} role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
        <div className={p('pb-h')}>
          <span className={p('two grow')}>
            <b>{title}</b>
            <small className={p('muted')}>{note}</small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={recipe.close}>
            <G i="x" s={16} />
          </Btn>
        </div>
        {children}
        <div className={p('pb-f')}>{foot}</div>
      </div>
    </div>,
    stage(),
  );
}

/* ------------------------------ its steps ------------------------------ */

type Row = WorkflowStep & { key: string; part: string; ask: boolean; botId: string };
const rowsOf = (r: Routine): Row[] => (r.steps ?? []).map((s) => ({ ...s, key: s.id, part: s.instructionMd, ask: s.approval === 'ask_on_write' || s.approval === 'ask_always', botId: s.botId ?? r.botId }));
/** Only what was changed is changed: a step's own tools and a setting this sheet can't say stay as they were. */
const stepsOf = (rows: readonly Row[], r: Routine): WorkflowStep[] =>
  rows
    .filter((x) => x.part.trim())
    .map(({ key: _key, part, ask, botId, ...s }) => {
      const was = s.approval === 'ask_on_write' || s.approval === 'ask_always';
      return { ...s, instructionMd: part, botId: botId === r.botId ? null : botId, approval: ask === was ? s.approval : ask ? 'ask_on_write' : null };
    });

function Steps({ kind, id }: { kind: 'routine' | 'trigger'; id: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const bots = state.bots.filter((b) => !b.archived);
  const routine = kind === 'routine' ? state.routines.find((r) => r.id === id) : undefined;
  const trigger = kind === 'trigger' ? state.triggers.find((t) => t.id === id) : undefined;
  const it = routine ?? trigger;
  const [edit, setEdit] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [past, setPast] = useState<HistoryEntry[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const read = useCallback(async (): Promise<void> => {
    const [runs, flows] = await Promise.all([
      kind === 'routine' ? actions.ask('routine.runs', { routineId: id, limit: 50 }) : actions.ask('trigger.runs', { triggerId: id, limit: 50 }),
      kind === 'routine' ? actions.ask('workflow.list', { routineId: id, limit: 20 }) : Promise.resolve([] as WorkflowRun[]),
    ]);
    setPast(groupHistory(runs ?? [], flows ?? []));
  }, [actions, kind, id]);
  useEffect(() => {
    void read();
    if (kind === 'trigger') void actions.refreshTriggers();
    const soon = (): void => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void read(), 400);
    };
    const offs = [
      actions.listen('routine.updated', (e) => e.routine.id === id && soon()),
      actions.listen('trigger.updated', (e) => e.trigger.id === id && soon()),
      actions.listen('workflow.updated', (e) => e.run.routineId === id && soon()),
    ];
    return () => {
      offs.forEach((off) => off());
      clearTimeout(timer.current);
    };
  }, [actions, kind, id, read]);

  if (!it)
    return (
      <Box title="Automation" note="It was deleted" foot={<Btn onClick={recipe.close}>Close</Btn>}>
        <div className={p('pb-l')} />
      </Box>
    );

  const steps = routine ? rowsOf(routine) : [];
  const changed = edit !== null && routine !== undefined && JSON.stringify(stepsOf(edit, routine)) !== JSON.stringify(routine.steps ?? []);
  const wrong = edit && routine ? Object.keys(stepProblems(stepsOf(edit, routine))).length : 0;
  const save = async (): Promise<void> => {
    if (!edit || !routine) return;
    if (!changed) return setEdit(null);
    setBusy(true);
    const next = stepsOf(edit, routine);
    const saved = await actions.updateRoutine(routine.id, { steps: next.length > 0 ? next : null });
    setBusy(false);
    if (saved) setEdit(null);
  };
  const run = async (dryRun: boolean): Promise<void> => {
    setBusy(true);
    if (routine) {
      const out = await actions.ask('routine.run', { routineId: id, dryRun });
      if (out?.workflowRunId) recipe.open({ kind: 'run', id: out.workflowRunId });
      else if (out) actions.store.toast('info', dryRun ? 'Practice run started. It reads and changes nothing' : `${it.name} started`, { label: 'See It', run: () => actions.setView({ kind: 'run', runId: out.runId }) });
    } else {
      const out = await actions.testTrigger(id, dryRun);
      if (out) actions.store.toast(out.outcome === 'ran' ? 'info' : 'warn', out.message);
    }
    setBusy(false);
    void read();
  };
  const begin = (): void => setEdit(steps.length > 0 ? steps : [{ id: newStepId(), key: 'first', title: '', instructionMd: it.instructionMd, part: it.instructionMd, botId: it.botId, ask: false, toolAllowlist: null, approval: null, onlyIf: null, forEach: null }]);

  return (
    <Box
      title={it.name}
      note={`${routine ? cronToEnglish(routine.scheduleCron) : 'When something happens'} · ${it.enabled ? 'On' : 'Off'}`}
      onEscape={() => !changed}
      foot={
        edit ? (
          <>
            <small className={p('muted grow')}>{wrong ? 'A step has no words' : 'Anything that sends or pays always asks'}</small>
            <Btn onClick={() => setEdit(null)}>Cancel</Btn>
            <Btn kind="white" disabled={!changed || busy || wrong > 0} onClick={() => void save()}>
              Save
            </Btn>
          </>
        ) : (
          <>
            <small className={p('muted grow')}>A practice run reads for real and changes nothing</small>
            {routine ? <Btn onClick={begin}>Edit Steps</Btn> : null}
            <Btn disabled={busy} onClick={() => void run(true)}>
              Practice Run
            </Btn>
            <Btn kind="white" disabled={busy} onClick={() => void run(false)}>
              {routine ? 'Run It Now' : 'Try It with a Sample'}
            </Btn>
          </>
        )
      }
    >
      <div className={p('pb-l', edit && 'ed')}>
        {edit ? (
          <StepsEditor
            list={edit}
            bots={bots}
            max={MAX_WORKFLOW_STEPS}
            onChange={setEdit}
            onNew={() => {
              const sid = newStepId();
              return { id: sid, key: sid, title: '', instructionMd: '', part: '', botId: edit.at(-1)?.botId ?? it.botId, ask: false, toolAllowlist: null, approval: null, onlyIf: null, forEach: null };
            }}
            under={(s, change) => (
              <div className="lob-when">
                <input className={p('pedit')} aria-label="Only when" placeholder="Only when… (always, if empty)" value={s.onlyIf ?? ''} onChange={(e) => change({ onlyIf: e.target.value || null })} />
                <input className={p('pedit')} aria-label="Once for each" placeholder="Once for each… (once, if empty)" value={s.forEach ?? ''} onChange={(e) => change({ forEach: e.target.value || null })} />
              </div>
            )}
          />
        ) : (
          <>
            {(steps.length > 0 ? steps : [{ key: 'one', part: it.instructionMd, botId: it.botId, ask: false, onlyIf: null, forEach: null }]).map((s, i) => {
              const bot = botById(state, s.botId);
              const when = [s.onlyIf ? `Only when ${s.onlyIf}` : null, s.forEach ? `Once for ${s.forEach}` : null].filter(Boolean).join(' · ');
              return (
                <div key={s.key} className={p('pb-s')}>
                  <span className={p('pn')}>{i + 1}</span>
                  <BotSigil id={s.botId} name={bot?.name} size={28} />
                  <span className={p('two grow')}>
                    <span>{firstLine(s.part)}</span>
                    <small className={p('muted')}>{[bot?.name ?? 'Agent', when].filter(Boolean).join(' · ')}</small>
                  </span>
                  {s.ask ? <small className={p('amb')}>Asks you first</small> : null}
                </div>
              );
            })}
            <Past list={past} />
          </>
        )}
      </div>
    </Box>
  );
}

function Past({ list }: { list: HistoryEntry[] | null }): JSX.Element {
  const actions = useActions();
  const go = (r: AutomationRun): void => {
    if (!r.runId) return;
    recipe.close();
    actions.setView({ kind: 'run', runId: r.runId });
  };
  const row = (key: string, mark: Mark, words: string, r: { startedAt: string; costUsd: number; dryRun: boolean; test: boolean }, onClick?: () => void): JSX.Element => {
    const inside = (
      <>
        <StepMark s={MARK[mark]} />
        <span className={p('grow')}>{words}</span>
        {r.dryRun || r.test ? <small className={p('muted')}>Practice</small> : null}
        <small className={TONE[mark] ?? p('muted')}>{MARK_WORDS[mark]}</small>
        {r.costUsd > 0 ? <small className={p('muted num')}>{formatUsd(r.costUsd)}</small> : null}
        <small className={p('muted num')}>{formatRelative(r.startedAt)}</small>
      </>
    );
    return onClick ? (
      <button key={key} type="button" className={`${p('jb-r')} lob-past`} onClick={onClick}>
        {inside}
      </button>
    ) : (
      <div key={key} className={p('jb-r')}>
        {inside}
      </div>
    );
  };
  return (
    <div className="lob-pasts">
      <small className={p('muted')}>What it did</small>
      {list === null ? <p className={p('muted')}>Reading…</p> : null}
      {list?.length === 0 ? <p className={p('muted')}>It hasn’t run yet</p> : null}
      {list?.map((e, i) =>
        e.kind === 'workflow'
          ? row(e.key, e.mark, workflowLine(e), e, () => recipe.open({ kind: 'run', id: e.workflowRunId }))
          : row(`${e.key}${i}`, e.mark, e.run.summary ?? 'Nothing ran', e.run, e.run.runId ? () => go(e.run) : undefined),
      )}
    </div>
  );
}

/* ------------------------------ one run ------------------------------ */

function RunSheet({ id }: { id: string }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [run, setRun] = useState<WorkflowRun | null | undefined>(undefined);
  const [would, setWould] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    let live = true;
    void actions.ask('workflow.get', { workflowRunId: id }).then((r) => live && setRun(r ?? null));
    const off = actions.listen('workflow.updated', (e) => e.run.id === id && setRun(e.run));
    return () => {
      live = false;
      off();
    };
  }, [actions, id]);
  const going = run?.status === 'running';
  useEffect(() => {
    if (!going) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [going]);
  /* What a practice run would have changed, read once a finished step. */
  useEffect(() => {
    if (!run?.dryRun) return;
    for (const s of run.state) {
      if (!s.runId || asked.current.has(s.runId) || (s.status !== 'done' && s.status !== 'failed')) continue;
      const runId = s.runId;
      asked.current.add(runId);
      void actions.ask('run.get', { runId }).then((d) => d && setWould((w) => ({ ...w, [runId]: simulatedLines(d.toolCalls) })));
    }
  }, [actions, run]);

  if (!run)
    return (
      <Box title="Automation" note={run === null ? 'This run isn’t kept any more' : 'Reading…'} foot={<Btn onClick={recipe.close}>Close</Btn>}>
        <div className={p('pb-l')} />
      </Box>
    );
  const routine = state.routines.find((r) => r.id === run.routineId);
  const view = runView(run);
  const talk = (): void => {
    recipe.close();
    void actions.openThread(run.threadId);
  };
  const tell = async (what: 'cancel' | string): Promise<void> => {
    setBusy(true);
    const r = what === 'cancel' ? await actions.ask('workflow.cancel', { workflowRunId: run.id }) : await actions.ask('workflow.resume', { workflowRunId: run.id, fromStepId: what });
    setBusy(false);
    if (!r) return;
    // Going on from a step is a new run that keeps what came before it.
    if (r.id !== run.id) recipe.open({ kind: 'run', id: r.id });
    else setRun(r);
  };
  const failed = !going ? view.steps.find((s) => s.mark === 'failed') : undefined;
  return (
    <Box
      title={routine?.name ?? 'Automation'}
      note={[view.status, run.dryRun ? 'Practice' : null, view.costUsd > 0 ? formatUsd(view.costUsd) : null, view.elapsedMs !== null ? formatDuration(view.elapsedMs) : null].filter(Boolean).join(' · ')}
      foot={
        <>
          <small className={p('muted grow')}>{run.dryRun ? (going ? 'It reads for real and changes nothing' : 'Nothing was changed') : failed ? 'The steps before it keep what they did' : ''}</small>
          {routine ? <Btn onClick={() => recipe.open({ kind: 'routine', id: routine.id })}>Steps and History</Btn> : null}
          {going ? (
            <Btn disabled={busy} onClick={() => void tell('cancel')}>
              Stop
            </Btn>
          ) : null}
          {failed ? (
            <Btn disabled={busy} onClick={() => void tell(failed.id)}>
              Go On from Step {failed.n}
            </Btn>
          ) : null}
          <Btn kind="white" onClick={talk}>
            Open Conversation
          </Btn>
        </>
      }
    >
      <div className={p('pb-l')}>
        {view.steps.map((s) => {
          const bot = botById(state, s.botId ?? routine?.botId ?? '');
          const lines = s.runId ? would[s.runId] : undefined;
          return (
            <div key={s.id} className={p('pb-s')}>
              <StepMark s={MARK[s.mark]} />
              <span className={p('two grow')}>
                <span>{firstLine(s.instruction, 140)}</span>
                <small className={TONE[s.mark] ?? p('muted')}>
                  {s.mark === 'waiting' ? 'Waiting for your yes' : s.mark === 'running' ? 'Working on it' : (s.line ?? MARK_WORDS[s.mark])}
                </small>
                {lines?.map((l, i) => (
                  <small key={i} className={p('muted')}>
                    Would have: {l}
                  </small>
                ))}
              </span>
              {s.costUsd > 0 ? <small className={p('muted num')}>{formatUsd(s.costUsd)}</small> : null}
              {s.durationMs !== null && s.mark !== 'pending' ? <small className={p('muted num')}>{formatDuration(s.durationMs)}</small> : null}
              {bot ? <BotSigil id={bot.id} name={bot.name} size={20} /> : null}
            </div>
          );
        })}
      </div>
    </Box>
  );
}
