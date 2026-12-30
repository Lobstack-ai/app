/**
 * Models and Plans, put together for the daemon: the pool of engines, the
 * list, the state file, each company's program, and the service over them.
 */

import { join } from 'node:path';
import { outsideAgentId, type AgentRuntime, type PlanId, type PlanProgress, type RuntimeEngine } from '@harness/core';
import {
  AcpProgram,
  ClaudeProgram,
  GrokProgram, KimiProgram,
  CodexProgram,
  CopilotProgram,
  createByokRuntime,
  createCopilotRuntime,
  createLobstackRuntime,
  createLocalRuntime,
  type OutsideAgentCatalog,
  type PlanProgram,
  type ProgramOptions,
} from '@harness/runtime';
import type { ServerConfig } from '../config.js';
import { thisDevice } from '../device.js';
import type { LlamaBackend, LocalModels } from '../llama/index.js';
import { detectOllama, OLLAMA_URL } from '../llama/ollama.js';
import { gatewayClientId, readProviderSettings, resolveProvider } from '../providers.js';
import type { SecretVault } from '../vault.js';
import { ModelsCatalog } from './catalog.js';
import { EnginePool, sellerOf, type PoolEngine } from './engines.js';
import { KEY_PLACES, PlanKeys } from './keys.js';
import { ModelsList } from './list.js';
import { ModelsService } from './service.js';
import { StateFile } from './state.js';

export { VIA_PREFIX } from './engines.js';
export { ModelsService } from './service.js';

export interface ModelsDeps {
  config: ServerConfig;
  version: string;
  vault: SecretVault;
  /** The daemon's own engine, read on every use: Settings can swap it. */
  base: () => AgentRuntime;
  localModels: LocalModels;
  catalog: OutsideAgentCatalog;
  agentEnv: NodeJS.ProcessEnv;
  setup: (runtime: string) => Promise<{ ok: boolean; message: string }>;
  hereOnly: () => boolean;
  /** A model that is downloading to this computer now. */
  coming?: () => Promise<{ name: string; percent: number } | null>;
  /** This is a cloud computer: the browser is somewhere else, and this is where an answer can reach it. */
  away?: { callback: string } | null;
  emit: { changed: () => void; step: (p: PlanProgress) => void };
}

/** The pool's name for the daemon's own engine, when it is the same thing. A saved key is not: which one it runs on can change. */
const SAME: Readonly<Partial<Record<string, RuntimeEngine>>> = { gateway: 'lobstack', copilot: 'copilot', local: 'local' };

export function createModels(d: ModelsDeps): { service: ModelsService; pool: EnginePool } {
  const { config, vault } = d;
  const keys = new PlanKeys(vault, config.providerFile);
  const persistDir = config.sessionDir;
  const clientName = config.product.id;
  const dir = join(config.dataDir, 'models');
  const catalog = new ModelsCatalog(join(dir, 'catalog.json'));
  let service: ModelsService | null = null;

  const gateway = () => resolveProvider(readProviderSettings(config.providerFile), vault, 'lobstack', config.lobstackApiKey, config.lobstackBaseUrl);

  const make = async (engine: PoolEngine): Promise<AgentRuntime> => {
    switch (engine) {
      case 'gateway': {
        const g = await gateway();
        if (!g.apiKey) throw new Error('Log in with Lobstack first, so the Gateway can be used.');
        return createLobstackRuntime({ persistDir, gatewayClient: gatewayClientId(config.product, d.version), gatewayDevice: () => thisDevice().header(), apiKey: g.apiKey, baseUrl: g.baseUrl });
      }
      case 'copilot':
        return createCopilotRuntime({ persistDir, clientName });
      case 'local': {
        const url = readProviderSettings(config.providerFile).local.baseUrl || d.localModels.url() || '';
        return createLocalRuntime({ persistDir, clientName, localBaseUrl: url });
      }
      case 'ollama':
        return createLocalRuntime({ persistDir, clientName, localBaseUrl: OLLAMA_URL, localServerName: 'Ollama' });
      default: {
        const seller = sellerOf(engine);
        if (seller) {
          const name = catalog.seller(seller)?.name ?? seller;
          const saved = await keys.readSeller(seller);
          if (!saved) throw new Error(`There is no ${name} key saved on this computer.`);
          return createByokRuntime({ persistDir, clientName, apiKey: saved.key, baseUrl: saved.baseUrl, vendor: 'openai', host: { label: name, exact: true, ...(saved.login ? { key: () => service?.sellerKeyNow(seller) ?? null } : {}) } });
        }
        const plan = (Object.keys(KEY_PLACES) as PlanId[]).find((p) => KEY_PLACES[p]!.engine === engine)!;
        const at = KEY_PLACES[plan]!;
        const saved = await keys.read(plan);
        if (!saved) throw new Error(`There is no ${at.company} key saved on this computer.`);
        return createByokRuntime({
          persistDir,
          clientName,
          apiKey: saved.key,
          baseUrl: saved.baseUrl,
          vendor: at.vendor ?? 'openai',
          ...(engine === 'openrouter' ? { host: service!.openRouterHost } : engine === 'mistral' ? { host: { label: 'Mistral' } } : {}),
        });
      }
    }
  };

  const pool = new EnginePool({
    make,
    shared: (engine) => {
      const base = d.base();
      return SAME[engine] === base.engine ? base : null;
    },
    hereOnly: d.hereOnly,
  });

  const launch = async (runtime: string) => (await d.catalog.launches()).find((a) => a.id === outsideAgentId(runtime)) ?? null;
  const programs = new Map<PlanId, PlanProgram>();
  const programOf = (runtime: string): ProgramOptions => ({ launch: () => launch(runtime), env: d.agentEnv, workDir: join(config.sessionDir, 'acp'), clientName, clientVersion: d.version, away: Boolean(d.away) });
  programs.set('claude', new ClaudeProgram(programOf('acp:claude-code')));
  programs.set('openai', new CodexProgram(programOf('acp:codex')));
  programs.set('mistralai', new AcpProgram(programOf('acp:mistral-vibe'), ['mistral.ai']));
  programs.set('kimi', new KimiProgram(programOf('acp:kimi')));
  programs.set('x', new GrokProgram(programOf('acp:grok-build')));
  programs.set('githubcopilot', new CopilotProgram(programOf('acp:copilot')));

  service = new ModelsService({
    state: new StateFile(join(dir, 'plans.json')),
    list: new ModelsList({ file: join(dir, 'list.json'), online: () => !d.hereOnly(), whole: (body, at) => catalog.take(body, at) }),
    catalog,
    keys,
    pool,
    base: d.base,
    hereOnly: d.hereOnly,
    away: d.away ?? null,
    gatewayOn: async () => Boolean((await gateway()).apiKey),
    program: (plan) => programs.get(plan) ?? null,
    launch,
    install: async (runtime) => {
      const r = await d.setup(runtime);
      d.catalog.refresh();
      if (!r.ok) throw new Error(r.message);
    },
    local: {
      chosen: () => d.localModels.chosen(),
      backends: () => d.localModels.backends(),
      runOn: (backend) => d.localModels.runOn(backend as LlamaBackend | null),
      ollama: async () => (await detectOllama()).models,
      ...(d.coming ? { coming: d.coming } : {}),
    },
    emit: d.emit,
  });
  return { service, pool };
}
