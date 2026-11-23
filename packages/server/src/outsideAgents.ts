import { delimiter, join } from 'node:path';
import type { AgentRuntime } from '@harness/core';
import { OutsideAgentCatalog, createAcpRuntime, npmBeside } from '@harness/runtime';

import { bundledNodeDir, npxCommand } from './connectors/manager.js';

/**
 * The outside-agent engine as the daemon runs it: the agents in the catalogue
 * that are installed here (runtime acpAgents.ts), started over ACP
 * (runtime acp.ts) with the person's own environment, cleaned of secrets --
 * and the app's own Node first on PATH, so an agent that is a Node program
 * works on a computer without Node (lesson 52), the same as a connector.
 *
 * Under `dataDir`: the pinned adapters (Claude Code, Codex), the neutral
 * directories agents run in, and the record of agent processes, so one left
 * by a daemon that died is killed by the next.
 */
export function outsideAgentRuntime(clientName: string, clientVersion: string, dataDir: string): AgentRuntime {
  const node = bundledNodeDir();
  const env: NodeJS.ProcessEnv = node ? { ...process.env, PATH: `${node}${delimiter}${process.env.PATH ?? ''}` } : process.env;
  const npx = npxCommand();
  const catalog = new OutsideAgentCatalog({
    env,
    adapterDir: join(dataDir, 'acp-adapters'),
    // The app's own npm when it ships one; otherwise whatever is on PATH.
    ...(npx !== 'npx' ? { npm: npmBeside(npx) } : {}),
  });
  return createAcpRuntime({
    env,
    clientName,
    clientVersion,
    agents: () => catalog.launches(),
    workDir: join(dataDir, 'acp'),
    pidFile: join(dataDir, 'acp-agents.json'),
    // A yes given once (a network-limited project, a folder's own agent settings) is not asked again.
    consentFile: join(dataDir, 'acp-consents.json'),
  });
}
