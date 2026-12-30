import type { Bot, Channel, Routine, WorkflowStep } from '@harness/core';
import { useAppState } from '../../../state/app.js';
import { botById, channelById } from '../../../state/store.js';
import { displayChannelName } from '../../../lib/channel.js';
import { cronFromDraft, localTimeZone, type ScheduleDraft } from '../../../lib/cron.js';
import { useSlidingIndicator } from '../../../lib/indicator.js';
import { ScheduleBuilder } from '../../ScheduleBuilder.js';
import { Select } from '../../Select.js';
import { BotSigil } from '../../Sigil.js';
import { Steps } from '../../Icon.js';
import { AutoGrow, Flow, FlowItem, FlowWords } from './parts.js';
import { CATCH_UP, catchUpWords, postsTo, routineAsks, routineWhen } from './recipe.js';
import { StepEditor, StepRead } from './StepEditor.js';
import { splitIntoSteps } from './steps.js';
import type { RoutineDraft } from './patch.js';
import { roleLine } from '../../../lib/format.js';

/*
 * A routine as its recipe (A1), and the same cards as editors (W2).
 *
 * Read mode is a sentence down a rail: when, who, does, asks before, posts
 * to, if missed. Edit mode keeps every card where it was and swaps its words
 * for the control that sets them, so nothing moves when the person presses
 * Edit and they find each setting exactly where they just read it.
 */

export interface RoutineEdit {
  base: Routine;
  draft: RoutineDraft;
  schedule: ScheduleDraft;
}

export function BotLine({ bot, note }: { bot: Bot | undefined; note?: string | null }): JSX.Element {
  return (
    <div className="flow__bot">
      <BotSigil id={bot?.id} name={bot?.name} size={28} />
      <span className="flow__bot-id">
        <span className="flow__headline">{bot && !bot.archived ? bot.name : 'A deleted agent'}</span>
        <span className="flow__detail">{note ?? roleLine(bot?.role)}</span>
      </span>
    </div>
  );
}

export function postChannels(channels: Channel[], botId: string, current: string | null): Channel[] {
  return channels.filter((c) => c.kind === 'channel' && (c.id === current || (!c.archived && c.memberBotIds.includes(botId))));
}

