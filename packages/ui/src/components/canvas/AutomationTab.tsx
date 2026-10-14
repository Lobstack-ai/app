import { useEffect, useState, type ReactNode } from 'react';
import type { Id } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { canvasState } from '../../lib/canvasState.js';
import { cronToEnglish, draftFromCron, isValidCron, localTimeZone } from '../../lib/cron.js';
import { useSlidingIndicator } from '../../lib/indicator.js';
import { fromTrigger } from '../../views/Triggers.js';
import { Bolt, Clock, Play, Spinner, Steps } from '../Icon.js';
import { PaneBar, PaneBody, PaneEmpty, PaneFoot, PaneSpacer, PaneTitle } from './Pane.js';
import { AutomationHistory } from './workflow/AutomationHistory.js';
import { routineDraft, routinePatch, triggerPatch } from './workflow/patch.js';
import { RoutineRecipe, type RoutineEdit } from './workflow/RoutineRecipe.js';
import { TriggerRecipe, type TriggerEdit } from './workflow/TriggerRecipe.js';
import { stepProblems } from './workflow/steps.js';
import './workflow/workflow.css';

/**
 * A routine, workflow or trigger as a recipe (A1), editable in place (W2),
 * with its history (A2) a switch away. One primary action at the foot: Run
 * Now when reading, Save when editing.
 */
export function AutomationTab({ kind, id }: { kind: 'routine' | 'trigger'; id: string }): JSX.Element {
  return kind === 'routine' ? <RoutineTab routineId={id} /> : <TriggerTab triggerId={id} />;
}

/* ------------------------------------------------------------------ */
/* Shared bits of the bar and the foot                                 */
/* ------------------------------------------------------------------ */

type View = 'recipe' | 'history';

function ViewSwitch({ view, onChange }: { view: View; onChange: (v: View) => void }): JSX.Element {
  const seg = useSlidingIndicator<HTMLDivElement>(view);
  return (
    <div className="segmented auto__switch" role="radiogroup" aria-label="Show" ref={seg}>
      {(['recipe', 'history'] as const).map((v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={view === v}
          className={`segmented__btn${view === v ? ' is-on' : ''}`}
          onClick={() => onChange(v)}
        >
          {v === 'recipe' ? 'Recipe' : 'History'}
        </button>
      ))}
    </div>
  );
}

function OnSwitch({ on, busy, name, onToggle }: { on: boolean; busy: boolean; name: string; onToggle: () => void }): JSX.Element {
  return (
    <button
      type="button"
      className={`toggle auto__toggle${on ? ' is-on' : ''}${busy ? ' is-busy' : ''}`}
      role="switch"
      aria-checked={on}
      aria-busy={busy}
      aria-label={`${name} on`}
      title={on ? 'On' : 'Off'}
      disabled={busy}
      onClick={onToggle}
    >
      <span className="toggle__knob" />
    </button>
  );
}

function EditFoot({ problem, dirty, saving, onCancel, onSave }: { problem: string | null; dirty: boolean; saving: boolean; onCancel: () => void; onSave: () => void }): JSX.Element {
  return (
    <PaneFoot>
      <span className="auto__note" aria-live="polite">
        {problem ?? (dirty ? 'Unsaved changes' : 'No changes yet')}
      </span>
      <PaneSpacer />
      <button type="button" className="btn" onClick={onCancel} disabled={saving}>
        Cancel
      </button>
      <button type="button" className="btn btn--primary" onClick={onSave} disabled={!dirty || saving || problem !== null}>
        {saving ? <Spinner /> : null}
        {saving ? 'Saving…' : 'Save'}
      </button>
    </PaneFoot>
  );
}

