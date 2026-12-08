import { statSync } from 'node:fs';
import {
  clampCap,
  defaultTemplate,
  ErrorCodes,
  newId,
  normaliseFilter,
  normaliseTriggerConfig,
  ProtocolError,
  TEMPLATE_LIMITS,
  TRIGGER_CAPS,
  TriggerConfigError,
  triggerEntry,
  type AppConfig,
  type ConnectorCheckConfig,
  type FolderConfig,
  type Id,
  type TableConfig,
  type Trigger,
  type TriggerFilter,
  type TriggerKind,
  type TriggerSource,
  type WebhookConfig,
} from '@harness/core';
import type { Store } from '@harness/store';
import type { EventBus } from '../bus.js';
import { mintTriggerSecret } from '../events.js';
import { channelProblem } from '../postTarget.js';
import type { MaybePromise } from '../serial.js';
import { rememberSecretForRedaction, type SecretVault } from '../vault.js';
import { describeInboxError, type InboxClient } from './inbox.js';

/**
 * Making, changing and removing triggers -- one set of rules, whoever asks.
 *
 * The Triggers screen and a bot's `create_trigger` both come through here, so
 * there is exactly one place that decides what a valid trigger is. The socket
 * does no runtime validation of params (the types are erased), and a bot's
 * arguments are model output, so every field is checked as if hostile.
 */

export interface TriggerServiceDeps {
  store: Store;
  bus: EventBus;
  vault: SecretVault;
  /** A lobstack.ai inbox client when signed in, else null. */
  inbox: () => MaybePromise<InboxClient | null>;
  /** The daemon's own address for a GitHub hook, or null on a loopback daemon. */
  eventUrl: (triggerId: Id) => string | null;
  /** Something changed: re-read triggers (folder watchers) and wake the poller. */
  changed?: () => void;
}

export interface TriggerDraft {
  botId: Id;
  name: string;
  source?: TriggerSource;
  kind?: TriggerKind;
  instructionMd?: string;
  repoFilter?: string | null;
  actorLogin?: string | null;
  config?: Record<string, unknown>;
  filter?: TriggerFilter | unknown;
  postChannelId?: Id | null;
  maxPerMinute?: number;
  maxPerDay?: number;
  enabled?: boolean;
  signingSecret?: string | null;
  viaInbox?: boolean;
}

export interface CreatedTrigger {
  trigger: Trigger;
  /** GitHub's signing secret, shown once. Empty for every other source. */
  secret: string;
  /** Where to send it, shown once. */
  url: string | null;
  /** Something the person still has to do, in a sentence. */
  problem: string | null;
}

const bad = (message: string): never => {
  throw new ProtocolError(ErrorCodes.BAD_REQUEST, message);
};

/** A GitHub login, or null. Shape-checked: it is compared against a payload. */
export function cleanLogin(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (!/^[A-Za-z0-9-]{1,39}$/.test(value)) bad(`"${value}" is not a GitHub username.`);
  return value;
}

/** `owner/name`, or null. */
export function cleanRepo(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (!/^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/.test(value)) {
    bad(`"${value}" is not a repository. Write it as owner/name.`);
  }
  return value;
}

function cleanName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!name) bad('An event needs a name.');
  if (name.length > 80) bad('Keep the name under 80 characters.');
  return name;
}

function cleanTemplate(raw: unknown, source: TriggerSource, config: Record<string, unknown>): string {
  const text = (typeof raw === 'string' ? raw : defaultTemplate(source, config)).trim();
  if (!text) bad('Say what the agent should do when it fires.');
  if (text.length > TEMPLATE_LIMITS.templateChars) bad(`Keep the prompt under ${TEMPLATE_LIMITS.templateChars} characters.`);
  return text;
}

function cleanSecret(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') return bad('The signing secret has to be text.');
  const value = raw.trim();
  if (!value) return null;
  if (value.length > 512 || /\s/.test(value)) bad('That does not look like a signing secret: one line, no spaces.');
  return value;
}

