import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { stepSends, type LaidStep } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useOwnRuntime } from '../../components/WhoDoesTheWork.js';
import { workName } from '../../lib/runtimes.js';
import { G, p } from '../p.js';
import { Btn, Pick, stage, Toggle } from '../parts.js';
import { jobsAt } from './jobs.js';
import { plan } from './plan.js';

const GRIP = 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01';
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
  const [moving, setMoving] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const focus = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void actions.ask('plan.make', { text: job }).then((got) => {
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
  useEffect(() => {
    if (!focus.current) return;
    box.current?.querySelector<HTMLElement>(focus.current)?.focus();
    focus.current = null;
  }, [steps]);

  const list = steps ?? [];
  const change = (i: number, c: Partial<LaidStep>): void => setSteps(list.map((s, k) => (k === i ? { ...s, ...c } : s)));
  const move = (i: number, to: number): number => {
    if (to < 0 || to >= list.length || to === i) return i;
    const next = [...list];
    const [s] = next.splice(i, 1);
    next.splice(to, 0, s!);
    setSteps(next);
    return to;
  };
  const drag = (e: React.PointerEvent, i: number): void => {
    e.preventDefault();
    let at = i;
    let rows = list;
    setMoving(i);
    const over = (ev: PointerEvent): void => {
      const all = [...(box.current?.querySelectorAll('[data-i]') ?? [])];
      const k = all.findIndex((n, idx) => {
        const r = n.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2 + (idx >= at ? r.height / 2 : 0);
      });
      const to = k < 0 ? all.length - 1 : k;
      if (to === at) return;
      const next = [...rows];
      const [s] = next.splice(at, 1);
      next.splice(to, 0, s!);
      rows = next;
      at = to;
      setSteps(next);
      setMoving(to);
    };
    const up = (): void => {
      setMoving(null);
      removeEventListener('pointermove', over);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
    addEventListener('pointermove', over);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };
  const add = (): void => {
    focus.current = `[data-i="${list.length}"] input`;
    setSteps([...list, { key: (keys += 1), botId: list.at(-1)?.botId ?? bots[0]?.id ?? '', part: '', ask: false }]);
  };
  const go = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    const got = await actions.ask('plan.start', { text: job, steps: list.filter((s) => s.part.trim()).map(({ botId, part, ask }) => ({ botId, part: part.trim(), ask })) });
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
      <div className={p('planbox')} role="dialog" aria-modal="true" aria-label="Lobstack’s plan" ref={box}>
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
          {edit ? (
            <div className={p('pb-c')}>
              <span>Step</span>
              <span>Agent</span>
              <span>Ask me first</span>
            </div>
          ) : null}
          {list.map((s, i) => {
            const must = stepSends(s.part);
            const on = must || s.ask;
            const name = botById(state, s.botId)?.name ?? 'Agent';
            return edit ? (
              <div key={s.key} className={p('pb-s', moving === i && 'mv')} data-i={i}>
                <button
                  type="button"
                  className={p('pb-g')}
                  aria-label={`Move step ${i + 1}. Use the arrow keys`}
                  onPointerDown={(e) => drag(e, i)}
                  onKeyDown={(e) => {
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                    e.preventDefault();
                    focus.current = `[data-i="${move(i, i + (e.key === 'ArrowUp' ? -1 : 1))}"] .p-pb-g`;
                  }}
                >
                  <G d={GRIP} s={14} w={2.4} />
                </button>
                <input
                  className={p('pedit')}
                  value={s.part}
                  aria-label={`Step ${i + 1}`}
                  placeholder="What should happen"
                  onChange={(e) => change(i, { part: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    add();
                  }}
                />
                <Pick label={`Agent for step ${i + 1}`} value={s.botId} options={bots.map((b) => [b.id, b.name] as const)} onPick={(botId) => change(i, { botId })} />
                <span title={must ? 'This sends or pays, so it always asks' : undefined}>
                  <Toggle label={`Ask me before step ${i + 1}`} on={on} disabled={must} onChange={(ask) => change(i, { ask })} />
                </span>
                <Btn kind="ghost icon" aria-label={`Remove step ${i + 1}`} onClick={() => setSteps(list.filter((_, k) => k !== i))}>
                  <G i="x" s={14} />
                </Btn>
              </div>
            ) : (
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
          {edit ? (
            <button type="button" className={p('pb-add')} onClick={add}>
              <G i="plus" s={14} />
              Add a Step
            </button>
          ) : null}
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
