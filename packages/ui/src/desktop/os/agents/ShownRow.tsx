import { useState } from 'react';
import { shownNeeds, shownTitle, type ShownDone, type ShownJob } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { botById } from '../../../state/store.js';
import { BotSigil } from '../../../components/Sigil.js';
import { formatRelative } from '../../../lib/format.js';
import { G, p } from '../../p.js';
import { Btn, Link, Toggle } from '../../parts.js';
import { readShown } from '../../showOnce.js';
import { tell } from '../../tell.js';
import { openTool } from '../../tools.js';

const SAID: Record<ShownDone['state'], string> = { waiting: 'Waiting for you', done: 'Done', no: 'You said not now', back: 'Put back', failed: 'Stopped by a problem' };

const asks = (d: ShownDone | undefined): boolean => d?.state === 'waiting';
/** A job shown once, among the other automations. */
export function ShownRow({ job, who, open, onOpen }: { job: ShownJob; who: boolean; open: boolean; onOpen: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [sure, setSure] = useState(false);
  const bot = botById(state, job.botId);
  const title = shownTitle(job);
  const gone = !bot || bot.archived;
  const needs = bot ? shownNeeds(job, bot.access) : [];
  const waits = asks(job.log[0]);
  const next = gone ? 'Its agent was removed. Delete it, or show it to another' : !job.on ? 'Off' : needs.length > 0 ? `Can’t ${needs[0]!.words} yet` : bot.paused ? `${bot.name} is paused` : waits ? 'Waiting for you' : 'Next: the next time it happens';
  const set = (change: { on?: boolean; ask?: number }): void => void actions.ask('shown.set', { id: job.id, ...change }).then(() => readShown(actions));
  const back = async (d: ShownDone): Promise<void> => {
    const r = await actions.ask('shown.back', { doneId: d.id });
    if (r) tell(r.failed ?? 'Everything is back where it was', { warn: r.failed !== null });
    await readShown(actions);
  };
  const remove = async (): Promise<void> => {
    if (!(await actions.ask('shown.remove', { id: job.id }))) return;
    await readShown(actions);
    tell('Automation deleted. Its receipts stay');
  };
  return (
    <div className={p('au', open && 'open', !job.on && 'off')}>
      <div className={p('gl-r')}>
        <button type="button" className={p('au-t')} aria-expanded={open} onClick={onOpen}>
          {who ? <BotSigil id={job.botId} name={bot?.name} size={28} /> : <G i="bolt" s={18} />}
          <span className={p('two grow')}>
            <span>{title}</span>
            <small className={p(gone || waits || (job.on && needs.length > 0) ? 'amb' : 'muted')}>
              {who && bot ? `${bot.name} · ` : ''}
              {next}
            </small>
          </span>
          <G i={open ? 'chevd2' : 'chev_r'} s={14} c="var(--t3)" />
        </button>
        <Toggle on={job.on} label={`${job.on ? 'Turn off' : 'Turn on'}: ${title}`} onChange={(on) => set({ on })} />
      </div>
      {open ? (
        <div className={p('au-b')}>
          <div className={p('au-l')}>
            <small className={p('muted')}>What it did</small>
            {job.log.length === 0 ? <p className={p('muted')}>It hasn’t run yet</p> : null}
            {job.log.slice(0, 5).map((d) => (
              <div key={d.id} className={p('au-r')}>
                {d.threadId ? (
                  <button type="button" className={p('grow')} style={{ textAlign: 'left' }} onClick={() => void actions.openThread(d.threadId!)}>
                    {d.words}
                  </button>
                ) : (
                  <span className={p('grow')}>{d.words}</span>
                )}
                {d.back ? <Link onClick={() => void back(d)}>Put It Back</Link> : null}
                <small className={p(asks(d) ? 'amb' : 'muted')}>{SAID[d.state]}</small>
                <small className={p('muted num')}>{formatRelative(d.at)}</small>
              </div>
            ))}
          </div>
          <p className={p('muted')}>{job.steps.some((s) => s.k === 'reply') ? 'This one asks you every time, because it writes in your name' : job.ask > 9 ? 'You showed it once. It asks you every time' : job.ask > 0 ? `You showed it once. It asks you ${job.ask === 1 ? 'one more time' : `${job.ask} more times`}, then does it on its own` : 'You showed it once. It does this on its own and leaves a receipt'}</p>
          {sure ? (
            <div className={p('row g8')}>
              <small className={p('grow')}>Delete it? Its receipts stay</small>
              <Btn kind="ghost" onClick={() => setSure(false)}>
                Cancel
              </Btn>
              <Btn onClick={() => void remove()}>Delete</Btn>
            </div>
          ) : (
            <div className={p('row g8')}>
              <Btn onClick={() => openTool('showonce', { jobId: job.id })}>Edit</Btn>
              <span className={p('grow')} />
              <Btn kind="ghost" onClick={() => setSure(true)}>
                Delete
              </Btn>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
