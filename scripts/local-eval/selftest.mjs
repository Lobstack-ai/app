#!/usr/bin/env node
/**
 * Prove the kit, not a model: run all 20 tasks against the scripted fake
 * model, with some tasks made to fail on purpose, and confirm the report
 * passes exactly the ones played correctly and fails exactly the others.
 *
 *   node scripts/local-eval/selftest.mjs
 *
 * The tasks failed on purpose cover each way an agent goes wrong: a wrong
 * value (03, 09), a missed step (13, 20), a tool call with broken JSON (14),
 * the wrong agent (16), and saying it is done having done nothing (02, 15).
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

const out = mkdtempSync(join(tmpdir(), 'lobstack-local-eval-selftest-'));
const port = await freePort(18590);
const fake = spawn(process.execPath, [join(HERE, 'fake-model.mjs'), `--port=${port}`, `--fail=${FAIL.join(',')}`], { stdio: 'ignore', windowsHide: true });
let code = 1;
try {
  for (let i = 0; i < 50; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/v1/models`)).ok) break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const runner = spawn(process.execPath, [join(HERE, 'run.mjs'), '--base-url', `http://127.0.0.1:${port}/v1`, '--model', 'fake-scripted-model', `--out=${out}`], { stdio: 'inherit', windowsHide: true });
  const exit = await new Promise((r) => runner.once('exit', r));
  if (exit !== 0) throw new Error(`the runner exited with ${exit}`);

  const file = readdirSync(out).find((f) => f.endsWith('.json'));
  const report = JSON.parse(readFileSync(join(out, file), 'utf8'));
  const problems = [];
  for (const t of report.tasks) {
    const shouldFail = FAIL.includes(t.id.slice(0, 2));
    if (t.passed === shouldFail) problems.push(`${t.id}: ${shouldFail ? 'was played wrong but PASSED' : 'was played right but FAILED'} (${t.checks.filter((c) => !c.ok).map((c) => c.say).join('; ') || t.setupError || t.runStatus})`);
  }
  const broken = report.tasks.find((t) => t.id.startsWith('14'));
  if (!(broken?.malformedCalls > 0)) problems.push('14: the broken JSON tool call was not counted');
  if (report.tasks.length !== 20) problems.push(`expected 20 tasks, got ${report.tasks.length}`);
  const expected = `${20 - FAIL.length} of 20 passed`;
  if (!report.verdict.startsWith(expected)) problems.push(`verdict "${report.verdict}" should start "${expected}"`);

  if (problems.length) {
    console.error(`\nSelf-test FAILED:\n  ${problems.join('\n  ')}`);
  } else {
    console.log(`\nSelf-test passed: the ${20 - FAIL.length} tasks played right passed, the ${FAIL.length} played wrong failed, and the broken tool call was counted.`);
    code = 0;
  }
} catch (err) {
  console.error(`\nSelf-test could not run: ${err instanceof Error ? err.message : err}`);
} finally {
  fake.kill();
  rmSync(out, { recursive: true, force: true });
}
process.exit(code);