function RunFoot({
  starting,
  onRun,
  dryLabel = 'Dry Run',
  runLabel = 'Run Now',
  note,
  disabled = false,
}: {
  starting: 'run' | 'dry' | null;
  onRun: (dry: boolean) => void;
  dryLabel?: string;
  runLabel?: string;
  note: ReactNode;
  disabled?: boolean;
}): JSX.Element {
  return (
    <PaneFoot>
      <span className="auto__note">{note}</span>
      <PaneSpacer />
      <button type="button" className="btn" disabled={starting !== null || disabled} onClick={() => onRun(true)} title="Reads for real; anything that would change something is only described">
        {starting === 'dry' ? <Spinner /> : null}
        {dryLabel}
      </button>
      <button type="button" className="btn btn--primary" disabled={starting !== null || disabled} onClick={() => onRun(false)}>
        {starting === 'run' ? <Spinner /> : <Play />}
        {runLabel}
      </button>
    </PaneFoot>
  );
}

/** Editing renames in place: the name in the bar becomes the field, so nothing below it moves. */
function NameInput({ value, placeholder, onChange }: { value: string; placeholder: string; onChange: (v: string) => void }): JSX.Element {
  return <input className="auto__name" aria-label="Name" value={value} placeholder={placeholder} onChange={(e) => onChange(e.currentTarget.value)} />;
}

function Gone({ what }: { what: string }): JSX.Element {
  return (
    <>
      <PaneBar>
        <PaneTitle name={what} />
      </PaneBar>
      <PaneBody>
        <PaneEmpty title={`This ${what.toLowerCase()} is gone`}>It was deleted, or it belongs to another workspace.</PaneEmpty>
      </PaneBody>
    </>
  );
}

/**
 * Escape while editing is this tab's: with nothing to lose it leaves edit
 * mode (one layer back); with unsaved changes it does nothing, so a stray
 * key cannot throw away a person's work -- not here, and not by closing the
 * canvas around it, which is why it is heard first (capture) and marked
 * handled. A popover, a menu or a list open inside the tab is a layer above
 * and gets the key itself. Keys pressed outside this tab are left alone.
 */
function useEscapeToLeave(editing: boolean, dirty: boolean, leave: () => void): (el: HTMLElement | null) => void {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!editing) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as Element | null;
      const tab = anchor?.closest('.pane__body')?.parentElement;
      if (!tab || !target || !tab.contains(target)) return;
      if (target.closest('.wf-pop, [role="listbox"], [role="menu"], [aria-expanded="true"]')) return;
      e.preventDefault();
      if (!dirty) leave();
    };
    globalThis.addEventListener('keydown', onKey, true);
    return () => globalThis.removeEventListener('keydown', onKey, true);
  }, [editing, dirty, leave, anchor]);
  return setAnchor;
}

/* ------------------------------------------------------------------ */
/* Routine                                                             */
/* ------------------------------------------------------------------ */

