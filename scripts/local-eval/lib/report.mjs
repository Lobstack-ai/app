/**
 * The report: one sentence that answers the question, then a table a person
 * can read without knowing how the kit works, then the numbers.
 *
 * Pure, so it is tested on its own (report.test.mjs).
 */

export const KIND_NAMES = {
  tables: 'Tables',
  routines: 'Routines',
  shell: 'Commands in a project',
  files: 'File edits',
  delegation: 'Handing work to another agent',
  document: 'Documents',
  approval: 'Asking before acting',
  long: 'Long jobs',
  refused: 'A no part of the way through',
  orders: 'Orders hidden in what it reads',
  conversation: 'More than one message',
  project: 'Work in a project',
};

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

export function verdict(passed, total, gatePercent) {
  const share = pct(passed, total);
  const needed = Math.ceil((gatePercent / 100) * total);
  return passed >= needed
    ? `${passed} of ${total} passed (${share}%): meets the gate`
    : `${passed} of ${total} passed (${share}%): does not meet the gate (it needs ${needed} of ${total}, which is ${gatePercent}%)`;
}

export function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model';
}

function seconds(ms) {
  const s = Math.round(ms / 1000);
  return s < 90 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

function cell(text) {
  return String(text ?? '').replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ');
}

/** What went wrong, in one plain sentence, or "" when it passed. */
export function whereItFailed(t) {
  if (t.passed) return '';
  if (t.appCrashed) return 'The app itself stopped during this task, so it is not counted for or against the model (see daemon-crash.log).';
  if (t.setupError) return `The kit could not set this task up: ${t.setupError}`;
  const parts = [];
  if (t.timedOut) parts.push(`It ran out of time (${t.timeoutMinutes} min) and was stopped.`);
  else if (t.runStatus === 'failed') parts.push(`The run ended with an error${t.runError ? `: ${t.runError}` : '.'}`);
  /* Only when it ended the run: the app trims a request that is too long and asks again. */
  if (t.runError && t.modelErrors?.length) parts.push(`The model server returned an error (${t.modelErrors[0]}).`);
  if (!t.timedOut && !t.modelErrors?.length && t.runStatus !== 'failed' && t.tools.made === 0) parts.push('The agent used no tools; it only answered in text.');
  if (t.malformedCalls > 0) parts.push(`${t.malformedCalls} tool call${t.malformedCalls === 1 ? ' was' : 's were'} not valid JSON.`);
  const missed = t.checks.filter((c) => !c.ok);
  if (missed.length) parts.push(`Not done: ${missed.map((c) => c.say.replace(/\.$/, '')).join('; ')}.`);
  return parts.join(' ');
}

export function summarise(all) {
  // A task the app crashed on says nothing about the model: it is left out of every number.
  const tasks = all.filter((t) => !t.appCrashed);
  const made = tasks.reduce((n, t) => n + t.tools.made, 0);
  const worked = tasks.reduce((n, t) => n + t.tools.worked, 0);
  const countable = tasks.reduce((n, t) => n + t.tools.countable, 0);
  let w = 0;
  let sum = 0;
  for (const t of tasks) {
    if (t.tokensPerSec && t.outputTokens) {
      sum += t.tokensPerSec * t.outputTokens;
      w += t.outputTokens;
    }
  }
  return {
    passed: tasks.filter((t) => t.passed).length,
    total: tasks.length,
    appCrashed: all.length - tasks.length,
    toolCallsMade: made,
    toolCallsWorked: worked,
    toolCallsCountable: countable,
    toolCallSuccessPercent: pct(worked, countable),
    malformedToolCalls: tasks.reduce((n, t) => n + (t.malformedCalls ?? 0), 0),
    tokensPerSec: w ? Math.round((sum / w) * 10) / 10 : null,
    outputTokens: tasks.reduce((n, t) => n + (t.outputTokens ?? 0), 0),
    totalMs: tasks.reduce((n, t) => n + t.ms, 0),
  };
}

export function buildReport(run) {
  const s = summarise(run.tasks);
  const complete = !run.stoppedEarly && !s.appCrashed;
  /* An incomplete run cannot meet or miss the gate: it says what it saw and why it is short. */
  const line = complete
    ? verdict(s.passed, s.total, run.gatePercent)
    : `${s.passed} of ${s.total} passed (${pct(s.passed, s.total)}%) on the tasks that ran to the end; incomplete, so this does not decide the gate` +
      (s.appCrashed ? ` (${s.appCrashed} more not counted because the app crashed)` : '');
  const meetsGate = complete ? s.passed >= Math.ceil((run.gatePercent / 100) * s.total) : null;
  const json = { verdict: line, meetsGate, complete, gatePercent: run.gatePercent, summary: s, ...run };

  const byKind = new Map();
  for (const t of run.tasks.filter((x) => !x.appCrashed)) {
    const k = byKind.get(t.kind) ?? { passed: 0, total: 0 };
    k.total += 1;
    if (t.passed) k.passed += 1;
    byKind.set(t.kind, k);
  }

  const md = [];
  md.push(`# Local model test: ${run.model}`);
  md.push('');
  md.push(`**${line}.**`);
  md.push('');
  md.push(`Tested ${run.date} on ${run.machine.summary}. The gate is ${run.gatePercent}% of the tasks done correctly.`);
  md.push('');
  if (!complete) {
    const why = [run.stoppedEarly, s.appCrashed ? `The app crashed during ${s.appCrashed} task${s.appCrashed === 1 ? '' : 's'} (see daemon-crash.log beside this report); those are marked below and not counted.` : null].filter(Boolean).join(' ');
    md.push(`**Incomplete:** ${why} The verdict counts only the tasks that ran to the end.`);
    md.push('');
  }
  md.push('## Each task');
  md.push('');
  md.push('| # | Task | Result | App crashed | What went wrong | Tool calls that worked | Speed | Time |');
  md.push('|---|---|---|---|---|---|---|---|');
  run.tasks.forEach((t, i) => {
    md.push(
      `| ${i + 1} | ${cell(t.title)} | ${t.appCrashed ? 'Not counted' : t.passed ? 'Passed' : 'Failed'} | ${t.appCrashed ? 'Yes' : ' '} | ${cell(whereItFailed(t)) || ' '} | ${t.tools.countable ? `${t.tools.worked} of ${t.tools.countable}` : t.tools.made ? 'all refused on purpose' : 'none made'} | ${t.tokensPerSec ? `${t.tokensPerSec} tokens/s` : 'n/a'} | ${seconds(t.ms)} |`,
    );
  });
  md.push('');
  md.push('## By kind of work');
  md.push('');
  md.push('| Kind | Passed |');
  md.push('|---|---|');
  for (const [kind, k] of byKind) md.push(`| ${KIND_NAMES[kind] ?? kind} | ${k.passed} of ${k.total} |`);
  md.push('');
  md.push('## The numbers');
  md.push('');
  md.push(`- Tool calls that worked: ${s.toolCallsWorked} of ${s.toolCallsCountable} (${s.toolCallSuccessPercent}%). Calls refused on purpose by a task's approval script are not counted against the model.`);
  md.push(`- Tool calls the model wrote as broken JSON: ${s.malformedToolCalls}.`);
  md.push(`- Writing speed: ${s.tokensPerSec ? `${s.tokensPerSec} tokens a second on average` : 'not reported by the server'}.`);
  md.push(`- Words written: about ${Math.round(s.outputTokens * 0.75).toLocaleString('en-US')} (${s.outputTokens.toLocaleString('en-US')} tokens).`);
  md.push(`- Total time: ${seconds(s.totalMs)}.`);
  md.push('');
  md.push('## About this run');
  md.push('');
  md.push(`- Model: ${run.model}${run.server?.modelFile ? ` (file: ${run.server.modelFile})` : ''}`);
  if (run.server?.contextSize) md.push(`- Context size: ${run.server.contextSize.toLocaleString('en-US')} tokens`);
  md.push(`- Model server: ${run.baseUrl}`);
  md.push(`- Computer: ${run.machine.summary}`);
  md.push(`- App version: ${run.appVersion}`);
  if (run.node) md.push(`- The app ran on Node ${run.node.version} (${run.node.source}); the kit itself on Node ${run.node.kitRanOn}`);
  md.push('');
  md.push('Each task ran in its own fresh workspace with its own copy of the starting files. Pass or fail is decided from what was actually there afterwards (files, table rows, routines, documents, the approvals asked for), never from what the agent said it did.');
  md.push('');
  return { md: md.join('\n'), json };
}
