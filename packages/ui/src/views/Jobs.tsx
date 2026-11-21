import { useEffect, useState } from 'react';
import { JOB_STATUS_LABEL, type Job } from '@harness/core';
import { useActions } from '../state/app.js';
import { JobCard } from '../components/JobCard.js';
import { EmptyState } from '../components/EmptyState.js';
import { Timeline } from '../components/Icon.js';
import { formatRelative } from '../lib/format.js';

/**
 * Every delegated job (E4), under Activity: what is working now, what waits
 * for you, and what finished. Open ones as cards, the rest as a list.
 */
export function Jobs(): JSX.Element {
  const actions = useActions();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  useEffect(() => {
    const load = (): void => void actions.ask('job.list', {}).then((j) => setJobs(j ?? []));
    load();
    return actions.listen('job.updated', load);
  }, [actions]);

  const open = (jobs ?? []).filter((j) => !['done', 'discarded', 'cancelled', 'failed'].includes(j.status));
  const past = (jobs ?? []).filter((j) => ['done', 'discarded', 'cancelled', 'failed'].includes(j.status));

  return (
    <div className="page page--narrow">
      <header className="page__head">
        <h1 className="page__title">Background tasks</h1>
        <p className="page__sub">Work handed to an agent to plan, do in the background and bring back for review.</p>
      </header>
      <div className="page__body">
        {jobs !== null && jobs.length === 0 ? (
          <EmptyState
            glyph={<Timeline />}
            title="Nothing in the background yet."
            note="Choose Run in the background under the message box and describe the task. The agent proposes a plan, you approve it, it works in the background, and the result comes back here and in the conversation for you to accept."
          />
        ) : null}
        {open.map((j) => (
          <JobCard key={j.id} jobId={j.id} />
        ))}
        {past.length > 0 ? (
          <section className="sect">
            <h3 className="sect__title">Finished</h3>
            <ul className="jobs__past">
              {past.map((j) => (
                <li key={j.id}>
                  <button type="button" className="linkish" onClick={() => void actions.openThread(j.threadId)}>
                    {j.title}
                  </button>{' '}
                  <span className="hint">
                    {JOB_STATUS_LABEL[j.status]} · {formatRelative(j.finishedAt ?? j.updatedAt)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
