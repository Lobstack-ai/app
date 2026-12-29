/**
 * The desktop's workspaces (core space.ts, spaces.ts). Changing one is the
 * owner's, on their computer: it names their folders and holds their budget.
 * Agents have no tool for any of it.
 */
import { mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { ErrorCodes, MAIN_SPACE, MAX_SPACE_NAME, MAX_SPACES, ProtocolError, SPACE_HUSHES, type Id, type MethodName, type MethodParams, type MethodResults, type Space, type SpaceChange } from '@harness/core';
import { neverReadReason } from './localFiles.js';
import type { RpcDeps } from './rpc.js';
import { spacesState } from './spaces.js';

type Methods = Extract<MethodName, `space.${string}`>;
type Handler<M extends MethodName> = (params: MethodParams[M], deps: RpcDeps) => Promise<MethodResults[M]> | MethodResults[M];

const bad = (message: string): ProtocolError => new ProtocolError(ErrorCodes.BAD_REQUEST, message);
const isOwner = (deps: RpcDeps): boolean => deps.caller === undefined || deps.caller.kind === 'owner';
function owner(deps: RpcDeps): void {
  if (!isOwner(deps)) throw new ProtocolError(ErrorCodes.FORBIDDEN, 'Only the person who owns this computer can change its workspaces.');
}
function required(deps: RpcDeps, id: Id): Space {
  const space = deps.store.spaces.get(String(id));
  if (!space) throw new ProtocolError(ErrorCodes.NOT_FOUND, 'That workspace isn’t here any more.');
  return space;
}

function realFolder(path: unknown, deps: RpcDeps): string {
  if (typeof path !== 'string' || path.includes('\0') || !isAbsolute(path)) throw bad('That is not a full path.');
  let real: string;
  try {
    real = realpathSync.native(path);
    if (!statSync(real).isDirectory()) throw new Error('not a folder');
  } catch {
    throw bad('That folder isn’t there any more. Pick another.');
  }
  const why = neverReadReason(real, { home: homedir(), protectedRoots: [deps.config.dataDir] });
  if (why) throw bad(`${why} Pick another folder.`);
  return real;
}

/** Only what a workspace has, each part checked, whatever the window sent. */
function checked(p: MethodParams['space.save'], was: Space | null, deps: RpcDeps): SpaceChange {
  const to: SpaceChange = {};
  if (p.name !== undefined) {
    const name = String(p.name).trim().slice(0, MAX_SPACE_NAME);
    if (!name) throw bad('Give it a name.');
    const same = deps.store.spaces.list().find((s) => !s.closedAt && s.id !== was?.id && s.name.toLowerCase() === name.toLowerCase());
    if (same) throw new ProtocolError(ErrorCodes.CONFLICT, `There’s already a workspace called ${name}`);
    to.name = name;
  }
  if (p.wall !== undefined) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(p.wall)) throw bad('That isn’t a wallpaper.');
    to.wall = p.wall;
  }
  if (p.hush !== undefined) {
    if (!SPACE_HUSHES.includes(p.hush)) throw bad('Pick who may interrupt you here.');
    to.hush = p.hush;
  }
  const first = was?.id === MAIN_SPACE;
  if (first && (p.folder || p.makeFolder || p.botIds || p.budgetUsd || p.keep)) {
    throw bad('This one holds everything that isn’t in another workspace, so every agent is here.');
  }
  if (first) return to;
  if (p.botIds !== undefined) {
    if (p.botIds !== null && !Array.isArray(p.botIds)) throw bad('Pick agents for it.');
    const here = new Set(deps.store.bots.list().map((b) => b.id));
    to.botIds = p.botIds === null ? null : [...new Set(p.botIds.map(String))].filter((id) => here.has(id));
  }
  if (p.budgetUsd !== undefined) {
    const usd = Number(p.budgetUsd);
    if (!Number.isFinite(usd) || usd < 0 || usd > 1_000_000) throw bad('Pick a budget.');
    to.budgetUsd = Math.round(usd * 100) / 100;
  }
  if (p.folder !== undefined) to.folder = p.folder === null ? null : realFolder(p.folder, deps);
  if (p.makeFolder === true) {
    const name = (to.name ?? was?.name ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/[. ]+$/, '');
    if (!name || /^\.+$/.test(name)) throw bad('That name can’t be a folder. Pick a folder, or None.');
    const path = join(homedir(), 'Documents', name);
    mkdirSync(path, { recursive: true });
    to.folder = realFolder(path, deps);
  }
  if (p.keep !== undefined) to.keep = p.keep === true;
  const folder = to.folder === undefined ? (was?.folder ?? null) : to.folder;
  if (!folder && (to.keep ?? was?.keep)) {
    if (to.keep) throw bad('Pick a folder first');
    to.keep = false;
  }
  return to;
}

export const spaceHandlers: { [M in Methods]: Handler<M> } = {
  'space.list': (_p, deps) => {
    const state = spacesState(deps.store);
    /* A teammate's window has a desktop of its own, and no business with this one's folders and budgets. */
    return isOwner(deps) ? state : { spaces: state.spaces.filter((s) => s.id === MAIN_SPACE).map((s) => ({ ...s, spentUsd: 0 })), closed: [], threads: {} };
  },
  'space.save': (p, deps) => {
    owner(deps);
    const was = p.id === undefined ? null : required(deps, p.id);
    if (!was && deps.store.spaces.list().filter((s) => !s.closedAt).length >= MAX_SPACES) throw bad(`That’s ${MAX_SPACES} workspaces already. Close one first.`);
    if (!was && p.name === undefined) throw bad('Give it a name.');
    const to = checked(p, was, deps);
    const space = was
      ? deps.store.spaces.update(was.id, to)
      : deps.store.spaces.create({ name: to.name!, wall: to.wall ?? 'fold', folder: to.folder ?? null, botIds: to.botIds === undefined ? [] : to.botIds, budgetUsd: to.budgetUsd ?? 0, keep: to.keep ?? false, hush: to.hush ?? 'all' });
    deps.bus.emit('spaces.updated', {});
    return { ...spacesState(deps.store), id: space.id };
  },
  'space.close': (p, deps) => {
    owner(deps);
    if (required(deps, p.id).id === MAIN_SPACE) throw bad('This one stays. It holds everything that isn’t in another workspace.');
    deps.store.spaces.update(p.id, { closedAt: new Date().toISOString() });
    deps.bus.emit('spaces.updated', {});
    return spacesState(deps.store);
  },
  'space.reopen': (p, deps) => {
    owner(deps);
    const was = required(deps, p.id);
    if (!was.closedAt) return spacesState(deps.store);
    /* Its name may have been taken while it was closed. */
    const taken = new Set(deps.store.spaces.list().filter((s) => !s.closedAt).map((s) => s.name.toLowerCase()));
    if (taken.size >= MAX_SPACES) throw bad(`That’s ${MAX_SPACES} workspaces already. Close one first.`);
    let name = was.name;
    for (let i = 2; taken.has(name.toLowerCase()); i += 1) name = `${was.name} ${i}`;
    deps.store.spaces.update(p.id, { closedAt: null, name });
    deps.bus.emit('spaces.updated', {});
    return spacesState(deps.store);
  },
};
