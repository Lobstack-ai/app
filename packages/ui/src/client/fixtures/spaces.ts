import { type DataHolds, homeSpaceOf, MAIN_SPACE, MAX_SPACES, type MethodParams, type Space, type SpacesState, type SpaceView } from '@harness/core';
import { demoFiles } from './computerFiles.js';

/** Three sample workspaces for the demo (`?fixtures=1`), held to the same rules as the service (server rpcSpaces.ts). */

const HOME = 'C:\\Users\\dan\\Documents';
const made = new Date().toISOString();
const spaces: SpaceView[] = [
  { id: MAIN_SPACE, name: 'Everyday', wall: 'fold', folder: null, botIds: null, budgetUsd: 0, keep: false, hush: 'all', closedAt: null, createdAt: made, spentUsd: 0 },
  { id: 'spc_pilot', name: 'Acme Pilot', wall: 'dusk', folder: `${HOME}\\Contracts`, botIds: ['bot_triage', 'bot_repo'], budgetUsd: 50, keep: true, hush: 'all', closedAt: null, createdAt: made, spentUsd: 12.4 },
  { id: 'spc_month', name: 'Month End', wall: 'graphite', folder: `${HOME}\\Finance`, botIds: ['bot_ledger'], budgetUsd: 0, keep: false, hush: 'here', closedAt: null, createdAt: made, spentUsd: 3.1 },
];
const threads: Record<string, string> = { th_fastify: 'spc_pilot', th_lf_plan: 'spc_month' };
let seq = 0;

const state = (): SpacesState => structuredClone({ spaces: spaces.filter((s) => !s.closedAt), closed: spaces.filter((s) => s.closedAt), threads });

export function demoSpaces(method: string, p: Record<string, unknown>): unknown {
  if (method === 'space.list') return state();
  const was = spaces.find((s) => s.id === p['id']);
  if (method === 'space.save') {
    const { id: _id, makeFolder, ...change } = p as MethodParams['space.save'];
    const name = change.name?.trim() ?? was?.name ?? '';
    if (!name) throw new Error('Give it a name.');
    if (spaces.some((s) => s !== was && !s.closedAt && s.name.toLowerCase() === name.toLowerCase())) throw new Error(`There’s already a workspace called ${name}`);
    if (!was && spaces.filter((s) => !s.closedAt).length >= MAX_SPACES) throw new Error(`That’s ${MAX_SPACES} workspaces already. Close one first.`);
    const next: Partial<Space> = { ...change, name };
    if (makeFolder) {
      const folder = name.replace(/[\\/:*?"<>|]/g, '-');
      try {
        next.folder = (demoFiles('files.newFolder', { path: HOME, name: folder }) as { path: string }).path;
      } catch {
        next.folder = `${HOME}\\${folder}`;
      }
    }
    if (next.folder === null) next.keep = false;
    if (was) {
      Object.assign(was, next);
      return { ...state(), id: was.id };
    }
    const id = `spc_new${(seq += 1)}`;
    spaces.push({ id, name, wall: 'fold', folder: null, botIds: [], budgetUsd: 0, keep: false, hush: 'all', closedAt: null, createdAt: new Date().toISOString(), spentUsd: 0, ...next });
    return { ...state(), id };
  }
  if (!was) throw new Error('That workspace isn’t here any more.');
  if (method === 'space.close') was.closedAt = new Date().toISOString();
  else if (method === 'space.delete') {
    spaces.splice(spaces.indexOf(was), 1);
    for (const [thread, at] of Object.entries(threads)) if (at === was.id) delete threads[thread];
  }
  else {
    was.closedAt = null;
    spaces.push(...spaces.splice(spaces.indexOf(was), 1));
  }
  return state();
}

export function demoSpaceHolds(id: string): DataHolds {
  const c = Object.values(threads).filter((at) => at === id).length;
  return { conversations: c, messages: c * 9, receipts: c * 4, files: c * 2, notes: 0, automations: 0, teams: [], running: 0, money: 'none' };
}

/** A conversation was started: it stays with this workspace. */
export function demoSpaceThread(threadId: string, botId: string, spaceId?: string): void {
  const id = spaceId ?? homeSpaceOf(botId, spaces.filter((s) => !s.closedAt));
  if (id !== MAIN_SPACE) threads[threadId] = id;
}