export function RoutineRecipe({
  routine,
  edit,
  onEdit,
}: {
  routine: Routine;
  edit: RoutineEdit | null;
  onEdit: (fn: (e: RoutineEdit) => RoutineEdit) => void;
}): JSX.Element {
  const state = useAppState();
  const bots = state.bots.filter((b) => !b.archived);
  const d = edit?.draft;
  const botId = d ? d.botId : routine.botId;
  const bot = botById(state, botId);
  const steps: WorkflowStep[] | null = d ? d.steps : routine.steps && routine.steps.length > 0 ? routine.steps : null;
  const cron = edit ? cronFromDraft(edit.schedule) : routine.scheduleCron;
  const channelId = d ? d.postChannelId : (routine.postChannelId ?? null);
  const setDraft = (patch: Partial<RoutineDraft>): void => onEdit((e) => ({ ...e, draft: { ...e.draft, ...patch } }));
  const setSteps = (next: WorkflowStep[] | ((prev: WorkflowStep[]) => WorkflowStep[])): void =>
    onEdit((e) => {
      const prev = e.draft.steps ?? [];
      const steps = typeof next === 'function' ? next(prev) : next;
      return { ...e, draft: { ...e.draft, steps: steps.length ? steps : null } };
    });

  const toolSuggestions = [
    ...new Set([
      ...state.routines.flatMap((r) => [...r.toolAllowlist, ...(r.steps ?? []).flatMap((s) => s.toolAllowlist ?? [])]),
      ...state.triggers.flatMap((t) => t.toolAllowlist),
    ]),
  ].sort();

  const asks = bot ? routineAsks(bot.name, bot.approvalPolicy, steps, (id) => botById(state, id)) : null;
  const others = steps ? [...new Set(steps.map((s) => s.botId).filter((x): x is string => Boolean(x) && x !== botId))] : [];

  return (
    <div className={`recipe${edit ? ' recipe--edit' : ''}`}>
      <Flow label={steps ? 'What this workflow does' : 'What this schedule does'}>
        <FlowItem label="When">
          {edit ? (
            <ScheduleBuilder
              draft={edit.schedule}
              onChange={(schedule) => onEdit((e) => ({ ...e, schedule, draft: { ...e.draft, scheduleCron: cronFromDraft(schedule) } }))}
            />
          ) : (
            <FlowWords words={routineWhen(routine, new Date(), localTimeZone())} />
          )}
        </FlowItem>

        <FlowItem label="Who">
          {d ? (
            <Select<string>
              ariaLabel="Which agent runs it"
              value={d.botId}
              onChange={(v) => setDraft({ botId: v })}
              options={bots.map((b) => ({ value: b.id, label: b.name, glyph: <BotSigil id={b.id} name={b.name} size={16} />, ...(b.role ? { note: roleLine(b.role) } : {}) }))}
            />
          ) : (
            <BotLine
              bot={bot}
              note={others.length ? `With ${others.map((id) => botById(state, id)?.name ?? 'another agent').join(' and ')} on ${others.length === 1 ? 'a step' : 'some steps'}, marked below` : null}
            />
          )}
        </FlowItem>

        {steps ? (
          <>
            <FlowItem bare label="Does" node={<span className="flow__glyph"><Steps size={13} /></span>}>
              <p className="flow__detail">
                {steps.length} steps, in order. Each starts when the one before it is done, in the same thread.
              </p>
            </FlowItem>
            {d ? (
              <StepEditor steps={steps} onChange={setSteps} workflowBot={bot} bots={bots} toolSuggestions={toolSuggestions} />
            ) : (
              steps.map((s, i) => <StepRead key={s.id} step={s} index={i} workflowBotId={routine.botId} bots={state.bots} />)
            )}
          </>
        ) : (
          <FlowItem label="Does">
            {d ? (
              <>
                <AutoGrow value={d.instructionMd} onChange={(instructionMd) => setDraft({ instructionMd })} aria-label="What it does" minRows={4} />
                <div className="recipe__split">
                  <button type="button" className="btn btn--sm" onClick={() => setDraft({ steps: splitIntoSteps(d.instructionMd) })}>
                    <Steps size={13} />
                    Split into steps
                  </button>
                  <span className="flow__detail">Step one is this instruction. Each step can have its own agent, tools and approval.</span>
                </div>
              </>
            ) : (
              <p className="flow__prose">{routine.instructionMd}</p>
            )}
          </FlowItem>
        )}

        <FlowItem label="Asks before">
          {asks ? (
            <FlowWords words={asks}>
              {asks.overrides.length ? (
                <ul className="flow__overrides">
                  {asks.overrides.map((o) => (
                    <li key={o.n}>
                      <span className="flow__override-step">
                        Step {o.n} · {o.title}
                      </span>
                      {o.words.charAt(0).toLowerCase() + o.words.slice(1)}
                    </li>
                  ))}
                </ul>
              ) : null}
              {edit && !steps ? <p className="flow__detail">Change it on the agent, or split this into steps and set it per step.</p> : null}
            </FlowWords>
          ) : (
            <FlowWords words={{ headline: 'Its agent was deleted', detail: 'Choose another agent to run it.' }} />
          )}
        </FlowItem>

        <FlowItem label="Posts to">
          {d ? (
            <Select<string>
              ariaLabel="Where it posts"
              value={d.postChannelId ?? ''}
              onChange={(v) => setDraft({ postChannelId: v || null })}
              options={[
                { value: '', label: `${bot?.name ?? 'The agent'}’s direct messages` },
                ...postChannels(state.channels, d.botId, d.postChannelId).map((c) => ({ value: c.id, label: displayChannelName(c.name) })),
              ]}
            />
          ) : (
            <FlowWords words={postsTo(channelById(state, channelId)?.name ?? null, bot?.name ?? 'The agent')} />
          )}
        </FlowItem>

        <FlowItem label="If missed">
          {!cron ? (
            <FlowWords words={{ headline: 'Nothing to miss', detail: 'Without a schedule it only runs when you run it.' }} />
          ) : d ? (
            <CatchUpPicker value={d.catchUp} onChange={(catchUp) => setDraft({ catchUp })} />
          ) : (
            <FlowWords words={catchUpWords(routine.catchUp)} />
          )}
        </FlowItem>
      </Flow>
    </div>
  );
}

function CatchUpPicker({ value, onChange }: { value: RoutineDraft['catchUp']; onChange: (v: RoutineDraft['catchUp']) => void }): JSX.Element {
  const seg = useSlidingIndicator<HTMLDivElement>(value);
  const line = CATCH_UP.find((c) => c.value === value)?.line ?? '';
  return (
    <>
      <div className="segmented recipe__catchup" role="radiogroup" aria-label="If a run is missed while the computer sleeps" ref={seg}>
        {CATCH_UP.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value === c.value}
            className={`segmented__btn${value === c.value ? ' is-on' : ''}`}
            onClick={() => onChange(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
      <p className="flow__detail recipe__catchup-line" aria-live="polite">
        {line}
      </p>
    </>
  );
}
