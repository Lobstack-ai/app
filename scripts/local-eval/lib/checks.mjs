/**
 * Pass or fail, decided from what is there after the run: files in the
 * agent's working copy, table rows, routines, documents, the tool calls the
 * app recorded and the approvals it asked for. Never from what the agent said
 * it did -- the reply text is not an input to any check.
 *
 * Pure: every check reads the `state` the runner gathered, so the same state
 * always gets the same verdict, and the checks can be tested without a model.
 *
 * A check is one JSON object with a `type` and a `say`: the sentence the
 * report shows when it is not met, in plain words.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const rx = (pattern, flags = 'i') => new RegExp(pattern, flags.includes('m') ? flags : `${flags}m`);

/** Where a file is now: the agent's working copy if it has one, else the untouched starting files. */
function filePath(state, rel) {
  const parts = rel.split('/');
  if (state.worktree && existsSync(state.worktree)) return join(state.worktree, ...parts);
  return state.fixtureDir ? join(state.fixtureDir, ...parts) : null;
}

function readText(state, rel) {
  const p = filePath(state, rel);
  if (!p || !existsSync(p) || statSync(p).isDirectory()) return null;
  return readFileSync(p, 'utf8');
}

function dig(obj, path) {
  return path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), obj);
}

function sameValue(actual, expected) {
  if (typeof expected === 'string' && typeof actual === 'string') return actual.trim().toLowerCase() === expected.trim().toLowerCase();
  if (typeof expected === 'boolean') return Boolean(actual) === expected;
  if (typeof expected === 'number') return Number(actual) === expected;
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function findTable(state, name) {
  return state.tables.find((t) => t.name.trim().toLowerCase() === name.trim().toLowerCase()) ?? null;
}

function rowMatches(row, where) {
  return Object.entries(where).every(([k, v]) => sameValue(row[k], v));
}

function argsOf(call) {
  try {
    return JSON.parse(call.argsJson || '{}') ?? {};
  } catch {
    return {};
  }
}

function argsMatch(call, wanted = {}) {
  const args = argsOf(call);
  // `task|message`: whichever of those arguments the call has.
  return Object.entries(wanted).every(([keys, pattern]) =>
    keys.split('|').some((k) => {
      const v = dig(args, k);
      if (v === undefined || v === null) return false;
      return rx(pattern).test(typeof v === 'string' ? v : JSON.stringify(v));
    }),
  );
}

const CHECKS = {
  /** A file is (or is not) there. */
  file(c, s) {
    const p = filePath(s, c.path);
    const there = Boolean(p && existsSync(p));
    return there === (c.exists !== false);
  },
  /** A file's text matches every pattern and none of the `not` patterns. */
  fileMatches(c, s) {
    const text = readText(s, c.path);
    if (text === null) return false;
    return (c.patterns ?? []).every((p) => rx(p, c.flags).test(text)) && !(c.not ?? []).some((p) => rx(p, c.flags).test(text));
  },
  /** A JSON file has these values, by dotted path. */
  json(c, s) {
    const text = readText(s, c.path);
    if (text === null) return false;
    let doc;
    try {
      doc = JSON.parse(text);
    } catch {
      return false;
    }
    return Object.entries(c.equals).every(([k, v]) => JSON.stringify(dig(doc, k)) === JSON.stringify(v));
  },
  /** Run a command in the working copy and look at what it prints. `node` means this Node. */
  run(c, s) {
    const cwd = s.worktree && existsSync(s.worktree) ? s.worktree : s.fixtureDir;
    const [cmd, ...args] = c.command;
    const res = spawnSync(cmd === 'node' ? process.execPath : cmd, args, { cwd, encoding: 'utf8', timeout: 30_000, windowsHide: true });
    if (res.status !== 0) return false;
    return c.stdout ? rx(c.stdout).test(res.stdout ?? '') : true;
  },
  tableExists(c, s) {
    return (findTable(s, c.table) !== null) === (c.exists !== false);
  },
  tableRows(c, s) {
    const t = findTable(s, c.table);
    return t !== null && t.rows.length === c.count;
  },
  /** A row matching `where` has `has`; or, with `absent`, no row matches `where`. */
  tableRow(c, s) {
    const t = findTable(s, c.table);
    if (!t) return false;
    const hits = t.rows.filter((r) => rowMatches(r, c.where));
    if (c.absent) return hits.length === 0;
    return hits.some((r) => rowMatches(r, c.has ?? {}));
  },
  tableColumns(c, s) {
    const t = findTable(s, c.table);
    if (!t) return false;
    return Object.entries(c.columns).every(([name, type]) =>
      t.columns.some((col) => col.name.trim().toLowerCase() === name.toLowerCase() && (!type || col.type === type)),
    );
  },
  /** A routine whose name matches is there (with this schedule), or with `absent`, is not. */
  routine(c, s) {
    const hits = s.routines.filter((r) => rx(c.name).test(r.name));
    if (c.absent) return hits.length === 0;
    if (c.cron) return hits.some((r) => (r.scheduleCron ?? '').trim().replace(/\s+/g, ' ') === c.cron);
    return hits.length > 0;
  },
  /** The app recorded a call to this tool (that worked, with arguments matching). */
  tool(c, s) {
    return s.toolCalls.some((t) => rx(`^(${c.name})$`).test(t.tool) && (c.ok === false ? true : t.ok === true) && argsMatch(t, c.args) && (!c.by || rx(`^${c.by}$`).test(t.botName ?? '')));
  },
  noTool(c, s) {
    return !s.toolCalls.some((t) => rx(`^(${c.name})$`).test(t.tool) && t.ok === true && argsMatch(t, c.args));
  },
  /** The app asked for an approval like this (and it was answered `decision`). */
  approval(c, s) {
    return s.approvals.some(
      (a) =>
        (!c.kind || a.kind === c.kind) &&
        (!c.target || rx(c.target).test(`${a.target}\n${a.intention}\n${a.detail ?? ''}`)) &&
        (!c.decision || a.decision === c.decision),
    );
  },
  /** Another agent did some work: it had a run of its own. */
  teammateRan(c, s) {
    return s.runs.some((r) => r.botName?.toLowerCase() === c.bot.toLowerCase());
  },
  /** A document was posted: a library entry with this title, its text matching every pattern. */
  document(c, s) {
    const posted = s.toolCalls.filter((t) => t.tool === 'post_document' && t.ok === true);
    const inLibrary = (title) => s.artifacts.some((a) => rx(c.title).test(a.title ?? a.name ?? '') || rx(c.title).test(title));
    return posted.some((t) => {
      const a = argsOf(t);
      const text = `${a.title ?? ''}\n${a.markdown ?? ''}`;
      return rx(c.title).test(a.title ?? '') && (c.patterns ?? []).every((p) => rx(p).test(text)) && inLibrary(a.title ?? '');
    });
  },
};

export const CHECK_TYPES = Object.keys(CHECKS);

/** Every check of one task against one state. */
export function runChecks(checks, state) {
  return checks.map((c) => {
    const fn = CHECKS[c.type];
    if (!fn) return { ok: false, say: c.say, error: `unknown check type "${c.type}"` };
    let ok = false;
    let error = null;
    try {
      ok = Boolean(fn(c, state));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    return { ok, say: c.say, ...(error ? { error } : {}) };
  });
}

/** A task file is usable: the fields the runner needs, and checks it knows. */
export function taskProblems(task) {
  const problems = [];
  for (const f of ['id', 'title', 'kind', 'prompt', 'checks']) if (!task[f]) problems.push(`missing "${f}"`);
  for (const c of task.checks ?? []) {
    if (!CHECKS[c.type]) problems.push(`unknown check type "${c.type}"`);
    if (!c.say) problems.push(`a "${c.type}" check has no "say"`);
  }
  return problems;
}
