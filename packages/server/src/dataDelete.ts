/**
 * Deleting an agent, a team, a workspace or a whole computer, and what each holds, for good (Brandon,
 * 2026-12-28). The rows are store/repos/erase.ts. Here is the rest: what is
 * running stops first, and then the files go.
 *
 * WHAT DOES NOT GO, and the screen says so before the yes: payments that were
 * made and what models cost; code it wrote in the person's projects, which
 * stays on its own branch (anything not committed is committed there first);
 * and backups made before.
 *
 * MONEY COMES FIRST. A wallet's key is deleted with its agent, and whatever
 * is in it would be gone for good. So an agent whose wallet has real money, or
 * whose balance can't be read, is refused.
 */

import { existsSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { astacProgram, botRuntime, ErrorCodes, MAIN_SPACE, ProtocolError, type ComputerHolds, type DataHolds, type DataTarget, type Id } from '@harness/core';
import type { EraseTarget, Store } from '@harness/store';
import { astacDir } from './astacTools.js';
import { attachmentsDir } from './attachments.js';
import { keepDigest } from './channelDigest.js';
import { git } from './git.js';
import { log } from './logger.js';
import type { PaymentService } from './payments/service.js';
import type { RpcDeps } from './rpc.js';
import { removeRoutine } from './routineService.js';
import { removeTrigger, type TriggerServiceDeps } from './triggers/service.js';

function targetOf(deps: RpcDeps, p: DataTarget): { target: EraseTarget; name: string } {
  if (typeof p.botId === 'string') {
    const bot = deps.store.bots.get(p.botId);
    if (!bot) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That agent is not here any more.');
    return { target: { botId: bot.id }, name: bot.name };
  }
  if (typeof p.channelId === 'string') {
    const channel = deps.store.channels.get(p.channelId);
    if (!channel || channel.kind !== 'channel') throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That team is not here any more.');
    return { target: { channelId: channel.id }, name: channel.name };
  }
  if (typeof p.spaceId === 'string') {
    if (deps.caller && deps.caller.kind !== 'owner') throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Workspaces belong to this computer’s owner.');
    const space = deps.store.spaces.list().find((s) => s.id === p.spaceId);
    if (!space) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workspace is not here any more.');
    if (space.id === MAIN_SPACE) throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'This one stays. It holds everything that isn’t in another workspace.');
    return { target: { spaceId: space.id }, name: space.name };
  }
  throw new ProtocolError(ErrorCodes.BAD_REQUEST, 'Say which agent, team or workspace.');
}

async function moneyIn(payments: PaymentService, target: EraseTarget): Promise<DataHolds['money']> {
  if (!('botId' in target) || !payments.wallet(target.botId)) return 'none';
  const v = await payments.view(target.botId);
  if (v.network.testnet) return 'none';
  if (v.balances.usdc === null || v.balances.native === null) return 'unknown';
  return Number(v.balances.usdc) > 0 || Number(v.balances.native) > 0 ? 'has' : 'none';
}

export async function holds(deps: RpcDeps, payments: PaymentService, p: DataTarget): Promise<DataHolds> {
  const { target } = targetOf(deps, p);
  return { ...deps.store.erase.holds(target), money: await moneyIn(payments, target) };
}

const ID = /^[a-z]{2,4}_[0-9a-f]{20}$/;
const gone = (path: string): Promise<void> =>
  rm(path, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }).catch((err: unknown) => log().warn('delete', 'a folder could not be deleted yet', { err }));

/** Its working copy of each project: what isn't committed is, on its own branch, and the copy goes. */
async function leaveProjects(deps: RpcDeps, threads: readonly Id[], name: string): Promise<void> {
  for (const repo of deps.store.repos.list()) {
    for (const id of threads) {
      const path = deps.repos.worktreePath(repo.id, id);
      if (!existsSync(path)) continue;
      const left = await git(['status', '--porcelain'], { cwd: path });
      if (!left.ok) continue;
      if (left.stdout.trim()) {
        await git(['add', '-A'], { cwd: path });
        const kept = await git(['-c', 'user.name=Lobstack', '-c', 'user.email=app@lobstack.ai', '-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-qm', `Unfinished work, kept when ${name} was deleted`], { cwd: path });
        // Never thrown away because it couldn't be kept.
        if (!kept.ok) continue;
      }
      await deps.repos.removeWorktree(repo.id, id);
      await git(['update-ref', '-d', `refs/lobstack/base/${id}`], { cwd: deps.repos.gitDirFor(repo.id) });
    }
  }
}

/** An engine keeps a conversation in a file or a folder named after it. */
async function forgetSessions(root: string, sessions: readonly string[]): Promise<void> {
  const names = new Set(sessions.flatMap((s) => [s.slice(s.lastIndexOf(':') + 1), s.replace(/[^A-Za-z0-9_-]/g, '_')]).filter((s) => /^[A-Za-z0-9_-]{8,}$/.test(s)));
  if (!names.size) return;
  const look = async (dir: string, deep: number): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (names.has(e.name.replace(/\.(json|jsonl|db)$/, ''))) await gone(join(dir, e.name));
      else if (e.isDirectory() && deep > 0 && e.name !== 'acp-adapters' && e.name !== 'node_modules') await look(join(dir, e.name), deep - 1);
    }
  };
  await look(root, 3);
}

