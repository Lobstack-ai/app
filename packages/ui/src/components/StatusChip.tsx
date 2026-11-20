import { jobNeedsPerson, JOB_STATUS_LABEL, type Job, type RunStatus } from '@harness/core';

/*
 * One status chip for the whole app (UX sweep A-16). Runs, the run timeline
 * and background tasks each drew their own, so "Failed" came out red in one
 * place and as the faintest pill on the page in another. The tone, not the
 * call site, decides the look:
 *
 *   quiet  done, working, stopped: metadata, no colour
 *   wait   a person is needed: the breathing outline (.chip--wait)
 *   bad    it broke: --danger, the one red a status gets (.chip--bad)
 *
 * Gold is never a status: it is kept for Approve.
 */
export type StatusTone = 'quiet' | 'wait' | 'bad';

/** What a run is called, in words a person would use, and how loud it is. */
export const STATUS: Record<RunStatus, { label: string; tone: StatusTone }> = {
  queued: { label: 'Queued', tone: 'quiet' },
  running: { label: 'Working', tone: 'quiet' },
  awaiting_approval: { label: 'Needs you', tone: 'wait' },
  done: { label: 'Done', tone: 'quiet' },
  failed: { label: 'Failed', tone: 'bad' },
  /* Waiting, not broken: it stopped and said what it needs, which is the same
     call to action as an approval and reads the same way. */
  blocked: { label: 'Waiting on you', tone: 'wait' },
  cancelled: { label: 'Stopped', tone: 'quiet' },
};

/** A background task's tone: failed is red, waiting on a person is the outline. */
export function jobTone(job: Pick<Job, 'status'>): StatusTone {
  if (job.status === 'failed') return 'bad';
  if (jobNeedsPerson(job.status)) return 'wait';
  return 'quiet';
}

export function chipClass(tone: StatusTone): string {
  return tone === 'bad' ? 'chip chip--bad' : tone === 'wait' ? 'chip chip--wait' : 'chip';
}

export function StatusChip({
  label,
  tone,
  className,
}: {
  label: string;
  tone: StatusTone;
  className?: string;
}): JSX.Element {
  return <span className={`${chipClass(tone)}${className ? ` ${className}` : ''}`}>{label}</span>;
}

export function RunStatusChip({ status, className }: { status: RunStatus; className?: string }): JSX.Element {
  const s = STATUS[status];
  return <StatusChip label={s.label} tone={s.tone} className={className} />;
}

export function JobStatusChip({ job }: { job: Pick<Job, 'status'> }): JSX.Element {
  return <StatusChip label={JOB_STATUS_LABEL[job.status]} tone={jobTone(job)} />;
}
