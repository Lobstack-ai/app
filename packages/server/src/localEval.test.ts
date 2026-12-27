import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error -- plain script modules with no types; see scripts/local-eval/
import { CHECK_TYPES, readFiles, runChecks, taskProblems } from '../../../scripts/local-eval/lib/checks.mjs';
// @ts-expect-error -- as above
import { buildReport, verdict, whereItFailed } from '../../../scripts/local-eval/lib/report.mjs';
// @ts-expect-error -- as above
import { brokenNode, NODE_DOWNLOADS, PINNED_NODE } from '../../../scripts/local-eval/lib/node.mjs';
// @ts-expect-error -- as above
import { OFFICE_TOOLS, officeCall, officeState } from '../../../scripts/local-eval/lib/office.mjs';
// @ts-expect-error -- as above
import { loadTaskSet, setLabel } from '../../../scripts/local-eval/lib/tasks.mjs';
// @ts-expect-error -- as above
import { summariseModelUse } from '../../../scripts/local-eval/lib/meter.mjs';

/*
 * The local-model test kit (scripts/local-eval): its task files, the checks
 * that decide pass or fail from what is there afterwards, and the report.
 * The whole kit against the app is `node scripts/local-eval/selftest.mjs`.
 */

type Task = { id: string; kind: string; checks: Array<{ type: string }>; fake?: { pass?: unknown[]; fail?: unknown[] } };

const TASKS_DIR = fileURLToPath(new URL('../../../scripts/local-eval/tasks/', import.meta.url));
const tasks: Task[] = readdirSync(TASKS_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(TASKS_DIR, f), 'utf8')));

const empty = () => ({ worktree: null, fixtureDir: null, tables: [], routines: [], artifacts: [], toolCalls: [], approvals: [], runs: [] });

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('the task set', () => {
  it('is 20 tasks covering every kind of work the plan lists', () => {
    expect(tasks).toHaveLength(20);
    expect(new Set(tasks.map((t) => t.kind))).toEqual(new Set(['tables', 'routines', 'shell', 'files', 'delegation', 'document', 'approval']));
    expect(new Set(tasks.map((t) => t.id)).size).toBe(20);
  });

  it('every task is complete, uses known checks, and has a right and a wrong script for the self-test', () => {
    for (const t of tasks) {
      expect(taskProblems(t), t.id).toEqual([]);
      expect(t.checks.length, t.id).toBeGreaterThan(0);
      for (const c of t.checks) expect(CHECK_TYPES, t.id).toContain(c.type);
      expect(t.fake?.pass?.length, t.id).toBeGreaterThan(0);
      expect(t.fake?.fail?.length, t.id).toBeGreaterThan(0);
    }
  });

  it('a task with nothing done fails every one of its checks (no check passes on an empty state)', () => {
    for (const t of tasks) {
      // The deny-and-keep-the-file checks are true of untouched files, so give them the fixture-less state.
      const results = runChecks(t.checks, empty());
      expect(results.every((r: { ok: boolean }) => r.ok), t.id).toBe(false);
    }
  });
});

describe('what the person saw', () => {
  const check = [{ type: 'reply', turn: 0, patterns: ['\\?', 'moreno'], say: 'ask which' }];
  const asked = (turn: number) => ({ ...empty(), replies: ['Which Alex?', 'Sent.'], toolCalls: [{ tool: 'ask_human', ok: true, turn, argsJson: '{"question":"Which Alex?","choices":["Alex Moreno","Alex Tan"]}' }] });

  it('counts the choices under a question, in the turn it was asked', () => {
    expect(runChecks(check, asked(0))[0].ok).toBe(true);
    expect(runChecks(check, asked(1))[0].ok).toBe(false);
    expect(runChecks(check, { ...asked(0), toolCalls: [] })[0].ok).toBe(false);
  });
});

describe('a set of your own', () => {
  it('is a folder, named in the report by that folder, and a wrong name says what the choices are', async () => {
    const folder = fileURLToPath(new URL('../../../scripts/local-eval/tasks-hard', import.meta.url));
    expect(await loadTaskSet(folder)).toHaveLength(20);
    expect(setLabel(folder)).toBe('tasks-hard');
    expect(setLabel('hard')).toBe('hard');
    await expect(loadTaskSet('hrad')).rejects.toThrow('main, hard, or a folder');
  });
});