/**
 * The source's settings, checked against the settings rules AND this
 * workspace: the table, connector and bot it names exist, the folder is a
 * folder on this computer.
 */
export function checkConfig(store: Store, source: TriggerSource, raw: unknown): Record<string, unknown> {
  let config: Record<string, unknown>;
  try {
    config = normaliseTriggerConfig(source, raw) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof TriggerConfigError) return bad(err.message);
    throw err;
  }
  if (source === 'table') {
    const c = config as unknown as TableConfig;
    if (!store.tables.get(c.tableId)) bad('That table does not exist in this workspace.');
  }
  if (source === 'connector') {
    const c = config as unknown as ConnectorCheckConfig;
    if (!store.connectors.get(c.connectorId)) bad('That connector does not exist in this workspace.');
  }
  if (source === 'app') {
    const c = config as unknown as AppConfig;
    if (c.watchBotId) {
      const bot = store.bots.get(c.watchBotId);
      if (!bot || bot.archived) bad('The agent to watch does not exist.');
    }
  }
  if (source === 'folder') {
    const c = config as unknown as FolderConfig;
    let ok = false;
    try {
      ok = statSync(c.path).isDirectory();
    } catch {
      ok = false;
    }
    if (!ok) bad(`There is no folder at ${c.path} on this computer.`);
  }
  return config;
}

function checkBot(store: Store, botId: unknown): Id {
  const bot = typeof botId === 'string' ? store.bots.get(botId) : undefined;
  if (!bot || bot.archived) bad('That agent does not exist.');
  return bot!.id;
}

function cleanFilter(raw: unknown): TriggerFilter {
  try {
    return normaliseFilter(raw ?? { match: 'all', conditions: [] });
  } catch (err) {
    if (err instanceof TriggerConfigError) return bad(err.message);
    throw err;
  }
}

export async function createTrigger(
  deps: TriggerServiceDeps,
  draft: TriggerDraft,
  by: 'person' | 'bot',
): Promise<CreatedTrigger> {
  const { store, vault } = deps;
  const botId = checkBot(store, draft.botId);
  const name = cleanName(draft.name);
  const source: TriggerSource = draft.source ?? 'github';
  const postChannelId = draft.postChannelId ?? null;
  const channelIssue = channelProblem(store, botId, postChannelId);
  if (channelIssue) bad(channelIssue);
  const maxPerMinute = clampCap(draft.maxPerMinute ?? TRIGGER_CAPS.perMinute, TRIGGER_CAPS.perMinute);
  const maxPerDay = clampCap(draft.maxPerDay ?? TRIGGER_CAPS.perDay, TRIGGER_CAPS.perDay);
  const filter = cleanFilter(draft.filter);
  /* A bot's trigger starts off unless a person said otherwise on the approval card. */
  const enabled = by === 'bot' ? draft.enabled === true : draft.enabled !== false;
  const secretRef = `trigger:${newId('tev')}`;

  if (source === 'github') {
    const entry = draft.kind ? triggerEntry(draft.kind) : undefined;
    if (!entry) return bad('Choose which GitHub event: a CI run failed, an issue is assigned, or a review is requested.');
    const actorLogin = cleanLogin(draft.actorLogin);
    const repoFilter = cleanRepo(draft.repoFilter);
    if (entry.requires.actorLogin && !actorLogin) {
      bad(
        `"${entry.title}" has to say whose it is: without a GitHub login it cannot tell ` +
          `your issues from everybody else's, so it would never fire.`,
      );
    }
    if (entry.requires.repoFilter && !repoFilter) bad(`"${entry.title}" has to name a repository, as owner/name.`);

    /*
     * Through the inbox when asked: a desktop app has no address GitHub can
     * reach, and lobstack.ai does. The HMAC is GitHub's own and is checked here,
     * on this computer, exactly as on the direct route.
     */
    let inbox: { id: string; url: string } | null = null;
    if (draft.viaInbox) inbox = await makeInbox(deps, name);

    const secret = mintTriggerSecret();
    const trigger = store.triggers.create({
      botId,
      name,
      kind: entry.kind,
      source: 'github',
      instructionMd: cleanTemplate(draft.instructionMd ?? entry.instructionMd, 'github', {}),
      secretRef,
      toolAllowlist: [],
      repoFilter,
      actorLogin,
      filter,
      postChannelId,
      maxPerMinute,
      maxPerDay,
      createdBy: by,
      inboxId: inbox?.id ?? null,
      enabled,
    });
    await vault.put(trigger.secretRef, { secret });
    rememberSecretForRedaction(secret);
    announce(deps, trigger);
    return { trigger, secret, url: inbox?.url ?? deps.eventUrl(trigger.id), problem: null };
  }

  const config = checkConfig(store, source, draft.config);
  const instructionMd = cleanTemplate(draft.instructionMd, source, config);
  const signingSecret = cleanSecret(draft.signingSecret);
  let problem: string | null = null;
  let inbox: { id: string; url: string } | null = null;
  if (source === 'webhook') {
    const c = config as unknown as WebhookConfig;
    if (c.signature !== 'none' && !signingSecret) {
      problem = 'Add the sender’s signing secret on the Events page. Until then every event is refused.';
    }
    inbox = await makeInbox(deps, name);
  }

  const trigger = store.triggers.create({
    botId,
    name,
    kind: 'custom',
    source,
    instructionMd,
    secretRef,
    toolAllowlist: [],
    config,
    filter,
    postChannelId,
    maxPerMinute,
    maxPerDay,
    createdBy: by,
    inboxId: inbox?.id ?? null,
    enabled,
  });
  if (signingSecret) {
    await vault.put(trigger.secretRef, { secret: signingSecret });
    rememberSecretForRedaction(signingSecret);
  }
  /* A table trigger starts from now: the rows already there are not news. */
  if (source === 'table') store.triggers.setState(trigger.id, { mark: trigger.createdAt });
  announce(deps, trigger);
  return { trigger, secret: '', url: inbox?.url ?? null, problem };
}

