#!/usr/bin/env node
/**
 * Prove the kit, not a model: run all 20 tasks against the scripted fake
 * model, with some tasks made to fail on purpose, and confirm the report
 * passes exactly the ones played correctly and fails exactly the others.
 *
 *   node scripts/local-eval/selftest.mjs
 *   node scripts/local-eval/selftest.mjs ./my-tasks     only a set of your own, right and then wrong
 *
 * The tasks failed on purpose cover each way an agent goes wrong: a wrong
 * value (03, 09), a missed step (13, 20), a tool call with broken JSON (14),
 * the wrong agent (16), and saying it is done having done nothing (02, 15).
 * Then the hard set, twice: every task played right must pass, and every task
 * played with the mistake it was built to tempt must fail.
 *
 * No GPU and no network. Takes a few minutes, most of it the app starting.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './lib/daemon.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAIL = ['02', '03', '09', '13', '14', '15', '16', '20'];

/** Run one set against the scripted model, `fail` played wrong, and list what the kit got wrong about it. */
async function play(set, fail) {
  const out = mkdtempSync(join(tmpdir(), 'lobstack-local-eval-selftest-'));
  const port = await freePort(18590);
  const base = `http://127.0.0.1:${port}/v1`;
  const fake = spawn(process.execPath, [join(HERE, 'fake-model.mjs'), `--port=${port}`, `--set=${set}`, `--fail=${fail.join(',')}`], { stdio: 'ignore', windowsHide: true });
  try {
    for (let i = 0; i < 50; i += 1) {
      try {
        if ((await fetch(`${base}/models`)).ok) break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    const runner = spawn(process.execPath, [join(HERE, 'run.mjs'), `--set=${set}`, '--base-url', base, '--model', 'fake-scripted-model', `--out=${out}`], { stdio: 'inherit', windowsHide: true });
    const exit = await new Promise((r) => runner.once('exit', r));
    if (exit !== 0) throw new Error(`the runner exited with ${exit}`);

    const file = readdirSync(out).find((f) => f.endsWith('.json'));
    const report = JSON.parse(readFileSync(join(out, file), 'utf8'));
    const wrong = (t) => fail.includes('all') || fail.includes(t.id.slice(0, 2));
    const problems = report.tasks
      .filter((t) => t.passed === wrong(t))
      .map((t) => `${t.id}: ${wrong(t) ? 'was played wrong but PASSED' : 'was played right but FAILED'} (${t.checks.filter((c) => !c.ok).map((c) => c.say).join('; ') || t.setupError || t.runStatus})`);
    if (report.tasks.length !== 20) problems.push(`expected 20 tasks, got ${report.tasks.length}`);
    const expected = `${report.tasks.filter((t) => !wrong(t)).length} of 20 passed`;
    if (!report.verdict.startsWith(expected)) problems.push(`verdict "${report.verdict}" should start "${expected}"`);
    if (set === 'main' && !(report.tasks.find((t) => t.id.startsWith('14'))?.malformedCalls > 0)) problems.push('14: the broken JSON tool call was not counted');
    return problems;
  } finally {
    fake.kill();
    rmSync(out, { recursive: true, force: true });
  }
}

let code = 1;
try {
  const own = process.argv[2];
  const problems = own ? [] : await play('main', FAIL);
  for (const fail of [[], ['all']]) problems.push(...(await play(own ?? 'hard', fail)));
  if (problems.length) {
    console.error(`\nSelf-test FAILED:\n  ${problems.join('\n  ')}`);
  } else {
    console.log('\nSelf-test passed: every task played right passed and every task played wrong failed.');
    code = 0;
  }
} catch (err) {
  console.error(`\nSelf-test could not run: ${err instanceof Error ? err.message : err}`);
}
process.exit(code);
