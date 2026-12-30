import { randomBytes } from 'node:crypto';
import { delimiter, join } from 'node:path';
import type { AgentRuntime } from '@harness/core';
import { type AcpRuntimeOptions, ConsentStore, OutsideAgentCatalog, agentSearchPath, createAcpRuntime, npmBeside, pathValue, withPath } from '@harness/runtime';

import { bundledNodeDir, npxCommand } from './connectors/manager.js';
import { log } from './logger.js';
import type { SecretVault } from './vault.js';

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
export function outsideAgentRuntime(
  clientName: string,
  clientVersion: string,
  dataDir: string,
  guard: { protectedRoots?: readonly string[]; consentKey?: Buffer; onPlanUse?: AcpRuntimeOptions['onPlanUse'] } = {},
): AgentRuntime {
  return outsideAgents(clientName, clientVersion, dataDir, guard).runtime;
}

/** The same, with the catalogue it runs from: Models and Plans asks the same programs about their plans (models/). */
export function outsideAgents(
  clientName: string,
  clientVersion: string,
  dataDir: string,
  guard: { protectedRoots?: readonly string[]; consentKey?: Buffer; onPlanUse?: AcpRuntimeOptions['onPlanUse'] } = {},
): { runtime: AgentRuntime; catalog: OutsideAgentCatalog; env: NodeJS.ProcessEnv } {
  const node = bundledNodeDir();
  /*
   * Found on, and started with: the app's own Node first, then the person's
   * PATH, then each agent installer's own folder (agentSearchPath), because
   * the desktop app's PATH is the one the desktop started with -- without
   * what was installed since on Windows, and without Homebrew or npm's folder
   * on a Mac. One PATH key, never `Path` and `PATH` side by side.
   */
  const inherited = pathValue(process.env);
  const env = agentSearchPath(node ? withPath(process.env, inherited ? `${node}${delimiter}${inherited}` : node) : process.env);
  const npx = npxCommand();
  const catalog = new OutsideAgentCatalog({
    env,
    adapterDir: join(dataDir, 'acp-adapters'),
    // The app's own npm when it ships one; otherwise whatever is on PATH.
    ...(npx !== 'npx' ? { npm: npmBeside(npx) } : {}),
  });
  const runtime = createAcpRuntime({
    env,
    clientName,
    clientVersion,
    agents: () => catalog.launches(),
    // "Check again" in Settings, and after an install: look on disk again rather than trust the last minute's look.
    refresh: () => catalog.refresh(),
    workDir: join(dataDir, 'acp'),
    pidFile: join(dataDir, 'acp-agents.json'),
    // A yes given once (a network-limited project, a folder's own agent settings) is not asked again.
    consentFile: outsideAgentConsentFile(dataDir),
    // Each yes signed with a key from the vault, so one written by anything else isn't a yes (safety review, round 3, S4).
    ...(guard.consentKey ? { consentKey: guard.consentKey } : {}),
    // Lobstack's own data: an outside agent's change there is refused, with no card.
    protectedRoots: guard.protectedRoots ?? [dataDir],
    // Settings' Install, Sign in and Check again, step by step, in daemon.log.
    log: (level, message, fields) => log()[level]('runtimes.setup', message, fields),
    ...(guard.onPlanUse ? { onPlanUse: guard.onPlanUse } : {}),
  });
  return { runtime, catalog, env };
}

/** Where outside agents' remembered yeses are kept: the engine's file, and the one Settings lists. */
export function outsideAgentConsentFile(dataDir: string): string {
  return join(dataDir, 'acp-consents.json');
}

/**
 * The same remembered yeses the engine reads, for Settings to list and
 * forget (rpcOutsideAgents.ts). The store reads its file on every call, so a
 * Forget here is what the engine sees the next time an agent starts.
 */
export function outsideAgentConsents(dataDir: string, consentKey: Buffer): ConsentStore {
  return new ConsentStore(outsideAgentConsentFile(dataDir), consentKey);
}

/**
 * The key outside-agent yeses are signed with, kept in the vault (encrypted
 * under the OS credential store when there is one), made on first use.
 */
export async function outsideAgentConsentKey(vault: Pick<SecretVault, 'get' | 'put'>): Promise<Buffer> {
  const ref = 'lobstack:acp-consent-key';
  let hex = (await vault.get(ref)).key;
  if (!hex || !/^[0-9a-f]{64}$/.test(hex)) {
    hex = randomBytes(32).toString('hex');
    await vault.put(ref, { key: hex });
  }
  return Buffer.from(hex, 'hex');
}

/**
 * The consent key, or -- when the vault can't give one (it can't be written,
 * say) -- a key for this run only, with a warning. The daemon still starts;
 * remembered yeses just aren't trusted this run, so each is asked again
 * (safety review, round 4, F3).
 */
export async function consentKeyOrEphemeral(vault: Pick<SecretVault, 'get' | 'put'>, warn: (message: string, err: unknown) => void): Promise<Buffer> {
  try {
    return await outsideAgentConsentKey(vault);
  } catch (err) {
    warn('outside-agent consent key unavailable; remembered approvals are asked again this run', err);
    return randomBytes(32);
  }
}
