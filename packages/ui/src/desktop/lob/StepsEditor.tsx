import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Bot } from '@harness/core';
import { G, p } from '../p.js';
import { Btn, Pick, Toggle } from '../parts.js';

const GRIP = 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01';

export interface StepLine {
  key: string | number;
  botId: string;
  part: string;
  ask: boolean;
}

/** The steps while they are edited: drag or arrow them into order, say who does each and which ask first. A plan and an automation share it. */
export function StepsEditor<T extends StepLine>({ list, bots, must = () => false, max = Infinity, onChange, onNew, under }: { list: readonly T[]; bots: readonly Bot[]; must?: (part: string) => boolean; max?: number; onChange: (next: T[]) => void; onNew: () => T; under?: (s: T, change: (c: Partial<T>) => void) => ReactNode }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  const [moving, setMoving] = useState<number | null>(null);
  useEffect(() => {
    if (!focus.current) return;
    box.current?.querySelector<HTMLElement>(focus.current)?.focus();
    focus.current = null;
  }, [list]);

  const change = (i: number, c: Partial<T>): void => onChange(list.map((s, k) => (k === i ? { ...s, ...c } : s)));
  const put = (rows: readonly T[], from: number, to: number): T[] => {
    const next = [...rows];
    const [s] = next.splice(from, 1);
    next.splice(to, 0, s!);
    return next;
  };
  const move = (i: number, to: number): number => {
    if (to < 0 || to >= list.length || to === i) return i;
    onChange(put(list, i, to));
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
      rows = put(rows, at, to);
      at = to;
      onChange([...rows]);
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
    if (list.length >= max) return;
    focus.current = `[data-i="${list.length}"] input`;
    onChange([...list, onNew()]);
  };

  return (
    <div ref={box}>
      <div className={p('pb-c')}>
        <span>Step</span>
        <span>Agent</span>
        <span>Ask me first</span>
      </div>
      {list.map((s, i) => {
        const locked = must(s.part);
        return (
          <div key={s.key}>
            <div className={p('pb-s', moving === i && 'mv')} data-i={i}>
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
                onChange={(e) => change(i, { part: e.target.value } as Partial<T>)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  add();
                }}
              />
              <Pick label={`Agent for step ${i + 1}`} value={s.botId} options={bots.map((b) => [b.id, b.name] as const)} onPick={(botId) => change(i, { botId } as Partial<T>)} />
              <span title={locked ? 'This sends or pays, so it always asks' : undefined}>
                <Toggle label={`Ask me before step ${i + 1}`} on={locked || s.ask} disabled={locked} onChange={(ask) => change(i, { ask } as Partial<T>)} />
              </span>
              <Btn kind="ghost icon" aria-label={`Remove step ${i + 1}`} onClick={() => onChange(list.filter((_, k) => k !== i))}>
                <G i="x" s={14} />
              </Btn>
            </div>
            {under?.(s, (c) => change(i, c))}
          </div>
        );
      })}
      {list.length < max ? (
        <button type="button" className={p('pb-add')} onClick={add}>
          <G i="plus" s={14} />
          Add a Step
        </button>
      ) : null}
    </div>
  );
}
