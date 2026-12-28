import { useEffect, useState } from 'react';
import { ASTAC_RUNS_CHOICES, ASTAC_RUNS_DEFAULT, type Bot, type PastRunsView } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { formatBytes } from '../../../lib/format.js';
import { G, p } from '../../p.js';
import { Btn, Link, Pick } from '../../parts.js';
import { Srow } from '../settings/rows.js';

/**
 * Runs of agents that are programs, kept so a new version can be tried on
 * them (runtime astac/pastRuns.ts). They hold what the agent read, so how long
 * is the person's to say, and they can all go now.
 */
const SHOWN = 5;

function usePast(botId?: string): readonly [PastRunsView | null, () => void] {
  const state = useAppState();
  const actions = useActions();
  const [view, setView] = useState<PastRunsView | null>(null);
  const days = state.workspace?.astacRunsDays;
  const words = state.workspace?.historyRetentionDays;
  const about = botId === undefined ? {} : { botId };
  useEffect(() => {
    let live = true;
    void actions.ask('pastRuns.list', about).then((v) => live && setView(v ?? null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, botId, days, words]);
  return [view, () => void actions.ask('pastRuns.clear', about).then((v) => v && setView(v))];
}

/** One agent's own page. */
export function PastRuns({ bot }: { bot: Bot }): JSX.Element | null {
  const actions = useActions();
  const [past, clear] = usePast(bot.id);
  const [all, setAll] = useState(false);
  const [sure, setSure] = useState(false);
  if (!past) return null;
  const ended = (r: PastRunsView['runs'][number]): string => (r.declined > 0 ? `You said no to ${r.declined}` : r.end === 'done' ? 'Finished' : r.end === 'stopped' ? 'Stopped early' : '');
  return (
    <section>
      <h3 className={p('gl-h')}>
        Past Runs
        {past.kept > SHOWN ? <Link onClick={() => setAll(!all)}>{all ? 'Show Fewer' : `Show All ${past.kept}`}</Link> : null}
      </h3>
      <div className={p('gl')}>
        {past.runs.length === 0 ? <div className={p('gl-r muted')}>None are kept</div> : null}
        {past.runs.slice(0, all ? undefined : SHOWN).map((r) => {
          const row = (
            <>
              <span className={p('grow')}>{new Date(r.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              <small className={p('muted')}>{ended(r)}</small>
            </>
          );
          return r.runId ? (
            <button key={r.at} type="button" className={p('gl-r')} onClick={() => actions.setView({ kind: 'run', runId: r.runId! })}>
              {row}
              <G i="chev_r" s={14} />
            </button>
          ) : (
            <div key={r.at} className={p('gl-r')}>
              {row}
            </div>
          );
        })}
        {past.kept > 0 ? (
          <div className={p('gl-r')}>
            <span className={p('grow muted')}>{sure ? 'This can’t be undone. Receipts stay' : 'New versions are tried on these'}</span>
            <ClearNow sure={sure} onSure={setSure} onClear={clear} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ClearNow({ sure, onSure, onClear }: { sure: boolean; onSure: (on: boolean) => void; onClear: () => void }): JSX.Element {
  return sure ? (
    <>
      <Btn onClick={() => onSure(false)}>Keep Them</Btn>
      <Btn
        onClick={() => {
          onSure(false);
          onClear();
        }}
      >
        Clear
      </Btn>
    </>
  ) : (
    <Btn kind="ghost" onClick={() => onSure(true)}>
      Clear Past Runs
    </Btn>
  );
}

const KEEP = ASTAC_RUNS_CHOICES.map((d) => [d === null ? 'forever' : String(d), d === null ? 'Until I Clear Them' : d === 0 ? 'Not at All' : d === 365 ? 'For a Year' : `For ${d} Days`] as const);

/** Settings › System › Conversations: every agent's. */
export function KeepPastRuns(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const [past, clear] = usePast();
  const [sure, setSure] = useState(false);
  const days = state.workspace?.astacRunsDays === undefined ? ASTAC_RUNS_DEFAULT : state.workspace.astacRunsDays;
  const words = state.workspace?.historyRetentionDays ?? null;
  const sooner = words !== null && days !== 0 && (days === null || days > words);
  return (
    <>
      <Srow
        note={`To try new versions of an agent on. They hold what it read, and stay on this computer${sooner ? `. Yours go after ${words === 365 ? 'a year' : `${words} days`}, as conversations do` : ''}`}
        end={<Pick label="Keep past runs" value={days === null ? 'forever' : String(days)} options={KEEP} onPick={(v) => void actions.updateWorkspace({ astacRunsDays: v === 'forever' ? null : Number(v) })} />}
      >
        Keep past runs
      </Srow>
      {past && past.kept > 0 ? (
        <Srow note={sure ? 'This can’t be undone. Receipts stay' : formatBytes(past.bytes)} end={<ClearNow sure={sure} onSure={setSure} onClear={clear} />}>
          {past.kept === 1 ? '1 past run kept' : `${past.kept} past runs kept`}
        </Srow>
      ) : null}
    </>
  );
}