async function makeInbox(deps: TriggerServiceDeps, name: string): Promise<{ id: string; url: string }> {
  const client = await deps.inbox();
  if (!client) {
    throw new ProtocolError(
      ErrorCodes.CONFLICT,
      'Webhooks arrive through lobstack.ai, so Log In with Lobstack first (Settings), then make the webhook.',
    );
  }
  try {
    const made = await client.createInbox(name);
    return { id: made.id, url: made.url };
  } catch (err) {
    throw new ProtocolError(ErrorCodes.CONFLICT, `lobstack.ai did not make the webhook address. ${describeInboxError(err)}`);
  }
}

function announce(deps: TriggerServiceDeps, trigger: Trigger): void {
  deps.bus.emit('trigger.updated', { trigger });
  deps.changed?.();
}

export interface TriggerPatch {
  name?: string;
  instructionMd?: string;
  repoFilter?: string | null;
  actorLogin?: string | null;
  enabled?: boolean;
  config?: Record<string, unknown>;
  filter?: TriggerFilter | unknown;
  postChannelId?: Id | null;
  maxPerMinute?: number;
  maxPerDay?: number;
  botId?: Id;
  signingSecret?: string | null;
}

export async function updateTrigger(deps: TriggerServiceDeps, triggerId: Id, p: TriggerPatch): Promise<Trigger> {
  const { store } = deps;
  const current = store.triggers.get(triggerId);
  if (!current) return bad('No such event.');
  const patch: Parameters<typeof store.triggers.update>[1] = {};

  if (p.name !== undefined) patch.name = cleanName(p.name);
  if (p.botId !== undefined) patch.botId = checkBot(store, p.botId);
  if (p.instructionMd !== undefined) patch.instructionMd = cleanTemplate(p.instructionMd, current.source, current.config);
  if (p.filter !== undefined) patch.filter = cleanFilter(p.filter);
  if (p.maxPerMinute !== undefined) patch.maxPerMinute = clampCap(p.maxPerMinute, TRIGGER_CAPS.perMinute);
  if (p.maxPerDay !== undefined) patch.maxPerDay = clampCap(p.maxPerDay, TRIGGER_CAPS.perDay);
  if (p.postChannelId !== undefined || p.botId !== undefined) {
    const channel = p.postChannelId !== undefined ? p.postChannelId : current.postChannelId;
    const issue = channelProblem(store, patch.botId ?? current.botId, channel);
    if (issue) bad(issue);
    patch.postChannelId = channel ?? null;
  }

  if (current.source === 'github') {
    const entry = triggerEntry(current.kind);
    if (p.repoFilter !== undefined) patch.repoFilter = cleanRepo(p.repoFilter);
    if (p.actorLogin !== undefined) patch.actorLogin = cleanLogin(p.actorLogin);
    /* The same rule as on create, so an edit cannot reach a state create refuses. */
    if (entry?.requires.actorLogin && patch.actorLogin === null) {
      bad('This kind of event cannot tell whose it is without a GitHub login.');
    }
  } else if (p.config !== undefined) {
    const merged = { ...current.config, ...(p.config ?? {}) };
    patch.config = checkConfig(store, current.source, merged);
    if (current.source === 'table' && (patch.config as { tableId?: unknown }).tableId !== current.config.tableId) {
      store.triggers.setState(current.id, { mark: new Date().toISOString() });
    }
    if (current.source === 'connector' || current.source === 'web') {
      /* A different question: forget the old answer and look again soon. */
      store.triggers.setState(current.id, {});
      patch.nextCheckAt = null;
    }
  }

  if (p.signingSecret !== undefined) {
    const secret = cleanSecret(p.signingSecret);
    if (secret) {
      await deps.vault.put(current.secretRef, { secret });
      rememberSecretForRedaction(secret);
    } else if (current.source !== 'github') {
      await deps.vault.remove(current.secretRef);
    }
  }

  if (p.enabled !== undefined) {
    if (p.enabled) {
      const bot = store.bots.get(patch.botId ?? current.botId);
      if (!bot || bot.archived) {
        throw new ProtocolError(ErrorCodes.CONFLICT, 'The agent this event ran was deleted. Choose another agent, then turn it on.');
      }
    }
    patch.enabled = p.enabled;
  }

  const trigger = store.triggers.update(current.id, patch);
  announce(deps, trigger);
  return trigger;
}

