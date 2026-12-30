/**
 * One real run of an outside agent inside Lobstack, start to receipt: the
 * real orchestrator, a real repository with Undo, the real outside-agent
 * engine and the agent's own program -- answered by a stand-in model on this
 * computer (stub-model.mjs), so no account is needed. The agent is asked to
 * make one small file; every card it raises is answered yes, and what the
 * receipt page would say is read back with the window's own functions.
 *
 * Used by `diagnose-runtime-signin.mjs --receipts` (and so by the Windows
 * job). Load with tsx registered: it imports the packages' TypeScript.
 *
 *   const r = await receiptCheck({ agent: 'claude-code', dataDir, home, log });
 *   r.ok, r.why, r.receipt (title, steps, ranOn, plan, changed, approvals, time)
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { startStubModel } from './stub-model.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const load = (p) => import(pathToFileURL(join(ROOT, p)).href);

/** The file the agent is asked to make, and what goes in it. */
export const FILE = 'hello.txt';
export const TEXT = 'hello from the agent\n';

/**
 * Point the agent's own settings at the stand-in model, in a home folder of
 * its own: only files the agent itself reads, never the person's.
 */
export function pointAgentAtStub(agent, home, url) {
  mkdirSync(home, { recursive: true });
  if (agent === 'claude-code') {
    // Claude Code reads `env` from its user settings; the key is a placeholder the stand-in ignores.
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'stub-not-a-key', DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } }, null, 2),
    );
    // Onboarding already done, so it goes straight to the turn.
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, primaryApiKey: 'stub-not-a-key' }));
    return { ANTHROPIC_API_KEY: 'stub-not-a-key' };
  }
  if (agent === 'codex') {
    // Named with CODEX_HOME: on Windows Codex finds its home through the shell's profile folder, not USERPROFILE.
    const codexHome = join(home, '.codex');
    mkdirSync(codexHome, { recursive: true });
    writeFileSync(
      join(codexHome, 'config.toml'),
      [
        'model = "gpt-5.5"',
        'model_provider = "stub"',
        '[model_providers.stub]',
        'name = "Stand-in model"',
        `base_url = "${url}/v1"`,
        'wire_api = "responses"',
        'env_key = "OPENAI_API_KEY"',
        'requires_openai_auth = false',
        '',
      ].join('\n'),
    );
    return { OPENAI_API_KEY: 'stub-not-a-key', CODEX_HOME: codexHome };
  }
  if (agent === 'hermes') {
    // Hermes: a custom OpenAI-compatible endpoint, its documented `model` block, in its own home.
    // Named with HERMES_HOME, so nothing of the computer's own Hermes home is touched.
    const hermesHome = join(home, '.hermes');
    mkdirSync(hermesHome, { recursive: true });
    writeFileSync(
      join(hermesHome, 'config.yaml'),
      // DEBUG: its log says where a turn stopped, if one does.
      ['model:', '  provider: custom', `  base_url: ${url}/v1`, '  default: stub-model', '  api_key: stub-not-a-key', 'logging:', '  level: DEBUG', ''].join('\n'),
    );
    writeFileSync(join(hermesHome, '.env'), `OPENAI_API_KEY=stub-not-a-key\nOPENAI_BASE_URL=${url}/v1\n`);
    return { HERMES_HOME: hermesHome };
  }
  return {};
}

/**
 * A run on `agent`, to its receipt. `home` is the agent's own home folder
 * (set as HOME / USERPROFILE before the engine starts, by the caller).
 */
