import { useEffect, useRef, useState } from 'react';
import { G, p } from '../p.js';
import { playSound } from '../sounds.js';
import { tell } from '../tell.js';
import { addMinute, clockOf, holdTimer, leftOf, lengthWords, startTimer, stopTimer, takeDone, useTimers } from '../timers.js';
import { rightMenu } from './Right.js';

/** The countdown in the top bar, and what happens when it reaches the end. */
export function TimerButton(): JSX.Element | null {
  const list = useTimers();
  const [, tick] = useState(0);
  const box = useRef<HTMLButtonElement>(null);
  const some = list.length > 0;
  useEffect(() => {
    if (!some) return undefined;
    const t = setInterval(() => {
      for (const d of takeDone()) {
        [0, 450, 900].forEach((ms) => setTimeout(() => playSound('wait'), ms));
        tell(d.name === 'Timer' ? `Your ${lengthWords(d.seconds)} timer is done` : d.name, { warn: true, act: '5 More Minutes', run: () => startTimer(300, d.name) });
      }
      tick((n) => n + 1);
    }, 250);
    return () => clearInterval(t);
  }, [some]);
  const next = [...list].sort((a, b) => leftOf(a) - leftOf(b))[0];
  if (!next) return null;
  return (
    <button
      ref={box}
      type="button"
      id="tb-timer"
      className={p('tbtn')}
      title={next.name}
      aria-label={`${next.name}, ${clockOf(leftOf(next))} left`}
      aria-haspopup="menu"
      onClick={() => {
        const r = box.current!.getBoundingClientRect();
        rightMenu(
          { x: r.left, y: r.bottom + 6 },
          list.flatMap((t, i) => [
            ...(i > 0 ? [null] : []),
            { label: `${t.held === null ? 'Pause' : 'Carry On'}: ${t.name}`, note: clockOf(leftOf(t)), run: () => holdTimer(t.id) },
            { label: 'Add a Minute', run: () => addMinute(t.id) },
            { label: 'Stop', run: () => stopTimer(t.id) },
          ]),
        );
      }}
    >
      <G i="clock" s={14} />
      <span className={p('num')}>{clockOf(leftOf(next))}</span>
      {list.length > 1 ? <small className={p('muted num')}>+{list.length - 1}</small> : null}
    </button>
  );
}
