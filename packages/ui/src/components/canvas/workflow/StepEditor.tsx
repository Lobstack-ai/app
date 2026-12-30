import { useEffect, useRef, useState } from 'react';
import { MAX_WORKFLOW_STEPS, type ApprovalPolicy, type Bot, type WorkflowStep } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { BotSigil } from '../../Sigil.js';
import { Select } from '../../Select.js';
import { OverflowMenu } from '../../Menu.js';
import { ArrowUp, CopyIcon, Cross, Grip, Plus, Trash } from '../../Icon.js';
import { AutoGrow, ChipPopover, FlowItem } from './parts.js';
import { STEP_APPROVALS, approvalSentence, firstLine, stepTitle } from './recipe.js';
import {
  canAdd,
  dropIndex,
  duplicateStep,
  insertStep,
  moveBy,
  moveStep,
  removeStep,
  restoreStep,
  stepProblems,
} from './steps.js';
import { roleLine } from '../../../lib/format.js';

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

/** A step in the recipe: its title, what it does, and only the controls that say something. */
export function StepRead({
  step,
  index,
  workflowBotId,
  bots,
}: {
  step: WorkflowStep;
  index: number;
  workflowBotId: string;
  bots: Bot[];
}): JSX.Element {
  const other = step.botId && step.botId !== workflowBotId ? bots.find((b) => b.id === step.botId) : undefined;
  return (
    <FlowItem
      className="wfs"
      node={<span className="flow__num">{index + 1}</span>}
      aside={
        other ? (
          <span className="wfs__bot">
            <BotSigil id={other.id} name={other.name} size={16} />
            {other.name}
          </span>
        ) : undefined
      }
    >
      <p className="wfs__title">{stepTitle(step, index)}</p>
      <p className="wfs__text">{step.instructionMd}</p>
      {step.onlyIf || step.forEach || step.approval || step.toolAllowlist ? (
        <dl className="wfs__conds">
          {step.onlyIf ? (
            <div>
              <dt>Only if</dt>
              <dd>{step.onlyIf}</dd>
            </div>
          ) : null}
          {step.forEach ? (
            <div>
              <dt>For each</dt>
              <dd>{step.forEach}</dd>
            </div>
          ) : null}
          {step.approval ? (
            <div>
              <dt>Approval</dt>
              <dd>{approvalSentence(step.approval)}</dd>
            </div>
          ) : null}
          {step.toolAllowlist ? (
            <div>
              <dt>Tools</dt>
              <dd>{step.toolAllowlist.length ? step.toolAllowlist.join(', ') : 'None'}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </FlowItem>
  );
}

/* ------------------------------------------------------------------ */
/* Edit                                                                */
/* ------------------------------------------------------------------ */

interface Drag {
  id: string;
  from: number;
  to: number;
  dy: number;
  /** The dragged card's height plus the gap: how far the others step aside. */
  shift: number;
  /** Released: gliding into its slot before the list is reordered. */
  dropping: boolean;
}

/**
 * The workflow's steps as editable cards (W2).
 *
 * Reorder by dragging the handle: the card follows the pointer and the others
 * slide aside to show where it will land, all with transforms, so nothing
 * reflows until the drop and the list never jumps. The same moves are in each
 * card's menu (Move up, Move down) for the keyboard, and on the handle itself
 * with the arrow keys.
 */
export function StepEditor({
  steps,
  onChange,
  workflowBot,
  bots,
  toolSuggestions,
}: {
  steps: WorkflowStep[];
  onChange: (next: WorkflowStep[] | ((prev: WorkflowStep[]) => WorkflowStep[])) => void;
  workflowBot: Bot | undefined;
  bots: Bot[];
  toolSuggestions: string[];
}): JSX.Element {
  const actions = useActions();
  const items = useRef(new Map<string, HTMLLIElement>());
  const geo = useRef<{ startY: number; center: number; mids: number[]; tops: number[]; heights: number[]; gap: number; listTop: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [settling, setSettling] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const problems = stepProblems(steps);
  const full = !canAdd(steps);

  // A new step's instruction gets the caret, so adding one is one click, then typing.
  useEffect(() => {
    if (!focusId) return;
    items.current.get(focusId)?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
    setFocusId(null);
  }, [focusId, steps]);

  const set = (id: string, patch: Partial<WorkflowStep>): void =>
    onChange((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  const add = (at: number): void => {
    if (full) return;
    const next = insertStep(steps, at);
    onChange(next);
    setFocusId(next[Math.min(at, next.length - 1)]!.id);
  };

  const remove = (id: string): void => {
    const { steps: next, removed } = removeStep(steps, id);
    if (!removed) return;
    onChange(next);
    actions.store.toast('info', `Removed “${stepTitle(removed.step, removed.index)}”.`, {
      label: 'Undo',
      run: () => onChange((prev) => restoreStep(prev, removed)),
    });
  };

  /* ---- drag ------------------------------------------------------- */

  const begin = (e: React.PointerEvent<HTMLButtonElement>, id: string, index: number): void => {
    if (e.button !== 0 || steps.length < 2) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const rects = steps.map((s) => items.current.get(s.id)!.getBoundingClientRect());
    const me = rects[index]!;
    const gap = rects.length > 1 ? Math.max(0, (rects[1]!.top - rects[0]!.bottom)) : 12;
    geo.current = {
      startY: e.clientY,
      center: me.top + me.height / 2,
      mids: rects.filter((_, i) => i !== index).map((r) => r.top + r.height / 2),
      tops: rects.map((r) => r.top),
      heights: rects.map((r) => r.height),
      gap,
      listTop: items.current.get(id)!.parentElement!.getBoundingClientRect().top,
    };
    setDrag({ id, from: index, to: index, dy: 0, shift: me.height + gap, dropping: false });
  };

  const move = (e: React.PointerEvent): void => {
    const g = geo.current;
    if (!drag || !g || drag.dropping) return;
    const dy = e.clientY - g.startY;
    setDrag({ ...drag, dy, to: dropIndex(g.center + dy, g.mids) });
  };

  const end = (): void => {
    const g = geo.current;
    if (!drag || !g || drag.dropping) return;
    const { from, to } = drag;
    if (from === to) {
      setDrag({ ...drag, dy: 0, dropping: true });
      globalThis.setTimeout(() => setDrag(null), 180);
      return;
    }
    // Glide into the slot it will have, then reorder underneath without animating.
    setDrag({ ...drag, dy: slotOffset(from, to), dropping: true });
    globalThis.setTimeout(() => {
      setSettling(true);
      onChange((prev) => moveStep(prev, from, to));
      setDrag(null);
      globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(() => setSettling(false)));
    }, 180);
  };

  /** How far from its own place the card's new place is, for a move from `from` to `to`. */
  const slotOffset = (from: number, to: number): number => {
    const g = geo.current;
    if (!g || from === to) return 0;
    return to > from
      ? g.heights.slice(from + 1, to + 1).reduce((a, h) => a + h + g.gap, 0)
      : -g.heights.slice(to, from).reduce((a, h) => a + h + g.gap, 0);
  };

  const offset = (i: number, id: string): number => {
    if (!drag) return 0;
    if (id === drag.id) return drag.dy;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -drag.shift;
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return drag.shift;
    return 0;
  };

  /** A card's number while a drag is under way: the place it will have if dropped now. */
  const shown = (i: number, id: string): number => {
    if (!drag) return i;
    if (id === drag.id) return drag.to;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return i - 1;
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return i + 1;
    return i;
  };

  const botOptions = [
    {
      value: '',
      label: `The workflow’s agent${workflowBot ? ` (${workflowBot.name})` : ''}`,
      glyph: <BotSigil id={workflowBot?.id} name={workflowBot?.name} size={16} />,
    },
    ...bots.map((b) => ({ value: b.id, label: b.name, glyph: <BotSigil id={b.id} name={b.name} size={16} />, ...(b.role ? { note: roleLine(b.role) } : {}) })),
  ];

  return (
    <>
      {steps.map((step, i) => {
        const bot = step.botId ? bots.find((b) => b.id === step.botId) : undefined;
        const lifted = drag?.id === step.id;
        const problem = problems[step.id];
        const approval = STEP_APPROVALS.find((a) => a.value === step.approval) ?? STEP_APPROVALS[0]!;
        return (
          <li
            key={step.id}
            ref={(el) => {
              if (el) items.current.set(step.id, el);
              else items.current.delete(step.id);
            }}
            className={`flow__item wfs wfs--edit${lifted ? ' is-lifted' : ''}${drag && !lifted ? ' is-shifting' : ''}${settling ? ' is-settling' : ''}${lifted && drag?.dropping ? ' is-dropping' : ''}`}
            style={drag ? { transform: `translateY(${offset(i, step.id)}px)` } : undefined}
          >
            {i > 0 && !full && !drag ? (
              <button type="button" className="flow__insert" aria-label={`Add a step before step ${i + 1}`} onClick={() => add(i)}>
                <Plus size={11} />
              </button>
            ) : null}
            <span className="flow__node flow__node--custom">
              <span className="flow__num">{shown(i, step.id) + 1}</span>
            </span>
            <div className="flow__card">
              <div className="wfs__head">
                <button
                  type="button"
                  className="wfs__grip"
                  aria-label={`Move ${stepTitle(step, i)}. Arrow keys move it up or down.`}
                  disabled={steps.length < 2}
                  onPointerDown={(e) => begin(e, step.id, i)}
                  onPointerMove={move}
                  onPointerUp={end}
                  onPointerCancel={end}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      onChange(moveBy(steps, step.id, e.key === 'ArrowUp' ? -1 : 1));
                      const target = e.currentTarget;
                      globalThis.requestAnimationFrame(() => target.focus());
                    }
                  }}
                >
                  <Grip size={14} />
                </button>
                <input
                  className="wfs__title-input"
                  value={step.title}
                  placeholder={`Step ${i + 1}`}
                  aria-label={`Step ${i + 1} title`}
                  onChange={(e) => set(step.id, { title: e.currentTarget.value })}
                />
                <OverflowMenu
                  label={`More for ${stepTitle(step, i)}`}
                  items={[
                    ...(i > 0 ? [{ label: 'Move up', glyph: <ArrowUp size={14} />, onSelect: () => onChange(moveBy(steps, step.id, -1)) }] : []),
                    ...(i < steps.length - 1
                      ? [{ label: 'Move down', glyph: <ArrowUp size={14} style={{ transform: 'rotate(180deg)' }} />, onSelect: () => onChange(moveBy(steps, step.id, 1)) }]
                      : []),
                    ...(!full ? [{ label: 'Duplicate', glyph: <CopyIcon size={14} />, onSelect: () => onChange(duplicateStep(steps, step.id)) }] : []),
                    ...(steps.length > 1 ? [{ label: 'Remove', glyph: <Trash size={14} />, onSelect: () => remove(step.id) }] : []),
                  ]}
                />
              </div>
              <AutoGrow
                value={step.instructionMd}
                onChange={(instructionMd) => set(step.id, { instructionMd })}
                placeholder="What this step does, in plain words."
                aria-label={`Step ${i + 1} instruction`}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `${step.id}-problem` : undefined}
              />
              {problem ? (
                <p className="wfs__problem" id={`${step.id}-problem`}>
                  {problem}
                </p>
              ) : null}
              <div className="wfs__chips">
                <ChipPopover
                  name="Agent"
                  set={Boolean(step.botId)}
                  glyph={<BotSigil id={bot?.id ?? workflowBot?.id} name={bot?.name ?? workflowBot?.name} size={14} />}
                  value={(bot ?? workflowBot)?.name ?? 'Deleted'}
                >
                  {() => (
                    <>
                      <p className="wf-pop__title">Which agent does this step</p>
                      <Select<string>
                        ariaLabel="Agent for this step"
                        value={step.botId ?? ''}
                        onChange={(v) => set(step.id, { botId: v || null })}
                        options={botOptions}
                      />
                      <p className="wf-pop__hint">It works in the same conversation and reads what the steps before it said.</p>
                    </>
                  )}
                </ChipPopover>
                <ToolsChip step={step} suggestions={toolSuggestions} botName={bot?.name ?? workflowBot?.name ?? 'the agent'} onChange={(toolAllowlist) => set(step.id, { toolAllowlist })} />
                <ChipPopover name="Approval" set={step.approval !== null} value={approval.chip}>
                  {(close) => (
                    <>
                      <p className="wf-pop__title">Before this step changes anything</p>
                      <div className="wf-pop__radios" role="radiogroup" aria-label="Approval for this step">
                        {STEP_APPROVALS.map((a) => (
                          <label key={a.value ?? 'own'} className="wf-radio">
                            <input
                              type="radio"
                              name={`${step.id}-approval`}
                              checked={step.approval === a.value}
                              onChange={() => {
                                set(step.id, { approval: a.value as ApprovalPolicy | null });
                                close();
                              }}
                            />
                            <span>{a.value === null ? `${a.label}${(bot ?? workflowBot) ? `: ${approvalSentence((bot ?? workflowBot)!.approvalPolicy).toLowerCase()}` : ''}` : a.label}</span>
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                </ChipPopover>
                <ProseChip
                  name="Only if"
                  empty="Always"
                  value={step.onlyIf}
                  placeholder="the research found at least one new company"
                  hint="Its agent reads this before it starts and skips the step when it does not hold."
                  onChange={(onlyIf) => set(step.id, { onlyIf })}
                />
                <ProseChip
                  name="For each"
                  empty="Once"
                  value={step.forEach}
                  placeholder="each row of Leads where Status is New"
                  hint="The step runs once per item, in order."
                  onChange={(forEach) => set(step.id, { forEach })}
                />
              </div>
            </div>
          </li>
        );
      })}
      {drag && geo.current ? (
        // Where it will land: a dashed outline the card's size, gliding from slot to slot while the card follows the pointer.
        <li
          className="wfs__slot"
          aria-hidden="true"
          style={{
            height: geo.current.heights[drag.from],
            transform: `translateY(${geo.current.tops[drag.from]! - geo.current.listTop + slotOffset(drag.from, drag.to)}px)`,
          }}
        />
      ) : null}
      <li className="flow__item flow__item--bare flow__item--add">
        <span className="flow__node" aria-hidden="true">
          <span className="flow__dot flow__dot--hollow" />
        </span>
        <div className="flow__card">
          {full ? (
            <p className="flow__detail">A workflow has at most {MAX_WORKFLOW_STEPS} steps. Remove one to add another.</p>
          ) : (
            <button type="button" className="btn btn--sm btn--quiet wfs__add" onClick={() => add(steps.length)}>
              <Plus size={12} />
              Add step
            </button>
          )}
        </div>
      </li>
    </>
  );
}

function ProseChip({
  name,
  empty,
  value,
  placeholder,
  hint,
  onChange,
}: {
  name: string;
  empty: string;
  value: string | null;
  placeholder: string;
  hint: string;
  onChange: (v: string | null) => void;
}): JSX.Element {
  const [text, setText] = useState(value ?? '');
  useEffect(() => setText(value ?? ''), [value]);
  const commit = (): void => onChange(text.trim() ? text.trim() : null);
  return (
    <ChipPopover name={name} set={Boolean(value)} value={value ? firstLine(value, 28) : empty}>
      {(close) => (
        <>
          <p className="wf-pop__title">{name}…</p>
          <AutoGrow
            value={text}
            onChange={setText}
            placeholder={placeholder}
            aria-label={name}
            minRows={2}
          />
          <p className="wf-pop__hint">{hint}</p>
          <div className="wf-pop__actions">
            {value ? (
              <button
                type="button"
                className="btn btn--sm btn--quiet"
                onClick={() => {
                  onChange(null);
                  close();
                }}
              >
                Clear
              </button>
            ) : null}
            <span className="wf-pop__spacer" />
            <button
              type="button"
              className="btn btn--sm btn--primary"
              onClick={() => {
                commit();
                close();
              }}
            >
              Done
            </button>
          </div>
        </>
      )}
    </ChipPopover>
  );
}

function ToolsChip({
  step,
  suggestions,
  botName,
  onChange,
}: {
  step: WorkflowStep;
  suggestions: string[];
  botName: string;
  onChange: (tools: string[] | null) => void;
}): JSX.Element {
  const [typed, setTyped] = useState('');
  const list = step.toolAllowlist;
  const listId = `${step.id}-tools`;
  const add = (): void => {
    const name = typed.trim();
    if (!name) return;
    onChange([...new Set([...(list ?? []), name])]);
    setTyped('');
  };
  return (
    <ChipPopover name="Tools" set={list !== null} value={list === null ? 'All' : `${list.length} only`}>
      {() => (
        <>
          <p className="wf-pop__title">Which tools this step may use</p>
          <div className="wf-pop__radios" role="radiogroup" aria-label="Tools for this step">
            <label className="wf-radio">
              <input type="radio" name={`${step.id}-tools-mode`} checked={list === null} onChange={() => onChange(null)} />
              <span>All of {botName}’s tools</span>
            </label>
            <label className="wf-radio">
              <input type="radio" name={`${step.id}-tools-mode`} checked={list !== null} onChange={() => onChange(list ?? [])} />
              <span>Only these</span>
            </label>
          </div>
          {list !== null ? (
            <>
              {list.length ? (
                <ul className="wf-tags">
                  {list.map((t) => (
                    <li key={t} className="wf-tag">
                      <span>{t}</span>
                      <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(list.filter((x) => x !== t))}>
                        <Cross size={10} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="wf-pop__hint">None yet: the step can only think and write.</p>
              )}
              <datalist id={listId}>
                {suggestions.filter((s) => !list.includes(s)).map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
              <input
                className="field field--mono"
                list={listId}
                placeholder="gmail/create_draft"
                aria-label="Add a tool"
                value={typed}
                onChange={(e) => setTyped(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
              />
            </>
          ) : null}
        </>
      )}
    </ChipPopover>
  );
}
