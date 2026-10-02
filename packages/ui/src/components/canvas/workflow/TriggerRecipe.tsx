import { useMemo } from 'react';
import { fieldNames, sampleEvent, TRIGGER_CAPS, type Id, type Trigger } from '@harness/core';
import { useAppState } from '../../../state/app.js';
import { botById, channelById } from '../../../state/store.js';
import { FilterEditor, SourceSettings, type Draft as TriggerDraft } from '../../../views/Triggers.js';
import { Select } from '../../Select.js';
import { BotSigil } from '../../Sigil.js';
import { AutoGrow, Flow, FlowItem, FlowWords } from './parts.js';
import { postsTo, triggerAsks, triggerWhen } from './recipe.js';
import { BotLine, postChannels } from './RoutineRecipe.js';

/*
 * A trigger as its recipe: when, who, does, asks before, posts to. There is
 * no "if missed" -- an event that arrives while the app is closed waits on
 * lobstack.ai or is picked up by the next check -- and "asks before" is a
 * fact rather than a setting, because a trigger runs with nobody watching.
 *
 * Edit mode uses the Triggers page's own source settings and filter editor,
 * so the two places cannot describe a source two different ways.
 */

export interface TriggerEdit {
  base: Trigger;
  draft: TriggerDraft;
}

/** The instruction with its `{{fields}}` marked, so the event's parts are visible as such. */
function Template({ text }: { text: string }): JSX.Element {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <p className="flow__prose">
      {parts.map((p, i) =>
        /^\{\{[^}]+\}\}$/.test(p) ? (
          <code key={i} className="flow__field">
            {p}
          </code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

export function TriggerRecipe({
  trigger,
  edit,
  onEdit,
  tables,
  signedIn,
}: {
  trigger: Trigger;
  edit: TriggerEdit | null;
  onEdit: (fn: (e: TriggerEdit) => TriggerEdit) => void;
  tables: Array<{ id: Id; name: string }>;
  signedIn: boolean;
}): JSX.Element {
  const state = useAppState();
  const bots = state.bots.filter((b) => !b.archived);
  const d = edit?.draft;
  const bot = botById(state, d ? d.botId : trigger.botId);
  const set = (patch: Partial<TriggerDraft>): void => onEdit((e) => ({ ...e, draft: { ...e.draft, ...patch } }));
  const sample = useMemo(() => (d?.source ? sampleEvent(d.source, d.config) : null), [d?.source, d?.config]);
  const entry = state.triggerCatalog.find((e) => e.kind === trigger.kind);
  const c = trigger.config ?? {};
  const names = {
    ...(typeof c.tableId === 'string' ? { table: tables.find((x) => x.id === c.tableId)?.name ?? 'a table' } : {}),
    ...(typeof c.connectorId === 'string' ? { connector: state.connectors.find((x) => x.id === c.connectorId)?.label ?? 'a connector' } : {}),
    ...(typeof c.watchBotId === 'string' && c.watchBotId ? { watchBot: botById(state, c.watchBotId)?.name ?? 'a bot' } : {}),
  };
  const channelId = d ? d.postChannelId : trigger.postChannelId;
  const limits = d ?? trigger;

  return (
    <div className={`recipe${edit ? ' recipe--edit' : ''}`}>
      {d ? (
        <label className="recipe__name">
          <span className="sr-only">Name</span>
          <input className="recipe__name-input" value={d.name} placeholder={trigger.name} onChange={(e) => set({ name: e.currentTarget.value })} />
        </label>
      ) : null}
      <Flow label="What this trigger does">
        <FlowItem label="When">
          {d ? (
            <div className="recipe__form">
              <SourceSettings draft={d} set={set} tables={tables} signedIn={signedIn} />
              <p className="label recipe__sublabel">Only when…</p>
              <FilterEditor draft={d} set={set} fields={sample ? fieldNames(sample) : []} />
            </div>
          ) : (
            <FlowWords words={triggerWhen(trigger, names, entry?.title ?? null)} />
          )}
        </FlowItem>

        <FlowItem label="Who">
          {d ? (
            <Select<string>
              ariaLabel="Which bot does the work"
              value={d.botId}
              onChange={(botId) => set({ botId, postChannelId: null })}
              options={bots.map((b) => ({ value: b.id, label: b.name, glyph: <BotSigil id={b.id} name={b.name} size={16} />, ...(b.role ? { note: b.role } : {}) }))}
            />
          ) : (
            <BotLine bot={bot} />
          )}
        </FlowItem>

        <FlowItem label="Does">
          {d ? (
            <AutoGrow value={d.template} onChange={(template) => set({ template, templateTouched: true })} aria-label="What the bot is told each time" minRows={4} />
          ) : (
            <Template text={trigger.instructionMd} />
          )}
        </FlowItem>

        <FlowItem label="Asks before">
          <FlowWords words={triggerAsks(limits)} />
          {d ? (
            <div className="recipe__limits">
              <label className="stack">
                <span className="label">At most, per minute</span>
                <input
                  className="field field--short"
                  type="number"
                  min={1}
                  max={TRIGGER_CAPS.perMinute}
                  value={d.maxPerMinute}
                  onChange={(e) => set({ maxPerMinute: Math.max(1, Math.min(TRIGGER_CAPS.perMinute, Number(e.currentTarget.value) || 1)) })}
                />
              </label>
              <label className="stack">
                <span className="label">At most, per day</span>
                <input
                  className="field field--short"
                  type="number"
                  min={1}
                  max={TRIGGER_CAPS.perDay}
                  value={d.maxPerDay}
                  onChange={(e) => set({ maxPerDay: Math.max(1, Math.min(TRIGGER_CAPS.perDay, Number(e.currentTarget.value) || 1)) })}
                />
              </label>
            </div>
          ) : null}
        </FlowItem>

        <FlowItem label="Posts to">
          {d ? (
            <Select<string>
              ariaLabel="Where it posts"
              value={d.postChannelId ?? ''}
              onChange={(v) => set({ postChannelId: v || null })}
              options={[
                { value: '', label: `${bot?.name ?? 'The bot'}’s direct messages, a new thread each time` },
                ...postChannels(state.channels, d.botId, d.postChannelId).map((ch) => ({ value: ch.id, label: `#${ch.name.replace(/^#/, '')}` })),
              ]}
            />
          ) : (
            <FlowWords words={postsTo(channelById(state, channelId)?.name ?? null, bot?.name ?? 'The bot')} />
          )}
        </FlowItem>
      </Flow>
    </div>
  );
}