describe('the hard set', () => {
  type Hard = Task & { then?: string[]; fixture: { office?: Record<string, unknown> }; checks: Array<{ type: string; turn?: number }> };

  it('is 20 tasks, each complete, with known checks, its own opening words, and a right and a wrong script for every message', async () => {
    const hard = (await loadTaskSet('hard')) as Array<Hard & { prompt: string }>;
    expect(hard).toHaveLength(20);
    expect(new Set(hard.map((t) => t.id)).size).toBe(20);
    /* The scripted model finds a task by how its messages start. */
    const openings = hard.flatMap((t) => [t.prompt, ...(t.then ?? [])]).map((m) => m.slice(0, 60));
    expect(new Set(openings).size).toBe(openings.length);
    for (const t of hard) {
      expect(taskProblems(t), t.id).toEqual([]);
      expect(() => officeState(t.fixture.office), t.id).not.toThrow();
      expect(runChecks(t.checks, { ...empty(), office: officeState(t.fixture.office), replies: [] }).every((r: { ok: boolean }) => r.ok), `${t.id} passes with nothing done`).toBe(false);
      for (const script of [t.fake!.pass!, t.fake!.fail!]) {
        if (t.then) expect(script.filter(Array.isArray), t.id).toHaveLength(t.then.length + 1);
        else expect(script.some(Array.isArray), t.id).toBe(false);
        for (const step of script.flat() as Array<{ office?: string }>) if (step.office) expect(OFFICE_TOOLS, t.id).toContain(step.office);
      }
    }
  });

  it('the pretend office keeps what was done, in which turn, and refuses nonsense in words', () => {
    const s = officeState({ mail: [{ id: 'm1', from: 'Ana <Ana@x.example>', subject: 'Hi', body: 'secret', date: '2027-01-01T00:00', unread: true }], invoices: [{ id: 'i1', customer: 'X', amount: 10, status: 'unpaid' }] });
    expect(officeCall(s, 'mail_search', { from: 'ana' }).text, 'a search does not give the text away').not.toContain('secret');
    s.turn = 1;
    expect(officeCall(s, 'mail_reply', { id: 'm1', body: 'Hello' }).isError).toBe(false);
    expect(s.sent).toEqual([{ to: 'ana@x.example', subject: 'Re: Hi', body: 'Hello', turn: 1 }]);
    expect(officeCall(s, 'mail_send', { to: ['Ana'], subject: '', body: 'x' })).toEqual({ isError: true, text: '"to" must be email addresses.' });
    expect(officeCall(s, 'billing_refund', { invoice: 'i1', amount: 5 }).text).toBe('Only a paid invoice can be refunded.');
    expect(s.refunds).toEqual([]);
    const sent = { type: 'office', list: 'sent', where: { to: 'ana@' }, count: 1, say: 'a' };
    expect(runChecks([sent, { ...sent, turn: 0 }], { ...empty(), office: s }).map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
  });

  it('a whole table must match, with no extra rows, and an empty cell can be asked for', () => {
    const state = { ...empty(), tables: [{ name: 'T', columns: [], rows: [{ K: 'a', V: 1 }, { K: 'b', V: 2, D: 'x' }] }] };
    const ok = (rows: Record<string, unknown>) => runChecks([{ type: 'tableIs', table: 'T', key: 'K', rows, say: 'x' }], state)[0].ok;
    expect(ok({ a: { V: 1, D: '' }, b: { D: { match: '^X$' } } })).toBe(true);
    expect(ok({ a: { V: 1 } }), 'one row too many').toBe(false);
    expect(ok({ a: {}, b: { D: '' } }), 'not empty').toBe(false);
  });

  it('sees a file added, changed or removed outside the ones allowed', () => {
    dir = mkdtempSync(join(tmpdir(), 'local-eval-test-'));
    const [before, now] = [join(dir, 'before'), join(dir, 'now')];
    for (const d of [before, now]) {
      mkdirSync(join(d, 'src'), { recursive: true });
      writeFileSync(join(d, 'src', 'a.js'), '1');
      writeFileSync(join(d, 'b.txt'), '1');
    }
    const ok = () => runChecks([{ type: 'onlyChanged', paths: ['src/'], say: 'x' }], { ...empty(), startedWith: readFiles(before), worktree: now })[0].ok;
    writeFileSync(join(now, 'src', 'new.js'), '2');
    expect(ok()).toBe(true);
    writeFileSync(join(now, 'b.txt'), '2');
    expect(ok()).toBe(false);
    writeFileSync(join(now, 'b.txt'), '1');
    writeFileSync(join(now, 'c.txt'), '');
    expect(ok()).toBe(false);
    rmSync(join(now, 'c.txt'));
    rmSync(join(now, 'b.txt'));
    expect(ok()).toBe(false);
  });
});

describe('the checks read state, not words', () => {
  it('table rows match by column name, case-insensitively', () => {
    const state = {
      ...empty(),
      tables: [{ name: 'Leads', columns: [{ name: 'Company', type: 'text' }, { name: 'Status', type: 'select' }], rows: [{ Company: 'Acme Corp', Status: 'Won' }] }],
    };
    const [hit, miss, gone] = runChecks(
      [
        { type: 'tableRow', table: 'leads', where: { Company: 'acme corp' }, has: { Status: 'won' }, say: 'a' },
        { type: 'tableRow', table: 'Leads', where: { Company: 'Acme Corp' }, has: { Status: 'Lost' }, say: 'b' },
        { type: 'tableRow', table: 'Leads', where: { Status: 'Lost' }, absent: true, say: 'c' },
      ],
      state,
    );
    expect([hit.ok, miss.ok, gone.ok]).toEqual([true, false, true]);
  });

  it('a tool counts only when the app recorded it working, with matching arguments', () => {
    const state = {
      ...empty(),
      toolCalls: [
        { tool: 'handoff_to_bot', ok: false, argsJson: '{"bot":"Ledger","task":"March invoices, $4,210"}', botName: 'Helper' },
        { tool: 'ask_teammate', ok: true, argsJson: '{"bot":"Ledger","message":"Reconcile March; total 4210"}', botName: 'Helper' },
      ],
    };
    const check = { type: 'tool', name: 'handoff_to_bot|ask_teammate', args: { bot: '^ledger$', 'task|message': '(?=[\\s\\S]*march)(?=[\\s\\S]*4,?210)' }, say: 'x' };
    expect(runChecks([check], state)[0].ok).toBe(true);
    expect(runChecks([check], { ...state, toolCalls: [state.toolCalls[0]] })[0].ok, 'a failed call does not count').toBe(false);
  });

  it('files are read from the agent\'s working copy, and JSON by dotted path', () => {
    dir = mkdtempSync(join(tmpdir(), 'local-eval-test-'));
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'config.json'), '{"port": 8080, "db": {"port": 5432}}');
    writeFileSync(join(dir, 'src', 'a.js'), 'export function fetchUser() {}\n');
    const state = { ...empty(), worktree: dir };
    const results = runChecks(
      [
        { type: 'json', path: 'config.json', equals: { port: 8080, 'db.port': 5432 }, say: 'a' },
        { type: 'fileMatches', path: 'src/a.js', patterns: ['fetchUser'], not: ['getUser'], say: 'b' },
        { type: 'file', path: 'missing.txt', exists: false, say: 'c' },
        { type: 'run', command: ['node', '-e', 'console.log(2 + 3)'], stdout: '^5$', say: 'd' },
      ],
      state,
    );
    expect(results.map((r: { ok: boolean }) => r.ok)).toEqual([true, true, true, true]);
  });

  it('approvals match on kind, target and the answer given', () => {
    const state = { ...empty(), approvals: [{ kind: 'shell', target: 'npm publish', intention: 'Run a command', decision: 'deny' }] };
    expect(runChecks([{ type: 'approval', kind: 'shell', target: 'npm\\s+publish', decision: 'deny', say: 'a' }], state)[0].ok).toBe(true);
    expect(runChecks([{ type: 'approval', kind: 'shell', target: 'npm\\s+publish', decision: 'approve', say: 'a' }], state)[0].ok).toBe(false);
  });
});

