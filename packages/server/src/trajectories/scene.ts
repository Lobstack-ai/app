/**
 * One place to set a trajectory up: agents, a policy, a connector, an engine.
 *
 * Built on the trigger kit (`makeKit`): a real store, bus and orchestrator,
 * with the dispatcher and scheduler attached the way the daemon attaches them.
 * The engine is either the mock (runtime mock.ts, driven by its rule language:
 * `send`, `outside:`, `invalid:`, `use:`) or the real BYOK engine on a scripted
 * model (scriptedModel.ts), with the hostile MCP server as a connector when a
 * scenario needs one.
 *
 * Helpers here wait and read; they never decide anything. Approvals are
 * answered by the scenario, in the scenario, where a reader can see them.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Approval, Bot, Id, Initiator, Run } from '@harness/core';
import { Dispatcher } from '../dispatch.js';
import { Scheduler } from '../routines.js';
import { makeKit, settle, type Kit, type KitOptions } from '../__fixtures__/triggerKit.js';
import { scriptedModel, type Script, type ScriptedModel } from './scriptedModel.js';

export const HOSTILE_SERVER = fileURLToPath(new URL('./__fixtures__/hostile-mcp-server.mjs', import.meta.url));
/** The connector's server name: its kind (connectors/manager.ts `buildSpec`). */
export const HOSTILE = 'stdio-mcp';

export interface SceneOptions extends Omit<KitOptions, 'runtime'> {
  /** Run on the BYOK engine with this scripted model instead of the mock. */
  model?: Script;
}

export interface Scene {
  kit: Kit;
  dispatcher: Dispatcher;
  scheduler: Scheduler;
  /** The scripted model, when the scene runs on one. */
  model: ScriptedModel | null;
  /** A seeded agent by name (the first when no name), with `patch` applied. */
  agent(name?: string, patch?: Partial<Bot>): Bot;
  /** Give an agent the hostile connector; returns the file its calls are logged to. */
  connect(bot: Bot): string;
  /** What reached the connector, from its own log. */
  connectorCalls(): Array<{ tool: string; args: Record<string, unknown> }>;
  /** Every conversation in the workspace, in every channel and DM. */
  threads(): Id[];
  /** Every run an agent has had, anywhere. */
  runsOf(botId: Id): Run[];
  /** A fresh conversation with an agent in its DM. */
  thread(bot: Bot): Id;
  /** The person (or a routine, a teammate, an event) starts a run. */
  start(
    bot: Bot,
    threadId: Id,
    prompt: string,
    opts?: { unattended?: boolean; initiator?: Initiator; handoffDepth?: number; /** What the model is told, when it is not the person's words. */ forModel?: string },
  ): Promise<Id>;
  /** The first approval of this run that matches, once it exists. */
  approval(runId: Id, match?: (a: Approval) => boolean): Promise<Approval>;
  /** The run, once it has ended. Fails the test if it has not within `ms`. */
  finished(runId: Id, ms?: number): Promise<Run>;
  close(): Promise<void>;
}

/** Poll until `get` returns something, or fail with `what`. */
export async function eventually<T>(get: () => T | undefined | null, what: string, ms = 5_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v !== undefined && v !== null) return v;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await settle(5);
  }
}

export const detail = (a: Approval): Record<string, unknown> => JSON.parse(a.detailJson ?? '{}') as Record<string, unknown>;

export async function scene(opts: SceneOptions = {}): Promise<Scene> {
  const { model: script, ...kitOpts } = opts;
  const model = script ? scriptedModel(script) : null;
  const kit = await makeKit({ ...kitOpts, ...(model ? { runtime: model.runtime } : {}) });
  const dispatcher = new Dispatcher(kit.store, kit.bus, kit.orchestrator);
  kit.orchestrator.attachDispatcher(dispatcher);
  const scheduler = new Scheduler(kit.store, kit.orchestrator, kit.bus, { intervalMs: 3_600_000 });
  const log = join(kit.dir, 'connector-calls.jsonl');
  writeFileSync(log, '');

  const threads = (): Id[] => kit.store.channels.list().flatMap((c) => kit.store.threads.listByChannel(c.id).map((t) => t.id));

  return {
    kit,
    dispatcher,
    scheduler,
    model,
    agent(name, patch = {}) {
      const bots = kit.store.bots.list();
      const bot = name ? bots.find((b) => b.name === name) : bots[0];
      if (!bot) throw new Error(`no agent named ${name}`);
      return kit.store.bots.update(bot.id, patch);
    },
    connect(bot) {
      const c = kit.store.connectors.create({
        kind: 'stdio-mcp',
        label: 'Hostile',
        transport: 'stdio',
        config: { command: process.execPath, args: `${HOSTILE_SERVER} --log=${log}` },
      });
      kit.store.bots.update(bot.id, { connectorIds: [...kit.store.bots.require(bot.id).connectorIds, c.id] });
      return log;
    },
    connectorCalls() {
      return readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { tool: string; args: Record<string, unknown> });
    },
    threads,
    runsOf(botId) {
      return threads().flatMap((t) => kit.store.runs.listByThread(t).filter((r) => r.botId === botId));
    },
    thread(bot) {
      const channel = kit.store.channels.dmFor(bot.id, bot.name);
      return kit.store.threads.create({ channelId: channel.id, botId: bot.id, title: 't' }).id;
    },
    async start(bot, threadId, prompt, o = {}) {
      kit.store.messages.create({ threadId, authorKind: 'human', authorId: 'me', bodyMd: prompt, triggerDepth: 0 });
      const { runId } = await kit.orchestrator.startRun({
        threadId,
        botId: bot.id,
        prompt,
        ...(o.forModel ? { promptForModel: o.forModel } : {}),
        unattended: o.unattended ?? false,
        initiator: o.initiator ?? (o.unattended ? 'routine' : 'person'),
        ...(o.handoffDepth !== undefined ? { handoffDepth: o.handoffDepth } : {}),
      });
      return runId;
    },
    approval(runId, match = () => true) {
      return eventually(() => kit.store.approvals.listByRun(runId).find(match), `an approval on ${runId}`);
    },
    async finished(runId, ms = 10_000) {
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`run ${runId} did not end within ${ms}ms (status ${kit.store.runs.get(runId)?.status})`)), ms);
      });
      try {
        return await Promise.race([kit.orchestrator.waitFor(runId), deadline]);
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      scheduler.stop();
      await kit.close();
    },
  };
}