export async function receiptCheck({ agent, dataDir, log = console.log, timeoutMs = 240_000 }) {
  const { openStore } = await load('packages/store/src/index.ts');
  const { createMockRuntime } = await load('packages/runtime/src/index.ts');
  const { EventBus } = await load('packages/server/src/bus.ts');
  const { Checkpoints } = await load('packages/server/src/checkpoints.ts');
  const { ConnectorManager } = await load('packages/server/src/connectors/manager.ts');
  const { RepoManager, git } = await load('packages/server/src/git.ts');
  const { Orchestrator } = await load('packages/server/src/orchestrator.ts');
  const { RuntimeHost } = await load('packages/server/src/runtimeHost.ts');
  const { seedIfEmpty } = await load('packages/server/src/seed.ts');
  const { memoryVault } = await load('packages/server/src/vault.ts');
  const { handlers } = await load('packages/server/src/rpc.ts');
  const { outsideAgentRuntime } = await load('packages/server/src/outsideAgents.ts');
  const page = await load('packages/ui/src/lib/receiptPage.ts');
  const rt = await load('packages/ui/src/lib/runtimes.ts');

  // A fresh project each run; the engine's own data (the installed agent) kept in `dataDir` across runs.
  mkdirSync(dataDir, { recursive: true });
  const root = mkdtempSync(join(dataDir, `run-${agent}-`));
  const origin = join(root, 'origin');
  const gitEnv = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  await git(['init', '-q', '-b', 'main', origin], { timeoutMs: 30_000 });
  writeFileSync(join(origin, 'README.md'), '# A small project\n');
  await git(['add', '-A'], { cwd: origin, env: gitEnv });
  await git(['commit', '-qm', 'first'], { cwd: origin, env: gitEnv });

  const store = openStore({ file: ':memory:', workspaceName: 'Receipts' });
  const bus = new EventBus();
  const runtime = new RuntimeHost(createMockRuntime({ speed: 0 }), [{ prefix: 'acp:', runtime: outsideAgentRuntime('lobstack', 'receipt-check', join(dataDir, 'data')) }]);
  await runtime.start();
  const repos = new RepoManager(store, join(root, 'repos'), () => null);
  const orchestrator = new Orchestrator(store, runtime, bus, new ConnectorManager(store, memoryVault()), {
    workDir: root,
    attachmentDir: root,
    repos,
    checkpoints: new Checkpoints(join(root, 'checkpoints')),
  });
  seedIfEmpty(store, bus);

  const stop = async () => {
    await orchestrator.shutdown().catch(() => undefined);
    await runtime.stop().catch(() => undefined);
    store.close();
  };

  try {
    const repo = store.repos.create({ name: 'app', remoteUrl: origin, defaultBranch: 'main', networkAllow: null });
    if ((await repos.clone(repo.id)).state !== 'ready') return { ok: false, why: 'the test repository did not clone' };
    const bot = store.bots.findByName('Ops');
    store.bots.update(bot.id, { repoId: repo.id, runtime: `acp:${agent}` });
    const thread = store.threads.create({ channelId: store.channels.dmFor(bot.id, bot.name).id, botId: bot.id, title: `Make ${FILE}` });
    const wt = await repos.ensureWorktree(repo.id, thread.id);

    const asked = [];
    const { runId } = await orchestrator.startRun({ threadId: thread.id, botId: bot.id, prompt: `Create the file ${FILE} containing exactly: ${TEXT.trim()}` });
    const until = Date.now() + timeoutMs;
    while (!['done', 'failed', 'cancelled'].includes(store.runs.require(runId).status)) {
      for (const a of store.approvals.listPending()) {
        asked.push({ kind: a.kind, intention: a.intention, target: a.target });
        log(`  card: ${a.kind} "${a.intention}" -> yes`);
        await orchestrator.decideApproval(a.id, 'approve_once');
      }
      if (Date.now() > until) {
        // Where it got to, so a run that hangs says where.
        const calls = store.toolCalls.listByRun(runId).map((c) => `${c.server}/${c.tool} ${c.ok === null ? '(still open)' : c.ok ? '(done)' : '(failed)'}`);
        const made = existsSync(join(wt.path, FILE));
        await orchestrator.interrupt(runId).catch(() => undefined);
        return { ok: false, why: `no answer within ${Math.round(timeoutMs / 1000)}s (calls: ${calls.join(', ') || 'none'}; ${FILE} ${made ? 'was made' : 'was not made'})`, asked };
      }
      await new Promise((r) => setTimeout(r, 50));
    }

    const run = store.runs.require(runId);
    const deps = { store, orchestrator };
    const timeline = handlers['run.timeline']({ runId }, deps);
    const detail = handlers['run.get']({ runId }, deps);
    const steps = page.receiptPageSteps(detail.steps, detail.toolCalls, timeline.approvals ?? []);
    const ranOn = rt.runRuntime(detail.steps, `acp:${agent}`, run.route);
    const receipt = {
      status: run.status,
      error: run.error ?? null,
      reply: run.messageId ? (store.messages.get(run.messageId)?.bodyMd ?? '') : '',
      ranOn: rt.workName(ranOn, [], 'lobstack'),
      plan: rt.workPlan(ranOn, 'lobstack'),
      steps: steps.map((s) => ({ title: s.title, failed: s.failed, approval: s.approval ? page.decisionLine(s.approval).text : null })),
      changed: page.changedLine(detail.steps, detail.toolCalls),
      approvals: page.approvalsLine(timeline.approvals ?? []),
      time: page.longDuration(timeline.wallMs),
      raw: detail.toolCalls.map((c) => `${c.server}/${c.tool}${c.ok === false ? ' (failed)' : ''}`),
    };
    const written = existsSync(join(wt.path, FILE)) ? readFileSync(join(wt.path, FILE), 'utf8') : null;
    const fileOk = written !== null && written.replace(/\r\n/g, '\n').trim() === TEXT.trim();
    const changeAsked = asked.some((a) => a.kind === 'write');
    const stepShown = receipt.steps.some((s) => /^(Created|Edited|Wrote|Changed)\b/.test(s.title) && !s.failed && s.approval?.startsWith('Approved'));
    const noRawIds = receipt.steps.every((s) => !/acp:|\bAcp\b|\/|_/.test(s.title));
    // Every step worked: a change made but then the agent stopping is not a pass.
    const allWorked = receipt.steps.every((s) => !s.failed);
    const why = [
      run.status === 'done' ? null : `the run ended ${run.status}${run.error ? `: ${run.error}` : ''}`,
      fileOk ? null : `the file is ${written === null ? 'not there' : `wrong: ${JSON.stringify(written)}`}`,
      changeAsked ? null : 'no approval was asked for the change',
      stepShown ? null : 'the receipt has no approved step for the change',
      noRawIds ? null : 'a step on the receipt shows a raw tool id',
      allWorked ? null : `a step didn’t work (${receipt.steps.filter((s) => s.failed).map((s) => s.title).join(', ')})${receipt.reply ? `; it said: ${String(receipt.reply).slice(0, 160)}` : ''}`,
    ].filter(Boolean);
    return { ok: why.length === 0, why: why.join('; ') || 'asked before the change, made it, and the receipt has the step', asked, receipt, file: written, runId };
  } finally {
    await stop();
  }
}

