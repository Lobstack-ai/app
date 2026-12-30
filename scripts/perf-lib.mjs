/**
 * The arithmetic behind `perf-baseline.mjs` and `check-perf.mjs`.
 *
 * No I/O and no process here, so it can be tested (packages/server/src/
 * perfBudgets.test.ts) and so the two scripts cannot disagree about what a
 * number means.
 */

/** Bumped when a metric changes meaning: an old budgets file is then not compared with a new run. */
export const PERF_RUN_VERSION = 1;

export function median(values) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** The value below which `p` per cent of the readings fall (nearest rank). */
export function percentile(values, p) {
  const v = values.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1))];
}

export const round = (n, places = 1) => (n === null || n === undefined ? null : Math.round(n * 10 ** places) / 10 ** places);

/**
 * Every number the baseline reports, in the order the table prints them.
 *
 * `kind` decides how much room its budget gets (see `budgetFor`):
 *
 *   time    depends on the machine and on what else it is doing. Generous.
 *   memory  depends on the platform and the Node version. Some room.
 *   count   the same on every machine: tools offered, characters sent,
 *           database calls per turn. Tight, because a change here is a change
 *           in the code and nothing else.
 */
const PER_TURN = 'Per turn (mock engine, which paces its answer at 40 ms a piece)';

export const METRICS = [
  { key: 'startup.first.readyMs', label: 'First launch: process start to listening', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.first.outsideMs', label: 'First launch: spawn to /healthz answering', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.readyMs', label: 'Later launch: process start to listening', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.outsideMs', label: 'Later launch: spawn to /healthz answering', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.loadMs', label: '  loading the code (process start to main)', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.vaultMs', label: '  settings and vault', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.engineMs', label: '  engine', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.workspacesMs', label: '  opening workspaces', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.later.listenMs', label: '  services and binding the port', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'startup.firstRpcMs', label: 'Connect and first answer (system.bootstrap)', unit: 'ms', kind: 'time', group: 'Starting up' },
  { key: 'bundle.daemonKb', label: 'Daemon code size', unit: 'kB', kind: 'count', group: 'Starting up' },

  { key: 'memory.idleRssMb', label: 'Idle, just started (RSS)', unit: 'MB', kind: 'memory', group: 'Memory (daemon)' },
  { key: 'memory.idleHeapMb', label: 'Idle, just started (JS heap in use)', unit: 'MB', kind: 'memory', group: 'Memory (daemon)' },
  { key: 'memory.peakRunRssMb', label: 'Peak during the runs (RSS)', unit: 'MB', kind: 'memory', group: 'Memory (daemon)' },
  { key: 'memory.afterRunsRssMb', label: 'Idle again after the runs (RSS)', unit: 'MB', kind: 'memory', group: 'Memory (daemon)' },

  { key: 'run.firstTokenMs.median', label: 'Time to first token, median', unit: 'ms', kind: 'time', group: PER_TURN },
  { key: 'run.firstTokenMs.p95', label: 'Time to first token, 95th percentile', unit: 'ms', kind: 'time', group: PER_TURN },
  { key: 'run.firstTokenMs.first', label: 'Time to first token, first turn (opens the session)', unit: 'ms', kind: 'time', group: PER_TURN },
  { key: 'run.firstTokenMs.warm', label: 'Time to first token, later turn with no tool first', unit: 'ms', kind: 'time', group: PER_TURN },
  { key: 'run.totalMs.median', label: 'Whole turn, median', unit: 'ms', kind: 'time', group: PER_TURN },
  { key: 'run.totalMs.p95', label: 'Whole turn, 95th percentile', unit: 'ms', kind: 'time', group: PER_TURN },
  { key: 'run.tokensIn.median', label: 'Input tokens per turn, median (mock count)', unit: 'tokens', kind: 'count', group: PER_TURN },
  { key: 'run.tokensIn.first', label: 'Input tokens, first turn of a thread', unit: 'tokens', kind: 'count', group: PER_TURN },
  { key: 'run.toolsSent', label: 'Tools offered on every model request', unit: 'tools', kind: 'count', group: PER_TURN },
  { key: 'run.toolSchemaChars', label: 'Size of those tools as sent', unit: 'chars', kind: 'count', group: PER_TURN },
  { key: 'run.toolSchemaTokens', label: '  about that many tokens (4 chars each)', unit: 'tokens', kind: 'count', group: PER_TURN },
  { key: 'run.systemPromptChars', label: 'Size of the instructions (system prompt)', unit: 'chars', kind: 'count', group: PER_TURN },
  { key: 'run.dbCallsPerTurn', label: 'Database calls per turn', unit: 'calls', kind: 'count', group: PER_TURN },
  { key: 'run.dbMsPerTurn', label: 'Database time per turn', unit: 'ms', kind: 'time', group: PER_TURN },

  { key: 'rpc.bootstrap.avgMs', label: 'system.bootstrap', unit: 'ms', kind: 'time', group: 'Requests (average)' },
  { key: 'rpc.messageSend.avgMs', label: 'message.send', unit: 'ms', kind: 'time', group: 'Requests (average)' },
  { key: 'rpc.threadGet.avgMs', label: 'thread.get', unit: 'ms', kind: 'time', group: 'Requests (average)' },
  { key: 'rpc.threadGet.dbCalls', label: 'thread.get: database calls each', unit: 'calls', kind: 'count', group: 'Requests (average)' },
  { key: 'rpc.threadList.avgMs', label: 'thread.list', unit: 'ms', kind: 'time', group: 'Requests (average)' },
  { key: 'rpc.homeOverview.avgMs', label: 'home.overview', unit: 'ms', kind: 'time', group: 'Requests (average)' },
];

