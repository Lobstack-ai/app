import { delimiter } from 'node:path';
import type { AgentRuntime } from '@harness/core';
import { OutsideAgentCatalog, createAcpRuntime } from '@harness/runtime';

import { bundledNodeDir, npxCommand } from './connectors/manager.js';

/**
 * The outside-agent engine as the daemon runs it: the agents in the catalogue
 * that are installed here (runtime acpAgents.ts), started over ACP
 * (runtime acp.ts) with the person's own environment -- and the app's own
 * Node first on PATH, so an adapter run with npx works on a computer without
 * Node (lesson 52), the same as a connector.
 */
export function outsideAgentRuntime(clientName: string, clientVersion: string): AgentRuntime {
  const node = bundledNodeDir();
  const env: NodeJS.ProcessEnv = node ? { ...process.env, PATH: `${node}${delimiter}${process.env.PATH ?? ''}` } : process.env;
  const npx = npxCommand();
  const catalog = new OutsideAgentCatalog({ env, ...(npx !== 'npx' ? { npx } : {}) });
  return createAcpRuntime({ env, clientName, clientVersion, agents: () => catalog.launches() });
}
