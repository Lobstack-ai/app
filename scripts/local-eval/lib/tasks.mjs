/**
 * The two sets of tasks. `main` is the gate: 20 everyday jobs, one JSON file
 * each in tasks/. `hard` is 20 long ones with something in the way, grouped
 * by what makes them hard, in tasks-hard/. A folder of files like those works
 * too, so a set can be kept out of this public repository until it is used.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TASK_SETS = ['main', 'hard'];

/** The folder a set is in, when it is one of your own: `--set=./my-tasks`. */
const ownFolder = (name) => (/[\\/]/.test(name) && existsSync(name) && statSync(name).isDirectory() ? resolve(name) : null);

/** What a report calls the set. */
export const setLabel = (name) => (ownFolder(name) ? basename(resolve(name)) : name);

export async function loadTaskSet(name) {
  if (name === 'main') {
    const dir = join(KIT, 'tasks');
    return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  }
  const dir = name === 'hard' ? join(KIT, 'tasks-hard') : ownFolder(name);
  if (dir) {
    const files = readdirSync(dir).filter((f) => f.endsWith('.mjs'));
    const sets = await Promise.all(files.map((f) => import(pathToFileURL(join(dir, f)).href)));
    return sets.flatMap((m) => m.default).sort((a, b) => a.id.localeCompare(b.id));
  }
  throw new Error(`There is no set of tasks called "${name}". It is one of: ${TASK_SETS.join(', ')}, or a folder of your own, like ./my-tasks.`);
}
