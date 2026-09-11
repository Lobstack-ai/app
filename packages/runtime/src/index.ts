/**
 * @harness/runtime -- the agent-engine adapters.
 *
 * This package is the seam. It is the only place `@github/copilot-sdk` is
 * imported, and the only place an OpenAI-shaped request is written; nothing it
 * exports mentions either. Every factory here hands back an `AgentRuntime` from
 * `@harness/core`, so adding an engine means adding a file next to `copilot.ts`
 * and a case to `createRuntime`.
 */

import type { AgentRuntime, RuntimeEngine } from '@harness/core';

import { createCopilotRuntime, type CopilotRuntimeOptions } from './copilot.js';
import { createGatewayRuntime, type GatewayRuntimeOptions } from './gateway.js';
import { createMockRuntime, type MockRuntimeOptions } from './mock.js';

export { createCopilotRuntime, type CopilotRuntimeOptions } from './copilot.js';
export {
  createGatewayRuntime,
  resolveGatewayBase,
  DEFAULT_GATEWAY_BASE_URL,
  type GatewayRuntimeOptions,
} from './gateway.js';
export { createMockRuntime, parseLocalToolCalls, type MockRuntimeOptions } from './mock.js';

/** Options accepted by whichever engine you ask for. */
export type RuntimeOptions = CopilotRuntimeOptions & MockRuntimeOptions & GatewayRuntimeOptions;

/** Every engine name, in the order the settings screen offers them. */
export const RUNTIME_ENGINES: readonly RuntimeEngine[] = ['copilot', 'gateway', 'mock'];

export function isRuntimeEngine(value: string): value is RuntimeEngine {
  return (RUNTIME_ENGINES as readonly string[]).includes(value);
}

/**
 * Pick an engine by name.
 *
 * The daemon reads one string out of config and calls this. It never learns
 * which SDK, or whether there is one at all, behind the interface.
 */
export function createRuntime(engine: RuntimeEngine, opts: RuntimeOptions = {}): AgentRuntime {
  switch (engine) {
    case 'copilot':
      return createCopilotRuntime(opts);
    case 'gateway':
      return createGatewayRuntime(opts);
    case 'mock':
      return createMockRuntime(opts);
    default: {
      // `engine` is typed, but it arrives from a config file at runtime.
      const name: string = engine;
      throw new Error(
        `Unknown agent engine "${name}". Expected ${RUNTIME_ENGINES.join(', ')}.`,
      );
    }
  }
}

/**
 * True when this engine chooses the model itself.
 *
 * The one thing the orchestrator needs to know about an engine beyond the
 * interface, and it is a routing fact rather than a vendor one: a metered
 * gateway can see live prices across thirty models and which of them the plan
 * allows, so naming one from a local table throws that away. See `resolveModel`.
 */
export function engineRoutes(engine: RuntimeEngine): boolean {
  return engine === 'gateway';
}

/** One line for a status bar, an onboarding screen, or a log. */
export function describeEngine(engine: RuntimeEngine): string {
  switch (engine) {
    case 'copilot':
      return 'GitHub Copilot — uses your Copilot subscription; sign in with GitHub.';
    case 'gateway':
      return 'Lobstack Gateway — one API key, every model, and a receipt for each call.';
    case 'mock':
      return 'Mock engine — deterministic, offline, no credentials required.';
    default: {
      const name: string = engine;
      return `Unknown engine "${name}".`;
    }
  }
}