/**
 * A starting budget for one measured number.
 *
 * Generous on purpose: this is a first baseline from one machine, and a
 * budget that fails on a busy laptop teaches people to ignore it. Times get
 * three times the measurement and never less than a floor (a 2 ms reading
 * doubles on noise alone); memory gets half as much again; counts get a
 * quarter more, because they do not vary between machines at all.
 */
export function budgetFor(metric, value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (metric.kind === 'time') return Math.ceil(Math.max(value * 3, value + 50));
  if (metric.kind === 'memory') return Math.ceil(Math.max(value * 1.5, value + 32));
  return Math.ceil(Math.max(value * 1.25, value + 2));
}

/** Build a budgets file from one run. */
export function budgetsFromRun(run) {
  const budgets = {};
  for (const metric of METRICS) {
    const value = run.metrics[metric.key];
    const max = budgetFor(metric, value);
    if (max === null) continue;
    budgets[metric.key] = { baseline: value, max, unit: metric.unit, kind: metric.kind };
  }
  return {
    version: PERF_RUN_VERSION,
    note:
      'Starting budgets, taken from one baseline run. `baseline` is what was measured; `max` is the most a run may ' +
      'report before check-perf.mjs calls it a regression. Times have three times the room, memory half as much ' +
      'again, counts a quarter more. See docs/performance.md.',
    recordedAt: run.takenAt,
    machine: run.machine,
    daemon: run.daemon,
    turns: run.turns,
    budgets,
  };
}

/**
 * Compare a run with the budgets.
 *
 * Each row is `ok`, `over` (a regression), `better` (under half its baseline:
 * worth lowering the budget), `missing` (budgeted, not measured this time) or
 * `new` (measured, no budget yet). Only `over` fails the check.
 */