export async function removeTrigger(deps: TriggerServiceDeps, triggerId: Id): Promise<{ ok: true; problem: string | null }> {
  const trigger = deps.store.triggers.get(triggerId);
  if (!trigger) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'No such event.');
  /* The secret goes with it. A credential nothing points at is one nobody will ever rotate. */
  await deps.vault.remove(trigger.secretRef);
  deps.store.triggers.remove(trigger.id);
  deps.bus.emit('trigger.removed', { triggerId: trigger.id });
  deps.changed?.();
  let problem: string | null = null;
  if (trigger.inboxId) {
    /* Revoke the address too, so nothing keeps posting into a queue nobody reads. */
    const client = await deps.inbox();
    try {
      if (!client) throw new Error('not signed in');
      await client.remove(trigger.inboxId);
    } catch {
      problem = 'The event is gone. Its lobstack.ai address could not be switched off just now; it stops being read either way.';
    }
  }
  return { ok: true, problem };
}

export async function rotateUrl(deps: TriggerServiceDeps, triggerId: Id): Promise<{ url: string }> {
  const trigger = deps.store.triggers.get(triggerId);
  if (!trigger) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'No such event.');
  if (!trigger.inboxId) bad('This event does not receive webhooks through lobstack.ai.');
  const client = await deps.inbox();
  if (!client) throw new ProtocolError(ErrorCodes.CONFLICT, 'Log In with Lobstack first (Settings).');
  try {
    return await client.rotate(trigger.inboxId!);
  } catch (err) {
    throw new ProtocolError(ErrorCodes.CONFLICT, `lobstack.ai did not make a new address. ${describeInboxError(err)}`);
  }
}