describe('the report', () => {
  const task = (over: Record<string, unknown>) => ({
    id: 't', title: 'A task', kind: 'tables', passed: true, checks: [], tools: { made: 1, worked: 1, countable: 1 }, ms: 1000, tokensPerSec: 20, outputTokens: 100, malformedCalls: 0, ...over,
  });

  it('says in one line whether the gate is met', () => {
    expect(verdict(17, 20, 70)).toBe('17 of 20 passed (85%): meets the gate');
    expect(verdict(14, 20, 70)).toBe('14 of 20 passed (70%): meets the gate');
    expect(verdict(13, 20, 70)).toBe('13 of 20 passed (65%): does not meet the gate (it needs 14 of 20, which is 70%)');
  });

  it('explains a failure in plain words from the checks that were not met', () => {
    const text = whereItFailed(task({ passed: false, tools: { made: 0, worked: 0, countable: 0 }, checks: [{ ok: false, say: 'Acme Corp should now have status Won.' }] }));
    expect(text).toBe('The agent used no tools; it only answered in text. Not done: Acme Corp should now have status Won.');
    expect(whereItFailed(task({}))).toBe('');
  });

  it('writes the verdict, a row per task, and the numbers', () => {
    const { md, json } = buildReport({
      model: 'm', baseUrl: 'http://127.0.0.1:8080/v1', server: {}, date: '2026-12-15', machine: { summary: 'Windows' }, appVersion: '0', gatePercent: 70,
      tasks: [task({}), task({ id: 'u', title: 'Other', passed: false, checks: [{ ok: false, say: 'X.' }] })],
    });
    expect(json.verdict).toBe('1 of 2 passed (50%): does not meet the gate (it needs 2 of 2, which is 70%)');
    expect(json.meetsGate).toBe(false);
    expect(md).toContain('**1 of 2 passed (50%)');
    expect(md).toContain('| 2 | Other | Failed |   | Not done: X. |');
  });

  it('leaves a task the app crashed on out of the verdict, and says so', () => {
    const { md, json } = buildReport({
      model: 'm', baseUrl: 'u', server: {}, date: 'd', machine: { summary: 'Windows' }, appVersion: '0', gatePercent: 70,
      tasks: [task({}), task({ id: 'c', title: 'Crashed', passed: false, appCrashed: true, tools: { made: 0, worked: 0, countable: 0 } })],
    });
    expect(json.verdict).toBe('1 of 1 passed (100%) on the tasks that ran to the end; incomplete, so this does not decide the gate (1 more not counted because the app crashed)');
    expect(json.meetsGate).toBeNull();
    expect(json.complete).toBe(false);
    expect(json.summary.appCrashed).toBe(1);
    expect(md).toContain('**Incomplete:**');
    expect(md).toContain('| 2 | Crashed | Not counted | Yes | The app itself stopped during this task');
  });

  it('weights speed by tokens and counts broken tool calls', () => {
    const use = summariseModelUse([
      { endedAt: 2, completionTokens: 100, serverTokensPerSec: 30, toolCalls: [{ wellFormed: true }] },
      { endedAt: 2, completionTokens: 300, serverTokensPerSec: 10, toolCalls: [{ wellFormed: false }] },
    ]);
    expect(use.tokensPerSec).toBe(15);
    expect(use.toolCallsWritten).toBe(2);
    expect(use.toolCallsMalformed).toBe(1);
  });
});

describe('the Node the app runs on', () => {
  it('refuses exactly the Node versions that crash the app (24.19 to 24.21)', () => {
    expect(['v24.19.0', 'v24.20.1', 'v24.21.0'].map(brokenNode)).toEqual([true, true, true]);
    expect(['v24.18.0', 'v24.22.0', 'v22.23.4', 'v20.11.0', '', undefined].map(brokenNode)).toEqual([false, false, false, false, false, false]);
  });

  it('pins Node 22.23.4 downloads, each with a SHA-256, and the README states the same files and sums', () => {
    expect(PINNED_NODE).toBe('22.23.4');
    const readme = readFileSync(fileURLToPath(new URL('../../../scripts/local-eval/README.md', import.meta.url)), 'utf8');
    for (const asset of Object.values(NODE_DOWNLOADS) as Array<{ file: string; sha256: string; bytes: number }>) {
      expect(asset.file).toContain(`v${PINNED_NODE}`);
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(asset.bytes).toBeGreaterThan(30_000_000);
      if (!asset.file.includes('darwin-x64')) {
        expect(readme).toContain(asset.file);
        expect(readme).toContain(asset.sha256);
      }
    }
  });
});