export async function deleteData(deps: RpcDeps, payments: PaymentService, triggers: TriggerServiceDeps, p: DataTarget): Promise<{ ok: true }> {
  const { target, name } = targetOf(deps, p);
  const { store, bus } = deps;
  const money = await moneyIn(payments, target);
  if (money === 'has') throw new ProtocolError(ErrorCodes.CONFLICT, `${name}’s wallet has money in it. Move it out first, because the wallet is deleted too.`);
  if (money === 'unknown') throw new ProtocolError(ErrorCodes.CONFLICT, `Lobstack couldn’t check whether ${name}’s wallet has money in it. Try again in a moment.`);

  const botId = 'botId' in target ? target.botId : undefined;
  const channelId = 'channelId' in target ? target.channelId : undefined;
  const bot = botId ? store.bots.require(botId) : null;
  const channel = channelId ? store.channels.require(channelId) : null;
  const spaceId = 'spaceId' in target ? target.spaceId : undefined;
  const threadsNow = channelId ? store.threads.listByChannel(channelId).map((t) => t.id) : spaceId ? Object.entries(store.spaces.threads()).flatMap(([thread, at]) => (at === spaceId ? [thread] : [])) : [];
  const folders = botId ? (deps.liveBrowser?.folders(botId) ?? []) : [];
  const program = bot ? astacProgram(botRuntime(bot)) : null;

  await deps.orchestrator.stopFor({ botId, threadIds: threadsNow });
  if (botId) {
    /* Hidden first, so a team's daily summary goes to whoever leads it now, and nothing new starts. */
    store.bots.archive(botId);
    for (const c of store.channels.list()) if (c.kind === 'channel' && c.digestRoutineId && store.routines.get(c.digestRoutineId)?.botId === botId) keepDigest(deps, c.id, { resume: true });
    for (const t of store.triggers.list()) if (t.botId === botId) await removeTrigger(triggers, t.id);
    for (const r of store.routines.listByBot(botId)) removeRoutine(deps, r.id);
  }
  if (channelId) {
    store.channels.archive(channelId);
    keepDigest(deps, channelId);
  }

  const out = store.erase.erase(target);

  const at = new Date().toISOString();
  for (const x of out.synced) if (store.syncItems.get(x.kind as never, x.id)) store.syncOutbox.markDirty(x.kind as never, x.id, at);
  if (bot) {
    await deps.vault.remove(payments.vaultRef(bot.id)).catch(() => undefined);
    bus.emit('bot.updated', { bot: { ...bot, archived: true } });
    for (const c of store.channels.list()) bus.emit('channel.updated', { channel: c });
    bus.emit('presence.updated', { presence: store.presence() });
  }
  if (channel) bus.emit('channel.updated', { channel: { ...channel, archived: true } });
  if (spaceId) bus.emit('spaces.updated', {});

  /* The rows are gone, so nothing here can bring them back; a file that won't go now is only space. */
  const files = attachmentsDir(deps.workspaceDir);
  for (const sha of out.blobs) if (/^[0-9a-f]{64}$/.test(sha)) await gone(join(files, sha));
  await leaveProjects(deps, out.threads, name);
  const { workDir } = deps.config;
  if (bot && ID.test(bot.id)) await gone(join(workDir, bot.id));
  for (const id of out.threads) for (const of of await readdir(workDir).catch(() => [] as string[])) if (ID.test(of) && ID.test(id)) await gone(join(workDir, of, id));
  for (const f of folders) if (bot && f.endsWith(`--${bot.id}`)) await gone(f);
  if (program && !store.bots.list().some((b) => astacProgram(botRuntime(b)) === program)) await gone(join(astacDir(deps.workspaceDir), '.astac', 'agents', program));
  await forgetSessions(join(deps.config.dataDir, 'sessions'), out.sessions);
  await deps.orchestrator.dropCheckpoints(out.runs);
  log().info('delete', `${bot ? 'an agent' : channel ? 'a team' : 'a workspace'} and its data were deleted`, { conversations: out.threads.length, runs: out.runs.length, files: out.blobs.length });
  return { ok: true };
}

/** The first wallet here that has money in it, or that can't be read, as a sentence. */
async function moneyInAny(payments: PaymentService, store: Store): Promise<string | null> {
  for (const b of store.bots.list({ includeArchived: true })) {
    const money = await moneyIn(payments, { botId: b.id });
    if (money === 'has') return `${b.name}’s wallet has money in it. Move it out first, because the wallet is deleted too`;
    if (money === 'unknown') return `Lobstack couldn’t check whether ${b.name}’s wallet has money in it. Try again in a moment`;
  }
  return null;
}

export async function computerHolds(store: Store, payments: PaymentService, only: boolean): Promise<ComputerHolds> {
  return { ...store.erase.everything(), stuck: only ? 'This is the only one you have. Add another before you delete it' : await moneyInAny(payments, store) };
}

/**
 * A whole computer (a company of its own here) is going: what its agents kept
 * outside its folder. Read while it is open; what comes back is run once it is
 * closed and its folder is gone (workspaces/manager.ts `remove`).
 */
export async function sweepComputer(deps: Pick<RpcDeps, 'vault' | 'config' | 'liveBrowser'>, store: Store, paymentsOf: (store: Store) => PaymentService): Promise<() => Promise<void>> {
  const payments = paymentsOf(store);
  const bots = store.bots.list({ includeArchived: true });
  const money = await moneyInAny(payments, store);
  if (money) throw new ProtocolError(ErrorCodes.CONFLICT, `${money}.`);
  const refs = [...bots.map((b) => payments.vaultRef(b.id)), ...store.triggers.list().map((t) => t.secretRef)].filter(Boolean);
  const folders = bots.flatMap((b) => [...(ID.test(b.id) ? [join(deps.config.workDir, b.id)] : []), ...(deps.liveBrowser?.folders(b.id) ?? []).filter((f) => f.endsWith(`--${b.id}`))]);
  return async () => {
    for (const ref of refs) await deps.vault.remove(ref).catch(() => undefined);
    for (const f of folders) await gone(f);
  };
}
