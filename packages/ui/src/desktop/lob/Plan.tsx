import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { stepSends, type LaidStep } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { workName } from '../../lib/runtimes.js';
import { G, p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { jobsAt } from './jobs.js';
import { plan } from './plan.js';
import { StepsEditor } from './StepsEditor.js';

type Row = LaidStep & { key: number };
let keys = 0;

/** The plan: one line a step, in the order you want, before anything starts. */
export function PlanSheet({ onHome }: { onHome: () => void }): JSX.Element | null {
  const job = useSyncExternalStore(plan.hear, plan.now);
  return job ? <Laid key={job} job={job} onHome={onHome} /> : null;
}

function Laid({ job, onHome }: { job: string; onHome: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const own = useOwnRuntime();
  const bots = state.bots.filter((b) => !b.archived);
  const [steps, setSteps] = useState<Row[] | null>(null);
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    void actions.ask('relay.make', { text: job }).then((got) => {
      if (!live) return;
      const first = bots[0]?.id ?? '';
      const made = got && got.steps.length > 0 ? got.steps : [{ botId: first, part: job, ask: stepSends(job) }];
      setSteps(made.map((s) => ({ ...s, key: (keys += 1) })));
      setTimeout(() => start.current?.focus({ preventScroll: true }), 0);
    });
    return () => {
      live = false;
    };
  }, [actions, job]);
  useEffect(() => {
    const esc = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || document.getElementById('tbmenu')) return;
      e.preventDefault();
      e.stopPropagation();
      plan.close(false);
    };
    addEventListener('keydown', esc, true);
    return () => removeEventListener('keydown', esc, true);
  }, []);
  const list = steps ?? [];
  const go = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const got = await actions.ask('relay.start', { text: job, steps: list.filter((s) => s.part.trim()).map(({ botId, part, ask }) => ({ botId, part: part.trim(), ask })) });
    setBusy(false);
    if (!got) return;
    jobsAt.put(got);
    plan.close(true);
    onHome();
  };
  const agents = new Set(list.map((s) => s.botId)).size;
  const ready = list.some((s) => s.part.trim());

  return createPortal(
    <div id="plan" onPointerDown={(e) => e.target === e.currentTarget && plan.close(false)}>
      <div className={p('planbox')} role="dialog" aria-modal="true" aria-label="Lobstack’s plan">
        <div className={p('pb-h')}>
          <span className={p('two grow')}>
            <b>{job}</b>
            <small className={p('muted')}>{steps === null ? 'Working out the steps' : `${list.length} ${list.length === 1 ? 'step' : 'steps'} · ${agents} ${agents === 1 ? 'agent' : 'agents'}`}</small>
          </span>
          <Btn kind="ghost icon" aria-label="Close" onClick={() => plan.close(false)}>
            <G i="x" s={16} />
          </Btn>
        </div>
        <div className={p('pb-l', edit && 'ed')}>
          {steps === null
            ? [58, 44, 66].map((w) => (
                <div key={w} className={p('pb-s pb-w')}>
                  <i />
                  <i />
                  <i style={{ width: `${w}%` }} />
                </div>
              ))
            : null}
          {edit ? <StepsEditor list={list} bots={bots} must={stepSends} onChange={setSteps} onNew={() => ({ key: (keys += 1), botId: list.at(-1)?.botId ?? bots[0]?.id ?? '', part: '', ask: false })} /> : null}
          {(edit ? [] : list).map((s, i) => {
            const on = stepSends(s.part) || s.ask;
            const name = botById(state, s.botId)?.name ?? 'Agent';
            return (
              <div key={s.key} className={p('pb-s')}>
                <span className={p('pn')}>{i + 1}</span>
                <BotSigil id={s.botId} name={name} size={28} />
                <span className={p('two grow')}>
                  <span>{s.part}</span>
                  <small className={p('muted')}>{name}</small>
                </span>
                {on ? <small className={p('amb')}>Asks you first</small> : null}
              </div>
            );
          })}
        </div>
        <div className={p('pb-f')}>
          <small className={p('muted grow')}>{edit ? 'Anything that sends or pays always asks' : `Runs on ${workName(null, state.models, own)}. You’re asked before anything is sent or paid`}</small>
          <Btn
            disabled={steps === null}
            onClick={() => {
              if (edit) setSteps(list.filter((s) => s.part.trim()));
              setEdit(!edit);
            }}
          >
            {edit ? 'Done' : 'Edit Steps'}
          </Btn>
          <button type="button" ref={start} className={p('btn white')} disabled={!ready || busy} onClick={() => void go()}>
            Start
          </button>
        </div>
      </div>
    </div>,
    stage(),
  );
}
