import { useEffect, useState } from 'react';
import { jobNeedsPerson } from '@harness/core';
import { useActions } from '../state/app.js';

/**
 * Delegated plans and results waiting on a person. Approvals lists them with
 * the tool requests, and the rail's count includes them, so the two agree.
 */
export function useDelegatedWaiting(): string[] {
  const actions = useActions();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const load = (): void =>
      void actions.ask('job.list', { open: true }).then((jobs) => setIds((jobs ?? []).filter((j) => jobNeedsPerson(j.status)).map((j) => j.id)));
    load();
    return actions.listen('job.updated', load);
  }, [actions]);
  return ids;
}