export function compare(run, file) {
  const rows = [];
  const problems = [];
  if (file.version !== PERF_RUN_VERSION || run.version !== PERF_RUN_VERSION) {
    problems.push(
      `The budgets (version ${file.version}) and this run (version ${run.version}) measure different things. ` +
        'Record the budgets again: node scripts/perf-baseline.mjs --write-budgets',
    );
  }
  if (file.daemon && run.daemon && file.daemon !== run.daemon) {
    problems.push(
      `The budgets were recorded with the ${file.daemon} daemon and this run used the ${run.daemon} one. ` +
        'Start-up times are not comparable between the two.',
    );
  }
  for (const metric of METRICS) {
    const budget = file.budgets?.[metric.key];
    const value = run.metrics?.[metric.key];
    const has = typeof value === 'number' && Number.isFinite(value);
    if (!budget) {
      if (has) rows.push({ ...metric, value, baseline: null, max: null, status: 'new' });
      continue;
    }
    if (!has) {
      rows.push({ ...metric, value: null, baseline: budget.baseline, max: budget.max, status: 'missing' });
      continue;
    }
    const status = value > budget.max ? 'over' : budget.baseline > 0 && value < budget.baseline / 2 && metric.kind !== 'time' ? 'better' : 'ok';
    rows.push({ ...metric, value, baseline: budget.baseline, max: budget.max, status });
  }
  const regressions = rows.filter((r) => r.status === 'over');
  return { rows, regressions, problems, ok: regressions.length === 0 && problems.length === 0 };
}

const fmt = (n) => (n === null || n === undefined ? '—' : Number.isInteger(n) ? String(n) : n.toFixed(1));

/** A plain-text table: one row per metric, grouped, with the value and its unit. */
export function metricsTable(metrics, extra = () => '') {
  const lines = [];
  const width = Math.max(...METRICS.map((m) => m.label.length));
  let group = '';
  for (const metric of METRICS) {
    const value = metrics[metric.key];
    if (value === null || value === undefined) continue;
    if (metric.group !== group) {
      group = metric.group;
      lines.push('', group);
    }
    lines.push(`  ${metric.label.padEnd(width)}  ${fmt(value).padStart(9)} ${metric.unit.padEnd(6)}${extra(metric, value)}`);
  }
  return lines.join('\n').trimStart();
}

/** The same numbers as a Markdown table, for a pull request or a doc. */
export function metricsMarkdown(metrics) {
  const lines = [];
  let group = '';
  for (const metric of METRICS) {
    const value = metrics[metric.key];
    if (value === null || value === undefined) continue;
    if (metric.group !== group) {
      group = metric.group;
      lines.push('', `**${group}**`, '', '| What | Measured |', '|---|---:|');
    }
    lines.push(`| ${metric.label.trim()} | ${fmt(value)} ${metric.unit} |`);
  }
  return lines.join('\n').trim();
}

/**
 * Turn the daemon's snapshot and the script's own stopwatch into the flat list
 * of metrics above.
 *
 * `first` and `later` are lists of `{ outsideMs, marks }`, one per launch;
 * `idle` is the snapshot taken just after start, `final` the one after the
 * scenario, and `scenario` is the snapshot of the scenario alone.
 */
