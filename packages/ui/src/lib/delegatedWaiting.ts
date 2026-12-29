import { useEffect, useState } from 'react';
import { jobNeedsPerson, type Job } from '@harness/core';
import { useActions } from '../state/app.js';

/**
 * Delegated plans and results waiting on a person. Approvals lists them with
 * the tool requests, and the rail's count includes them, so the two agree.
 */
export function useDelegatedJobs(): readonly Job[] {
  const actions = useActions();
  const [open, setOpen] = useState<readonly Job[]>([]);
  useEffect(() => {
    const load = (): void =>
      void actions.ask('job.list', { open: true }).then((jobs) => setOpen((jobs ?? []).filter((j) => jobNeedsPerson(j.status))));
    load();
    return actions.listen('job.updated', load);
  }, [actions]);
  return open;
}
export const useDelegatedWaiting = (): string[] => useDelegatedJobs().map((j) => j.id);