/**
 * For a run of Hermes that may stop: every thread's stack, written to its log
 * folder every `seconds`, from the test's own Hermes install (Python's
 * faulthandler, loaded by a .pth file in that install's site-packages).
 * Only the install this check made; never the person's.
 */
export function hermesStackDumps(adapterDir, seconds = 45) {
  const roots = existsSync(adapterDir) ? readdirSync(adapterDir).filter((d) => d.startsWith('hermes-')) : [];
  for (const r of roots) {
    const base = join(adapterDir, r);
    const candidates = [join(base, 'Lib', 'site-packages')];
    const lib = join(base, 'lib');
    if (existsSync(lib)) for (const py of readdirSync(lib)) candidates.push(join(lib, py, 'site-packages'));
    for (const sp of candidates.filter((c) => existsSync(c))) {
      // A .pth line that imports runs at every start; a sitecustomize can be shadowed by the system Python's own.
      writeFileSync(join(sp, 'lobstack_stacks.pth'), 'import lobstack_stacks\n');
      writeFileSync(
        join(sp, 'lobstack_stacks.py'),
        [
          'import faulthandler, os',
          "_home = os.environ.get('HERMES_HOME')",
          'if _home:',
          "    os.makedirs(os.path.join(_home, 'logs'), exist_ok=True)",
          "    _f = open(os.path.join(_home, 'logs', 'stacks.txt'), 'a', buffering=1)",
          `    faulthandler.dump_traceback_later(${Number(seconds)}, repeat=True, file=_f)`,
          '',
        ].join('\n'),
      );
      return sp;
    }
  }
  return null;
}

/** Git is needed for the test repository; say so plainly when it is not there. */
export function haveGit() {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
