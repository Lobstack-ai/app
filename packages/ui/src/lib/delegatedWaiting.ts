import { useEffect, useMemo, useState } from 'react';
import { jobNeedsPerson, type Job } from '@harness/core';
import { useActions } from '../state/app.js';

/** Delegated jobs that aren't over: planning, waiting for a yes, running, or to look at. */
export function useOpenJobs(): readonly Job[] {
  const actions = useActions();
  const [open, setOpen] = useState<readonly Job[]>([]);
  useEffect(() => {
    const load = (): void => void actions.ask('job.list', { open: true }).then((jobs) => setOpen(jobs ?? []));
    load();
    return actions.listen('job.updated', load);
  }, [actions]);
  return open;
}

/** Their conversations. A run that ended in one of these made a plan or a part, and the job isn't finished. */
export function useOpenJobThreads(): ReadonlySet<string> {
  const open = useOpenJobs();
  return useMemo(() => new Set(open.map((j) => j.threadId)), [open]);
}

/**
 * Delegated plans and results waiting on a person. Approvals lists them with
 * the tool requests, and the rail's count includes them, so the two agree.
 */
export const useDelegatedWaiting = (): string[] => useOpenJobs().filter((j) => jobNeedsPerson(j.status)).map((j) => j.id);
