import type { Relay, RelayStep } from '@harness/core';

/**
 * A job in words: what a step that checks another is about, why a job is
 * waiting, and the whole of it as a record to keep -- who did each part, who
 * checked it, what came back, and which yeses were a person's.
 */

/** Whose work a check looks at: the nearest step before it that made something. */
export function checksWhat(steps: ReadonlyArray<Pick<RelayStep, 'check'>>, at: number): number {
  let i = at - 1;
  while (i >= 0 && steps[i]!.check) i -= 1;
  return i;
}

const when = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const money = (usd: number): string => (usd > 0 && usd < 0.01 ? 'under $0.01' : `$${usd.toFixed(2)}`);

/** One quiet line under a step that has something to say. */
export function stepNote(relay: Pick<Relay, 'steps' | 'hold'>, at: number, name: (botId: string) => string): string | null {
  const s = relay.steps[at]!;
  const parts: string[] = [];
  if (s.check) {
    const whose = checksWhat(relay.steps, at);
    if (s.verdict === 'passed') parts.push(s.sentBack ? `Passed after ${s.sentBack === 1 ? 'one fix' : `${s.sentBack} fixes`}` : 'Passed');
    else if (s.verdict === 'back') parts.push(s.yesAt ? 'Didn’t pass. You let it through' : relay.hold === 'back' ? '' : 'Didn’t pass');
    else if (s.status === 'done' && s.yesAt) parts.push('Never said if it passed. You let it through');
    else if (s.sentBack && s.status !== 'done') parts.push(`Sent back ${s.sentBack === 1 ? 'once' : `${s.sentBack} times`}`);
    else if (whose >= 0 && s.status === 'waiting') parts.push(`Checks ${name(relay.steps[whose]!.botId)}’s work`);
  } else {
    if (s.fix && s.status !== 'done') parts.push('Fixing what the check found');
    if (s.yesAt) parts.push('You said yes');
    else if (s.ask && s.status === 'waiting') parts.push('Waits for your yes');
  }
  return parts.filter(Boolean).join(' · ') || null;
}

/** The record, as text to paste or keep. */
export function jobRecord(job: { bodyMd: string; createdAt: string; relay: Relay }, name: (botId: string) => string): string {
  const r = job.relay;
  const said: Record<RelayStep['status'], string> = { waiting: 'Not started', working: 'Working', done: 'Done', failed: 'Didn’t finish', asked: 'Asked a question', skipped: 'Skipped' };
  const lines = [
    `# ${r.play ? `${r.play.name}: ` : ''}${job.bodyMd}`,
    '',
    `Started ${when(job.createdAt)}${r.startedBy ? ` by ${r.startedBy}` : ''}`,
    `${r.state === 'done' ? 'Finished' : r.state === 'stopped' ? 'Stopped' : 'Still open'}${r.endedAt ? ` ${when(r.endedAt)}` : ''}`,
    ...(r.spentUsd !== undefined ? [`Cost of models: ${money(r.spentUsd)}${r.capUsd ? `, with a limit of ${money(r.capUsd)}` : ''}`] : []),
    '',
    '| Step | Agent | What | How it ended | Your yes |',
    '| --- | --- | --- | --- | --- |',
    ...r.steps.map((s, i) => {
      const how = s.check && s.status === 'done' ? (stepNote(r, i, name) ?? said[s.status]) : said[s.status] + (s.error && s.status === 'failed' ? `: ${s.error}` : '');
      return `| ${i + 1} | ${name(s.botId)}${s.check ? ' (check)' : ''} | ${s.part.replace(/\|/g, '/')} | ${how.replace(/\|/g, '/')} | ${when(s.yesAt)} |`;
    }),
  ];
  return lines.join('\n');
}
