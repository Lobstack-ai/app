/**
 * The two sets of tasks. `main` is the gate: 20 everyday jobs, one JSON file
 * each in tasks/. `hard` is 20 long ones with something in the way, grouped
 * by what makes them hard, in tasks-hard/.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const TASK_SETS = ['main', 'hard'];

export async function loadTaskSet(name) {
  if (name === 'main') {
    const dir = join(KIT, 'tasks');
    return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')));
  }
  if (name === 'hard') {
    const dir = join(KIT, 'tasks-hard');
    const files = readdirSync(dir).filter((f) => f.endsWith('.mjs'));
    const sets = await Promise.all(files.map((f) => import(pathToFileURL(join(dir, f)).href)));
    return sets.flatMap((m) => m.default).sort((a, b) => a.id.localeCompare(b.id));
  }
  throw new Error(`There is no set of tasks called "${name}". It is one of: ${TASK_SETS.join(', ')}.`);
}
