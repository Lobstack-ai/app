/**
 * @harness/runtime -- the agent-engine adapters.
 *
 * This package is the seam. It is the only place `@github/copilot-sdk` is
 * imported, and nothing it exports mentions a vendor type: every factory here
 * hands back an `AgentRuntime` from `@harness/core`. Adding an engine means
 * adding a file next to `copilot.ts` and a case to `createRuntime`.
 */

import type { AgentRuntime, RuntimeEngine } from '@harness/core';

import { createAcpRuntime, type AcpRuntimeOptions } from './acp.js';
import { createByokRuntime, type ByokRuntimeOptions } from './byok.js';
import { createCopilotRuntime, type CopilotRuntimeOptions } from './copilot.js';
import { createLobstackRuntime, type LobstackRuntimeOptions } from './lobstack.js';
import { createLocalRuntime, type LocalRuntimeOptions } from './local.js';
import { createMockRuntime, type MockRuntimeOptions } from './mock.js';

export { createByokRuntime, VENDOR_BASE_URL as BYOK_VENDOR_BASE_URL, type ByokHost, type ByokRuntimeOptions, type ByokVendor } from './byok.js';
export { createCopilotRuntime, resolveCopilotCli, COPILOT_BUILTIN_TOOL_NAMES, type CopilotRuntimeOptions } from './copilot.js';
export { createLobstackRuntime, type LobstackRuntimeOptions } from './lobstack.js';
export { createLocalRuntime, DEFAULT_LOCAL_BASE_URL, loopbackOrigin, type LocalRuntimeOptions } from './local.js';
export { McpPool, flattenToolResult, splitWireName, redactWithSpec, setConnectorResultFilter, NS, type McpTool, type McpServerStatus, type StartLog } from './mcp.js';
export { describeStartFailure, formatStartLog, type StartFailure } from './startFailure.js';
export { createMockRuntime, parseLocalToolCalls, type MockRuntimeOptions } from './mock.js';
export { argProblems, canValidate, strictParameters } from './toolArgs.js';
export { MODELS_STAY_HERE, MultiplexRuntime, routedSessionId, type EngineRoute, type Pause, type Wait } from './multiplex.js';
export { createAcpRuntime, acpServerName, agentEnv, optionFor, relativeInside, toPermissionAsk, type AcpAgentLaunch, type AcpRuntimeOptions } from './acp.js';
export { AcpToolHost, BRIDGE_SOURCE, ToolGate, sameSecret, type GateResult } from './acpTools.js';
export { agentPlaces, haveRoom, inRoom, roomPath, setRoom, type RoomSettings } from './room.js';
export { WayError, findOffered, idOfOffered, type OfferedModel, type PlanUse } from './acpPlans.js';
export { comesBackHere, deliverTo, type Paste } from './awayLogin.js';
export { ClaudeProgram, CodexProgram, CopilotProgram, AcpProgram, GrokProgram, KimiProgram, type PlanProgram, type ProgramOptions, type ProgramFacts, type LoginStep } from './planPrograms.js';
export * as astac from './astac/index.js';
export { OutsideLinkHub, createOutsideAppRuntime, isOutsideAppModel, type LinkServer, type OutsideLink, type OutsideAppEngineOpts } from './outsideMcp.js';
export { ConsentStore, networkKey, settingsKey, parseConsentKey } from './acpConsent.js';
export { OUTSIDE_AGENTS, LEFT_OUT_AMBIGUOUS, OutsideAgentCatalog, agentSearchPath, commandFor, quoteWindowsArg, findOnPath, knownBinDirs, npmBeside, pathValue, withPath, type OutsideAgentEntry, type DetectedAgent, type CatalogOptions } from './acpAgents.js';
export { ADAPTERS, adapterInstalled, adapterPaths, ensureAdapter, installEnv, PUBLIC_REGISTRY, type PinnedAdapter } from './acpAdapters.js';

/** Options accepted by whichever engine you ask for. */
export type RuntimeOptions = CopilotRuntimeOptions &
  LobstackRuntimeOptions &
  AcpRuntimeOptions &
  ByokRuntimeOptions &
  LocalRuntimeOptions &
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
    case 'local':
      return createLocalRuntime(opts);
    case 'mock':
      return createMockRuntime(opts);
    case 'acp':
      // Never the daemon's engine (core outsideAgent.ts); here so the switch is total.
      return createAcpRuntime(opts);
    default: {
      // `engine` is typed, but it arrives from a config file at runtime.
      const name: string = engine;
      throw new Error(
        `Unknown agent engine "${name}". Expected "copilot", "lobstack", "byok", "local" or "mock".`,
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
    case 'local':
      return 'On this computer — an open model runs here; free, no account, and nothing leaves this computer.';
    case 'mock':
      return 'Mock engine — deterministic, offline, no credentials required.';
    case 'acp':
      return 'Outside agents — Claude Code, Codex, Hermes and others, on your own account, under Lobstack’s approvals.';
    default: {
      const name: string = engine;
      return `Unknown engine "${name}".`;
    }
  }
}
