/**
 * @harness/runtime -- the agent-engine adapters.
 *
 * This package is the seam. It is the only place `@github/copilot-sdk` is
 * imported, and nothing it exports mentions a vendor type: every factory here
 * hands back an `AgentRuntime` from `@harness/core`. Adding an engine means
 * adding a file next to `copilot.ts` and a case to `createRuntime`.
 */

import type { AgentRuntime, RuntimeEngine } from '@harness/core';

import { createByokRuntime, type ByokRuntimeOptions } from './byok.js';
import { createCopilotRuntime, type CopilotRuntimeOptions } from './copilot.js';
import { createLobstackRuntime, type LobstackRuntimeOptions } from './lobstack.js';
import { createMockRuntime, type MockRuntimeOptions } from './mock.js';

export { createByokRuntime, VENDOR_BASE_URL as BYOK_VENDOR_BASE_URL, type ByokRuntimeOptions, type ByokVendor } from './byok.js';
export { createCopilotRuntime, resolveCopilotCli, COPILOT_BUILTIN_TOOL_NAMES, type CopilotRuntimeOptions } from './copilot.js';
export { createLobstackRuntime, type LobstackRuntimeOptions } from './lobstack.js';
export { McpPool, flattenToolResult, splitWireName, redactWithSpec, setConnectorResultFilter, NS, type McpTool, type McpServerStatus, type StartLog } from './mcp.js';
export { describeStartFailure, formatStartLog, type StartFailure } from './startFailure.js';
export { createMockRuntime, parseLocalToolCalls, type MockRuntimeOptions } from './mock.js';
export { argProblems, canValidate, strictParameters } from './toolArgs.js';
export { MultiplexRuntime, routedSessionId, type EngineRoute } from './multiplex.js';

/** Options accepted by whichever engine you ask for. */
export type RuntimeOptions = CopilotRuntimeOptions &
  LobstackRuntimeOptions &
  ByokRuntimeOptions &
  MockRuntimeOptions;

/**
 * Pick an engine by name.
 *
 * The daemon reads one string out of config and calls this. It never learns
 * which SDK, if any, ended up behind the interface.
 */
export function createRuntime(engine: RuntimeEngine, opts: RuntimeOptions = {}): AgentRuntime {
  switch (engine) {
    case 'copilot':
      return createCopilotRuntime(opts);
    case 'lobstack':
      return createLobstackRuntime(opts);
    case 'byok':
      return createByokRuntime(opts);
    case 'mock':
      return createMockRuntime(opts);
    default: {
      // `engine` is typed, but it arrives from a config file at runtime.
      const name: string = engine;
      throw new Error(
        `Unknown agent engine "${name}". Expected "copilot", "lobstack", "byok" or "mock".`,
      );
    }
  }
}

/** One line for a status bar, an onboarding screen, or a log. */
export function describeEngine(engine: RuntimeEngine): string {
  switch (engine) {
    case 'copilot':
      return 'GitHub Copilot — uses your Copilot subscription; sign in with GitHub.';
    case 'lobstack':
      return 'Lobstack Gateway — routes through your Lobstack org; billed and metered in the Console.';
    case 'byok':
      return 'Your own key — talks to the model vendor directly; they bill you, so costs here are estimates.';
    case 'mock':
      return 'Mock engine — deterministic, offline, no credentials required.';
    default: {
      const name: string = engine;
      return `Unknown engine "${name}".`;
    }
  }
}
