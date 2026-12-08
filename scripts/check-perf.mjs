#!/usr/bin/env node
/**
 * Compare a performance run with the budgets, and say what got worse.
 *
 *   node scripts/check-perf.mjs              # check perf/out/baseline.json against perf/budgets.json
 *   node scripts/check-perf.mjs --measure    # run scripts/perf-baseline.mjs first, then check
 *   node scripts/check-perf.mjs --run=path/to/baseline.json
 *   node scripts/check-perf.mjs --warn-only  # report, and exit 0 whatever it finds
 *
 * Exits 1 when a number is over its budget, 2 when there is nothing to check.
 *
 * NOT PART OF `pnpm verify`, ON PURPOSE. Times and memory depend on the
 * machine and on what else it is doing, and the budgets were recorded on one
 * machine. A check that fails on a busy laptop is a check people learn to
 * ignore, so this stays a separate command until there are numbers from the
 * machines that matter (see docs/performance.md). The counts in it -- tools
 * offered, characters sent, database calls per turn -- do not vary between
 * machines and are the part to trust first.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare } from './perf-lib.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const RUN = resolve(ROOT, flag('run', 'perf/out/baseline.json'));
const BUDGETS = resolve(ROOT, flag('budgets', 'perf/budgets.json'));
const WARN_ONLY = argv.includes('--warn-only');

const colour = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (colour ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint(31);
const green = paint(32);
const amber = paint(33);
const dim = paint(2);

if (argv.includes('--measure')) {
  const passthrough = argv.filter((a) => /^--(daemon|turns|launches|port)=/.test(a));
  const out = spawnSync(process.execPath, [resolve(ROOT, 'scripts/perf-baseline.mjs'), '--quiet', ...passthrough], { cwd: ROOT, stdio: 'inherit' });
  if (out.status !== 0) process.exit(out.status ?? 1);
}

if (!existsSync(BUDGETS)) {
  console.error(`There are no budgets at ${BUDGETS}. Record them: node scripts/perf-baseline.mjs --write-budgets`);
  process.exit(2);
}
if (!existsSync(RUN)) {
  console.error(`There is no run at ${RUN}. Make one: node scripts/perf-baseline.mjs (or pass --measure).`);
  process.exit(2);
}

const run = JSON.parse(readFileSync(RUN, 'utf8'));
const budgets = JSON.parse(readFileSync(BUDGETS, 'utf8'));
const result = compare(run, budgets);

const fmt = (n) => (n === null || n === undefined ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(1));
const width = Math.max(...result.rows.map((r) => r.label.length), 10);
const mark = { ok: green('ok    '), over: red('OVER  '), better: amber('better'), missing: amber('missing'), new: dim('new   ') };

console.log(`Run      ${run.takenAt}  ${run.machine?.platform ?? ''}  ${run.machine?.cpus ?? '?'} CPUs  ${run.daemon} daemon`);
console.log(`Budgets  ${budgets.recordedAt}  ${budgets.machine?.platform ?? ''}  ${budgets.machine?.cpus ?? '?'} CPUs  ${budgets.daemon} daemon`);
let group = '';
for (const row of result.rows) {
  if (row.group !== group) {
    group = row.group;
    console.log(`\n${group}`);
    console.log(dim(`  ${''.padEnd(width)}  ${'measured'.padStart(10)} ${'baseline'.padStart(10)} ${'budget'.padStart(10)}`));
  }
  console.log(
    `  ${row.label.padEnd(width)}  ${fmt(row.value).padStart(10)} ${fmt(row.baseline).padStart(10)} ${fmt(row.max).padStart(10)}  ${row.unit.padEnd(6)} ${mark[row.status]}`,
  );
}

console.log('');
for (const problem of result.problems) console.log(red(problem));
if (result.regressions.length > 0) {
  console.log(red(`${result.regressions.length} over budget:`));
  for (const r of result.regressions) {
    const times = r.baseline > 0 ? ` (${(r.value / r.baseline).toFixed(1)} times the baseline)` : '';
    console.log(red(`  ${r.label.trim()}: ${fmt(r.value)} ${r.unit}, budget ${fmt(r.max)}${times}`));
  }
} else if (result.problems.length === 0) {
  console.log(green('Everything is within its budget.'));
}
const better = result.rows.filter((r) => r.status === 'better');
if (better.length > 0) {
  console.log(amber(`${better.length} are under half their baseline. If that is a real improvement, record the budgets again so it is kept.`));
}
console.log(dim('This check is not part of `pnpm verify`: times vary between machines. See docs/performance.md.'));

process.exit(result.ok || WARN_ONLY ? 0 : 1);
