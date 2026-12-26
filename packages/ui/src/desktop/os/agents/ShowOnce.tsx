import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Id, RunSummary } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { localTimeZone } from '../../../lib/cron.js';
import { G, p } from '../../p.js';
import { Btn, Pick, stage } from '../../parts.js';
import { cronOf, DAYS, TIMES } from './autos.js';

/**
 * Show It Once: a job done together once becomes one an agent does by itself.
 * What it learns from is a conversation that already happened, so there is
 * nothing to record: the agent reads what you did there and what you corrected.
 */
export function ShowOnce({ onClose, onMade }: { onClose: () => void; onMade: (id: Id) => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [done, setDone] = useState<RunSummary[] | null>(null);
  const bots = state.bots.filter((b) => !b.archived);
  const [botId, setBotId] = useState(bots[0]?.id ?? '');
  const [threadId, setThreadId] = useState('');
  const [days, setDays] = useState('weekday');
  const [h, setH] = useState('8');
  const [busy, setBusy] = useState(false);
  useEffect(() => void actions.homeOverview().then((o) => setDone(o ? [...o.working, ...o.recent] : [])), [actions]);
  const jobs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of done ?? []) if (r.run.botId === botId && !seen.has(r.run.threadId)) seen.set(r.run.threadId, r.threadTitle.trim() || r.run.prompt.trim().slice(0, 60) || 'A job');
    return [...seen];
  }, [done, botId]);
  useEffect(() => setThreadId(jobs[0]?.[0] ?? ''), [jobs]);
  const bot = bots.find((b) => b.id === botId);
  const learn = async (): Promise<void> => {
    setBusy(true);
    const name = jobs.find(([id]) => id === threadId)?.[1] ?? 'A job';
    const made = await actions.ask('routine.saveFromThread', { threadId, name, scheduleCron: cronOf(days, Number(h)), timezone: localTimeZone() });
    setBusy(false);
    if (!made) return;
    await actions.refreshRoutines();
    actions.store.toast('info', `${bot?.name ?? 'It'} learned it. Read what it wrote down, and change anything`);
    onMade(made.id);
    onClose();
  };
  return createPortal(
    <div
      className={p('sw-sheet')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <div className={p('nab-bg')} onClick={onClose} />
      <div className={p('pbk-box sw-box')} role="dialog" aria-modal="true" aria-label="Show it once">
        <div className={p('pbk-h')}>
          <BotSigil id={botId} name={bot?.name} size={36} />
          <span className={p('two grow')}>
            <b>Show It Once</b>
            <small className={p('muted')}>Do the job together once. The agent learns it, and does it from then on</small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={onClose}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('pbk-m sw-in')}>
          <div className={p('sho-row')}>
            <span className={p('grow')}>Who should learn it</span>
            <Pick label="Agent" value={botId} options={bots.map((b) => [b.id, b.name] as const)} onPick={setBotId} />
          </div>
          <div className={p('sho-row')}>
            <span className={p('two grow')}>
              <span>What it learns from</span>
              <small className={p('muted')}>{done === null ? 'Reading…' : jobs.length === 0 ? 'Nothing yet. Do the job with it in Lobstack first, then come back' : 'A job you did together, with everything you corrected'}</small>
            </span>
            {jobs.length > 0 ? <Pick label="Which job" value={threadId} options={jobs.map(([id, t]) => [id, t] as const)} onPick={setThreadId} /> : null}
          </div>
          <div className={p('sho-row')}>
            <span className={p('grow')}>When it does it</span>
            <Pick label="Which days" value={days} options={DAYS.map(([id, name]) => [id, name] as const)} onPick={setDays} />
            <Pick label="Time" value={h} options={TIMES} onPick={setH} />
          </div>
          <div className={p('sho-row')}>
            <span className={p('two grow')}>
              <span>What it never sees</span>
              <small className={p('muted')}>Your Wallet, passwords, PINs, or anything outside that conversation</small>
            </span>
          </div>
        </div>
        <div className={p('pbk-f')}>
          <span className={p('grow')} />
          <Btn onClick={onClose}>Cancel</Btn>
          {jobs.length === 0 && bot ? (
            <Btn kind="white" onClick={() => (onClose(), void actions.openBot(bot.id))}>
              Do It Together
            </Btn>
          ) : (
            <Btn kind="white" disabled={busy || !threadId} onClick={() => void learn()}>
              {busy ? 'Learning It…' : 'Learn It'}
            </Btn>
          )}
        </div>
      </div>
    </div>,
    stage(),
  );
}
