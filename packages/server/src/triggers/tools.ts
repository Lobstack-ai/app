import {
  describeTrigger,
  normaliseFilter,
  normaliseTriggerConfig,
  TRIGGER_CAPS,
  TRIGGER_SOURCES,
  type Id,
  type LocalToolSpec,
  type Trigger,
  type TriggerSource,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from '../bus.js';
import { createTrigger, removeTrigger, updateTrigger, type TriggerServiceDeps } from './service.js';

/**
 * A bot setting up a trigger because the person asked it to.
 *
 * `create_trigger`, `update_trigger` and `delete_trigger` are persistent
 * configuration: they decide what runs later with nobody watching. So:
 *
 *   - they ALWAYS ask, with a card that says in plain words what will fire,
 *     on what, which bot, what it will be told, and its limits -- even on a
 *     bot set to "Never ask" (`applyApprovalPolicy`, kind `trigger`);
 *   - a run with nobody watching cannot use them at all -- refused by the
 *     policy, and refused again here in case an engine did not ask;
 *   - a trigger a bot makes starts OFF, unless the person chose "Approve and
 *     turn it on" on that card;
 *   - a webhook's address is never handed back to the model. It goes to the
 *     window (`trigger.issued`), shown once, like one a person made; the tool
 *     result says where the person can find it.
 *
 * `list_triggers` is read-only and returns no secrets and no addresses.
 */

export interface TriggerToolHost {
  /** Service deps for the workspace this bot is in. */
  service: TriggerServiceDeps;
}

export interface TriggerToolContext {
  store: Store;
  bus: EventBus;
  botId: Id;
  /** The run making the call, read at call time. */
  runId: () => Id;
  /** True when nobody is watching this run. */
  unattended: () => boolean;
  host: TriggerToolHost;
}

const SOURCE_LIST: readonly TriggerSource[] = TRIGGER_SOURCES.filter((s) => s !== 'github');

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function botName(store: Store, id: Id | null | undefined): string {
  return (id && store.bots.get(id)?.name) || 'an unknown agent';
}

function postWords(store: Store, botId: Id, channelId: unknown): string {
  if (typeof channelId === 'string' && channelId) {
    const channel = store.channels.get(channelId);
    return channel ? `#${channel.name.replace(/^#/, '')}, a new conversation each time` : 'a channel that does not exist';
  }
  return `${botName(store, botId)}’s direct messages, a new conversation each time`;
}

/** The card, in words. Every field a person would want before saying yes. */
function describeArgs(store: Store, callerBotId: Id, raw: unknown, current?: Trigger): string {
  const a = asObj(raw);
  const source = (current?.source ?? str(a.source)) as TriggerSource;
  const botId = str(a.bot_id) || current?.botId || callerBotId;
  let config: Record<string, unknown> = { ...(current?.config ?? {}), ...asObj(a.config) };
  try {
    config = normaliseTriggerConfig(source, config) as Record<string, unknown>;
  } catch {
    /* shown as given; the call itself will refuse it */
  }
  let filter = current?.filter ?? { match: 'all' as const, conditions: [] };
  try {
    if (a.filter !== undefined) filter = normaliseFilter(a.filter);
  } catch {
    /* as above */
  }
  const names: { table?: string; connector?: string; watchBot?: string } = {};
  if (typeof config.tableId === 'string') names.table = store.tables.get(config.tableId)?.name ?? 'an unknown table';
  if (typeof config.connectorId === 'string') {
    const c = store.connectors.get(config.connectorId);
    names.connector = c?.label ?? 'an unknown connector';
  }
  if (typeof config.watchBotId === 'string' && config.watchBotId) names.watchBot = botName(store, config.watchBotId);
  const lines = describeTrigger({
    source: SOURCE_LIST.includes(source) ? source : 'webhook',
    config,
    filter,
    botName: botName(store, botId),
    postTo: postWords(store, botId, a.post_channel_id !== undefined ? a.post_channel_id : current?.postChannelId),
    maxPerMinute: Math.min(Number(a.max_per_minute ?? current?.maxPerMinute ?? TRIGGER_CAPS.perMinute) || TRIGGER_CAPS.perMinute, TRIGGER_CAPS.perMinute),
    maxPerDay: Math.min(Number(a.max_per_day ?? current?.maxPerDay ?? TRIGGER_CAPS.perDay) || TRIGGER_CAPS.perDay, TRIGGER_CAPS.perDay),
    names,
  });
  const prompt = str(a.prompt) || current?.instructionMd || '(the default for this kind of trigger)';
  return [
    `Name: ${str(a.name) || current?.name || '(none)'}`,
    ...lines.map(([k, v]) => `${k}: ${v}`),
    `It runs with nobody watching: no commands, no clicks on websites, no payments.`,
    '',
    'What the agent will be told:',
    prompt,
  ].join('\n');
}

function publicView(store: Store, t: Trigger): Record<string, unknown> {
  return {
    id: t.id,
    name: t.name,
    source: t.source,
    on: t.enabled,
    bot: botName(store, t.botId),
    config: t.source === 'github' ? { kind: t.kind, repo: t.repoFilter, login: t.actorLogin } : t.config,
    filter: t.filter,
    prompt: t.instructionMd.slice(0, 500),
    max_per_minute: t.maxPerMinute,
    max_per_day: t.maxPerDay,
    last_fired: t.lastRunAt,
    made_by: t.createdBy,
  };
}

const SOURCE_HELP =
  'source is one of: webhook (config {signature: "none"|"github"|"stripe"|"lobstack"}), ' +
  'folder (config {path, glob, change: "added"|"changed"|"both"}), ' +
  'table (config {tableId, change}), ' +
  'app (config {event: "run_failed"|"approval_waiting"|"spend_over", minutes?, dollars?, watchBotId?}), ' +
  'connector (config {connectorId, tool, args, everyMinutes}; read-only tools only), ' +
  'web (config {url, everyMinutes}). A schedule is a routine: use save_routine for that.';

export function buildTriggerTools(ctx: TriggerToolContext): LocalToolSpec[] {
  const { store } = ctx;
  /* An approval's "turn it on" is read once, for the call it was given to. */
  const usedChoices = new Set<Id>();

  const refuseUnattended = (): { ok: false; error: string } | null =>
    ctx.unattended()
      ? { ok: false, error: 'Triggers can only be set up while a person is here to approve it. Ask them next time they are.' }
      : null;

  const turnOnChosen = (): boolean => {
    const granted = store.approvals
      .listByRun(ctx.runId())
      .filter((a) => a.kind === 'trigger' && a.state === 'granted' && !usedChoices.has(a.id));
    const latest = granted[granted.length - 1];
    if (!latest) return false;
    usedChoices.add(latest.id);
    return latest.choice === 'turn_on';
  };

  const own = (id: unknown): Trigger | { error: string } => {
    const t = typeof id === 'string' ? store.triggers.get(id) : undefined;
    if (!t) return { error: 'There is no trigger with that id. Call list_triggers to see them.' };
    return t;
  };

  return [
    {
      name: 'list_triggers',
      description:
        'List this workspace’s triggers: what wakes each one, which agent it runs, whether it is on, and when it last fired. ' +
        'No addresses or secrets are included.',
      readOnly: true,
      parameters: { type: 'object', properties: {} },
      handler: async () => ({ ok: true, triggers: store.triggers.list().map((t) => publicView(store, t)) }),
    },
    {
      name: 'create_trigger',
      description:
        'Set up a trigger: something that wakes an agent when an event happens, with a prompt template. Only do this when the ' +
        'person asks for it. The person approves it on a card and decides whether it starts on. ' +
        SOURCE_HELP +
        ' The prompt can use {{body}}, {{json.some.path}}, {{headers.name}} and source fields such as {{path}}, {{row.Status}}, ' +
        '{{bot}}, {{error}}, {{changed}}. Values from the event reach the agent marked as untrusted. If you make a webhook, you ' +
        'will not be told its address; the person sees it in the app.',
      readOnly: false,
      kind: 'trigger',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short name, e.g. "New order from the shop".' },
          source: { type: 'string', enum: SOURCE_LIST },
          config: { type: 'object', description: 'The source’s settings. See the description.' },
          prompt: { type: 'string', description: 'What the agent is told each time, with {{fields}} from the event.' },
          bot_id: { type: 'string', description: 'Which agent runs it. Defaults to you.' },
          filter: {
            type: 'object',
            description:
              'Optional. {match: "all"|"any", conditions: [{field, op, value}]}; op is equals, not_equals, contains, not_contains, exists, matches, gt or lt.',
          },
          post_channel_id: { type: 'string', description: 'Optional channel id to post in; defaults to the agent’s direct messages.' },
          max_per_minute: { type: 'number', description: `At most ${TRIGGER_CAPS.perMinute}.` },
          max_per_day: { type: 'number', description: `At most ${TRIGGER_CAPS.perDay}.` },
        },
        required: ['name', 'source', 'config', 'prompt'],
      },
      intentionFor: (args) => `Set up a trigger: ${str(asObj(args).name) || 'unnamed'}`,
      targetFor: (args) => `trigger:new:${str(asObj(args).source)}:${str(asObj(args).name)}`,
      detailFor: (args) => describeArgs(store, ctx.botId, args),
      handler: async (args) => {
        const refused = refuseUnattended();
        if (refused) return refused;
        const a = asObj(args);
        const source = str(a.source) as TriggerSource;
        if (!SOURCE_LIST.includes(source)) return { ok: false, error: `source has to be one of ${SOURCE_LIST.join(', ')}.` };
        const enabled = turnOnChosen();
        try {
          const made = await createTrigger(
            ctx.host.service,
            {
              botId: str(a.bot_id) || ctx.botId,
              name: str(a.name),
              source,
              config: asObj(a.config),
              instructionMd: str(a.prompt),
              filter: a.filter,
              postChannelId: str(a.post_channel_id) || null,
              ...(a.max_per_minute !== undefined ? { maxPerMinute: Number(a.max_per_minute) } : {}),
              ...(a.max_per_day !== undefined ? { maxPerDay: Number(a.max_per_day) } : {}),
              enabled,
            },
            'bot',
          );
          if (made.url) {
            /* To the window, once. Never into the result: the model does not get the address. */
            ctx.bus.emit('trigger.issued', { triggerId: made.trigger.id, name: made.trigger.name, url: made.url });
          }
          return {
            ok: true,
            triggerId: made.trigger.id,
            on: made.trigger.enabled,
            note: [
              made.trigger.enabled
                ? 'It is on.'
                : 'It is off. The person can turn it on from the Triggers page when they are ready.',
              made.url ? 'Its webhook address is shown to the person in the app, not to you. Tell them to copy it from there.' : '',
              made.problem ?? '',
            ]
              .filter(Boolean)
              .join(' '),
          };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      },
    },
    {
      name: 'update_trigger',
      description:
        'Change a trigger: its name, prompt, filter, settings, limits, where it posts, or turn it on or off. The person ' +
        'approves each change. Use list_triggers first for the id.',
      readOnly: false,
      kind: 'trigger',
      parameters: {
        type: 'object',
        properties: {
          trigger_id: { type: 'string' },
          name: { type: 'string' },
          prompt: { type: 'string' },
          config: { type: 'object' },
          filter: { type: 'object' },
          on: { type: 'boolean', description: 'Turn it on (true) or off (false).' },
          post_channel_id: { type: 'string' },
          max_per_minute: { type: 'number' },
          max_per_day: { type: 'number' },
        },
        required: ['trigger_id'],
      },
      intentionFor: (args) => {
        const t = store.triggers.get(str(asObj(args).trigger_id));
        const on = asObj(args).on;
        return `${on === true ? 'Turn on' : on === false ? 'Turn off' : 'Change'} the trigger ${t?.name ?? str(asObj(args).trigger_id)}`;
      },
      targetFor: (args) => `trigger:${str(asObj(args).trigger_id)}`,
      detailFor: (args) => {
        const t = store.triggers.get(str(asObj(args).trigger_id));
        if (!t) throw new Error('There is no trigger with that id. Call list_triggers to see them.');
        const on = asObj(args).on;
        return `${on === true ? 'After this it will be ON.\n' : on === false ? 'After this it will be OFF.\n' : ''}${describeArgs(store, ctx.botId, args, t)}`;
      },
      handler: async (args) => {
        const refused = refuseUnattended();
        if (refused) return refused;
        const a = asObj(args);
        const found = own(a.trigger_id);
        if ('error' in found) return { ok: false, error: found.error };
        try {
          const t = updateTrigger(ctx.host.service, found.id, {
            ...(a.name !== undefined ? { name: str(a.name) } : {}),
            ...(a.prompt !== undefined ? { instructionMd: str(a.prompt) } : {}),
            ...(a.config !== undefined ? { config: asObj(a.config) } : {}),
            ...(a.filter !== undefined ? { filter: a.filter } : {}),
            ...(typeof a.on === 'boolean' ? { enabled: a.on } : {}),
            ...(a.post_channel_id !== undefined ? { postChannelId: str(a.post_channel_id) || null } : {}),
            ...(a.max_per_minute !== undefined ? { maxPerMinute: Number(a.max_per_minute) } : {}),
            ...(a.max_per_day !== undefined ? { maxPerDay: Number(a.max_per_day) } : {}),
          });
          return { ok: true, trigger: publicView(store, t) };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) };
        }
      },
    },
    {
      name: 'delete_trigger',
      description: 'Remove a trigger for good. The person approves it. Threads it already started stay.',
      readOnly: false,
      kind: 'trigger',
      parameters: { type: 'object', properties: { trigger_id: { type: 'string' } }, required: ['trigger_id'] },
      intentionFor: (args) => `Remove the trigger ${store.triggers.get(str(asObj(args).trigger_id))?.name ?? str(asObj(args).trigger_id)}`,
      targetFor: (args) => `trigger:${str(asObj(args).trigger_id)}`,
      detailFor: (args) => {
        const t = store.triggers.get(str(asObj(args).trigger_id));
        if (!t) throw new Error('There is no trigger with that id. Call list_triggers to see them.');
        return `This removes it for good.\n${describeArgs(store, ctx.botId, {}, t)}`;
      },
      handler: async (args) => {
        const refused = refuseUnattended();
        if (refused) return refused;
        const found = own(asObj(args).trigger_id);
        if ('error' in found) return { ok: false, error: found.error };
        const out = await removeTrigger(ctx.host.service, found.id);
        return { ok: true, removed: found.name, ...(out.problem ? { note: out.problem } : {}) };
      },
    },
  ];
}