export function metricsFrom({ first, later, firstRpcMs, idle, final, bundleBytes, turnRuns }) {
  const m = {};
  const gap = (marks, from, to) => (marks?.[from] !== undefined && marks?.[to] !== undefined ? marks[to] - marks[from] : null);
  const med = (list, pick) => round(median(list.map(pick)));

  m['startup.first.readyMs'] = med(first, (l) => gap(l.marks, 'daemon.processStart', 'daemon.listening'));
  m['startup.first.outsideMs'] = med(first, (l) => l.outsideMs);
  m['startup.later.readyMs'] = med(later, (l) => gap(l.marks, 'daemon.processStart', 'daemon.listening'));
  m['startup.later.outsideMs'] = med(later, (l) => l.outsideMs);
  m['startup.later.loadMs'] = med(later, (l) => gap(l.marks, 'daemon.processStart', 'daemon.mainStart'));
  m['startup.later.vaultMs'] = med(later, (l) => gap(l.marks, 'daemon.mainStart', 'daemon.vaultOpen'));
  m['startup.later.engineMs'] = med(later, (l) => gap(l.marks, 'daemon.vaultOpen', 'daemon.engineStarted'));
  m['startup.later.workspacesMs'] = med(later, (l) => gap(l.marks, 'daemon.engineStarted', 'daemon.workspacesOpen'));
  m['startup.later.listenMs'] = med(later, (l) => gap(l.marks, 'daemon.workspacesOpen', 'daemon.listening'));
  m['startup.firstRpcMs'] = round(firstRpcMs);
  m['bundle.daemonKb'] = bundleBytes ? Math.round(bundleBytes / 1024) : null;

  const mb = (bytes) => (typeof bytes === 'number' && bytes > 0 ? round(bytes / (1024 * 1024)) : null);
  m['memory.idleRssMb'] = mb(idle?.memory?.now?.rssBytes);
  m['memory.idleHeapMb'] = mb(idle?.memory?.now?.heapUsedBytes);
  m['memory.peakRunRssMb'] = mb(final?.memory?.peakRunRssBytes);
  m['memory.afterRunsRssMb'] = mb(final?.memory?.now?.rssBytes);

  const runs = turnRuns ?? [];
  const firstToken = runs.map((r) => r.firstTokenMs);
  const total = runs.map((r) => r.totalMs);
  const tokens = runs.map((r) => r.tokensIn);
  m['run.firstTokenMs.median'] = round(median(firstToken));
  m['run.firstTokenMs.p95'] = round(percentile(firstToken, 95));
  m['run.firstTokenMs.first'] = round(runs[0]?.firstTokenMs ?? null);
  // The app's own share: a later turn that answers straight away has no session to open and no mock pause before it.
  m['run.firstTokenMs.warm'] = round(median(runs.slice(1).filter((r) => r.toolCalls === 0).map((r) => r.firstTokenMs)));
  m['run.totalMs.median'] = round(median(total));
  m['run.totalMs.p95'] = round(percentile(total, 95));
  m['run.tokensIn.median'] = round(median(tokens), 0);
  m['run.tokensIn.first'] = runs[0]?.tokensIn ?? null;
  m['run.toolsSent'] = runs[0]?.toolsSent ?? null;
  m['run.toolSchemaChars'] = runs[0]?.toolSchemaChars ?? null;
  m['run.toolSchemaTokens'] = runs[0] ? Math.round(runs[0].toolSchemaChars / 4) : null;
  m['run.systemPromptChars'] = runs[0]?.systemPromptChars ?? null;

  const rpc = (name) => final?.rpc?.methods?.find((x) => x.name === name);
  const avg = (name) => {
    const r = rpc(name);
    return r && r.count > 0 ? round(r.totalMs / r.count, 2) : null;
  };
  /*
   * Database work per turn: everything the scenario's turns did in the store
   * (the request that started each one, and the run itself), divided by the
   * turns. `turnDb` is measured around the turns alone.
   */
  if (final?.turnDb && runs.length > 0) {
    m['run.dbCallsPerTurn'] = round(final.turnDb.count / runs.length, 0);
    m['run.dbMsPerTurn'] = round(final.turnDb.totalMs / runs.length, 2);
  }
  m['rpc.bootstrap.avgMs'] = avg('system.bootstrap');
  m['rpc.messageSend.avgMs'] = avg('message.send');
  m['rpc.threadGet.avgMs'] = avg('thread.get');
  const tg = rpc('thread.get');
  m['rpc.threadGet.dbCalls'] = tg && tg.count > 0 ? Math.round(tg.dbCount / tg.count) : null;
  m['rpc.threadList.avgMs'] = avg('thread.list');
  m['rpc.homeOverview.avgMs'] = avg('home.overview');

  for (const key of Object.keys(m)) if (m[key] === null || m[key] === undefined) delete m[key];
  return m;
}