function RoutineTab({ routineId }: { routineId: Id }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const routine = state.routines.find((r) => r.id === routineId);
  const [view, setView] = useState<View>('recipe');
  const [edit, setEdit] = useState<RoutineEdit | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [starting, setStarting] = useState<'run' | 'dry' | null>(null);

  // Compared with the routine as it was when editing began, so a change made
  // elsewhere meanwhile is not undone by fields this person never touched.
  const patch = edit && routine ? routinePatch(edit.base, edit.draft, localTimeZone()) : {};
  const dirty = Object.keys(patch).length > 0;
  const leave = (): void => setEdit(null);
  const escapeAnchor = useEscapeToLeave(edit !== null, dirty, leave);

  if (!routine) return <Gone what="Routine" />;

  const steps = routine.steps && routine.steps.length > 0 ? routine.steps : null;
  const problem = ((): string | null => {
    if (!edit) return null;
    const cron = edit.draft.scheduleCron;
    if (cron !== null && !isValidCron(cron)) return 'The schedule is not one this app can read.';
    if (edit.draft.steps) {
      const n = Object.keys(stepProblems(edit.draft.steps)).length;
      if (n) return n === 1 ? 'One step needs an instruction.' : `${n} steps need an instruction.`;
    } else if (!edit.draft.instructionMd.trim()) return 'Say what it does.';
    return null;
  })();

  const begin = (): void => {
    setView('recipe');
    setEdit({ base: routine, draft: routineDraft(routine), schedule: draftFromCron(routine.scheduleCron) });
  };

  const save = async (): Promise<void> => {
    if (!dirty) {
      setEdit(null);
      return;
    }
    setSaving(true);
    const saved = await actions.updateRoutine(routine.id, patch);
    setSaving(false);
    if (saved) {
      setEdit(null);
      actions.store.toast('info', `Saved “${saved.name}”.`);
    }
  };

  const start = async (dryRun: boolean): Promise<void> => {
    setStarting(dryRun ? 'dry' : 'run');
    const out = await actions.ask('routine.run', { routineId: routine.id, dryRun });
    setStarting(null);
    if (!out) return;
    const open = out.workflowRunId
      ? () => canvasState.openWorkflowRun(out.workflowRunId!)
      : () =>
          void actions.ask('run.get', { runId: out.runId }).then((d) => {
            if (d) void actions.openThread(d.run.threadId);
          });
    actions.store.toast(
      'info',
      dryRun ? `Dry run of “${routine.name}” started. It reads for real and changes nothing.` : `“${routine.name}” started.`,
      { label: 'Open', run: open },
    );
  };

  return (
    <>
      <PaneBar label={`${routine.name} tools`}>
        <PaneTitle
          glyph={steps ? <Steps size={15} /> : <Clock size={15} />}
          name={
            edit ? (
              <NameInput value={edit.draft.name} placeholder={routine.name} onChange={(name) => setEdit((e) => (e ? { ...e, draft: { ...e.draft, name } } : e))} />
            ) : (
              routine.name
            )
          }
          meta={edit ? 'Editing' : `${steps ? `Workflow · ${steps.length} steps` : 'Routine'} · ${routine.enabled ? cronToEnglish(routine.scheduleCron) : 'Off'}`}
        />
        {edit ? null : <ViewSwitch view={view} onChange={setView} />}
        <button type="button" className={`btn btn--sm btn--quiet auto__edit${edit ? ' is-on' : ''}`} aria-pressed={edit !== null} onClick={() => (edit ? leave() : begin())} disabled={edit !== null && dirty} title={edit && dirty ? 'Save or cancel your changes first' : undefined}>
          Edit
        </button>
        <OnSwitch
          on={routine.enabled}
          busy={toggling}
          name={routine.name}
          onToggle={() => {
            setToggling(true);
            void actions.updateRoutine(routine.id, { enabled: !routine.enabled }).finally(() => setToggling(false));
          }}
        />
      </PaneBar>
      <PaneBody label={view === 'history' && !edit ? 'History' : 'Recipe'}>
        <span ref={escapeAnchor} hidden />
        {view === 'history' && !edit ? (
          <AutomationHistory kind="routine" id={routine.id} />
        ) : (
          <RoutineRecipe routine={routine} edit={edit} onEdit={(fn) => setEdit((e) => (e ? fn(e) : e))} />
        )}
      </PaneBody>
      {edit ? (
        <EditFoot problem={problem} dirty={dirty} saving={saving} onCancel={leave} onSave={() => void save()} />
      ) : (
        <RunFoot
          starting={starting}
          onRun={(dry) => void start(dry)}
          note={routine.enabled ? null : 'Off. Run Now still works.'}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Trigger                                                             */
/* ------------------------------------------------------------------ */

function TriggerTab({ triggerId }: { triggerId: Id }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const trigger = state.triggers.find((t) => t.id === triggerId);
  const [view, setView] = useState<View>('recipe');
  const [edit, setEdit] = useState<TriggerEdit | null>(null);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [starting, setStarting] = useState<'run' | 'dry' | null>(null);
  const [tables, setTables] = useState<Array<{ id: Id; name: string }>>([]);
  const [signedIn, setSignedIn] = useState(false);

  // Triggers are not in the bootstrap: the Triggers page reads them. The canvas
  // can open first (a toast, a link from a run), so it reads them too.
  const [listed, setListed] = useState(trigger !== undefined);
  useEffect(() => {
    void actions.ask('table.list', {}).then((t) => setTables((t ?? []).map((x) => ({ id: x.id, name: x.name }))));
    void actions.ask('trigger.inboxStatus', {}).then((s) => setSignedIn(Boolean(s?.signedIn)));
    void actions.refreshTriggerCatalog();
    void actions.refreshTriggers().finally(() => setListed(true));
  }, [actions]);

  const patch = edit && trigger ? triggerPatch(edit.base, edit.draft) : {};
  const dirty = Object.keys(patch).length > 0;
  const leave = (): void => setEdit(null);
  const escapeAnchor = useEscapeToLeave(edit !== null, dirty, leave);

  if (!trigger) {
    return listed ? (
      <Gone what="Trigger" />
    ) : (
      <>
        <PaneBar>
          <PaneTitle glyph={<Bolt size={15} />} name="Trigger" meta="Loading…" />
        </PaneBar>
        <PaneBody>
          <span />
        </PaneBody>
      </>
    );
  }

  const bot = state.bots.find((b) => b.id === trigger.botId);
  const problem = edit && !edit.draft.template.trim() ? 'Say what the agent should do.' : edit && !edit.draft.name.trim() ? 'Give it a name.' : null;

  const save = async (): Promise<void> => {
    if (!dirty) {
      setEdit(null);
      return;
    }
    setSaving(true);
    const ok = await actions.updateTrigger(trigger.id, patch);
    setSaving(false);
    if (ok) {
      setEdit(null);
      actions.store.toast('info', `Saved “${edit?.draft.name.trim() || trigger.name}”.`);
    }
  };

  const start = async (dryRun: boolean): Promise<void> => {
    setStarting(dryRun ? 'dry' : 'run');
    const out = await actions.ask('trigger.test', { triggerId: trigger.id, dryRun });
    setStarting(null);
    if (!out) return;
    const threadId = out.threadId;
    actions.store.toast(out.outcome === 'ran' ? 'info' : 'warn', out.message, threadId ? { label: 'Open', run: () => void actions.openThread(threadId) } : undefined);
  };

  return (
    <>
      <PaneBar label={`${trigger.name} tools`}>
        <PaneTitle
          glyph={<Bolt size={15} />}
          name={
            edit ? (
              <NameInput value={edit.draft.name} placeholder={trigger.name} onChange={(name) => setEdit((e) => (e ? { ...e, draft: { ...e.draft, name } } : e))} />
            ) : (
              trigger.name
            )
          }
          meta={edit ? 'Editing' : `Trigger · ${trigger.enabled ? 'On' : 'Off'}`}
        />
        {edit ? null : <ViewSwitch view={view} onChange={setView} />}
        <button
          type="button"
          className={`btn btn--sm btn--quiet auto__edit${edit ? ' is-on' : ''}`}
          aria-pressed={edit !== null}
          disabled={edit !== null && dirty}
          onClick={() => (edit ? leave() : (setView('recipe'), setEdit({ base: trigger, draft: fromTrigger(trigger) })))}
        >
          Edit
        </button>
        <OnSwitch
          on={trigger.enabled}
          busy={toggling}
          name={trigger.name}
          onToggle={() => {
            setToggling(true);
            void actions.updateTrigger(trigger.id, { enabled: !trigger.enabled }).finally(() => setToggling(false));
          }}
        />
      </PaneBar>
      <PaneBody label={view === 'history' && !edit ? 'History' : 'Recipe'}>
        <span ref={escapeAnchor} hidden />
        {view === 'history' && !edit ? (
          <AutomationHistory kind="trigger" id={trigger.id} />
        ) : (
          <TriggerRecipe trigger={trigger} edit={edit} onEdit={(fn) => setEdit((e) => (e ? fn(e) : e))} tables={tables} signedIn={signedIn} />
        )}
      </PaneBody>
      {edit ? (
        <EditFoot problem={problem} dirty={dirty} saving={saving} onCancel={leave} onSave={() => void save()} />
      ) : (
        <RunFoot
          starting={starting}
          onRun={(dry) => void start(dry)}
          runLabel="Test"
          disabled={!bot || bot.archived}
          note={!bot || bot.archived ? 'Its agent was deleted. Edit it to choose another.' : 'Test fires it once with a sample event.'}
        />
      )}
    </>
  );
}

