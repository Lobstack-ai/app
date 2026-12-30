import { useEffect, useRef, useState } from 'react';
import { G, p } from '../p.js';
import { playSound } from '../sounds.js';
import { tell } from '../tell.js';
import { addMinute, clockOf, holdTimer, leftOf, lengthWords, startTimer, stopTimer, takeDone, useTimers } from '../timers.js';
import { ringsWhen, useAlarms } from '../alarmsAt.js';
import { useActions } from '../../state/app.js';
import { rightMenu } from './Right.js';

/** The countdown in the top bar, and what happens when it reaches the end. */
export function TimerButton(): JSX.Element | null {
  const actions = useActions();
  const list = useTimers();
  /* Set for the next day: past that, it is in the menu when something nearer is. */
  const { set } = useAlarms();
  const soon = set.filter((a) => Date.parse(a.at) - Date.now() < 86_400_000);
  const [, tick] = useState(0);
  const box = useRef<HTMLButtonElement>(null);
  const some = list.length > 0 || soon.length > 0;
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
  const alarm = soon[0];
  if (!next && !alarm) return null;
  /* What comes first: a countdown under an hour, or the clock time it rings. */
  const first = next && (!alarm || Date.now() + leftOf(next) <= Date.parse(alarm.at)) ? { name: next.name, says: clockOf(leftOf(next)), words: `${clockOf(leftOf(next))} left` } : { name: alarm!.label, says: Date.parse(alarm!.at) - Date.now() < 3_600_000 ? clockOf(Date.parse(alarm!.at) - Date.now()) : ringsWhen(alarm!.at), words: ringsWhen(alarm!.at) };
  const n = list.length + soon.length;
  return (
    <button
      ref={box}
      type="button"
      id="tb-timer"
      className={p('tbtn')}
      title={first.name}
      aria-label={`${first.name}, ${first.words}`}
      aria-haspopup="menu"
      onClick={() => {
        const r = box.current!.getBoundingClientRect();
        rightMenu(
          { x: r.left, y: r.bottom + 6 },
          [
            ...list.flatMap((t, i) => [
            ...(i > 0 ? [null] : []),
            { label: `${t.held === null ? 'Pause' : 'Carry On'}: ${t.name}`, note: clockOf(leftOf(t)), run: () => holdTimer(t.id) },
            { label: 'Add a Minute', run: () => addMinute(t.id) },
            { label: 'Stop', run: () => stopTimer(t.id) },
            ]),
            ...(list.length > 0 && set.length > 0 ? [null] : []),
            ...set.slice(0, 12).map((a) => ({ label: `Turn Off: ${a.label}`, note: ringsWhen(a.at), run: () => void actions.ask('alarm.stop', { id: a.id }) })),
          ],
        );
      }}
    >
      <G i="clock" s={14} />
      <span className={p('num')}>{first.says}</span>
      {n > 1 ? <small className={p('muted num')}>+{n - 1}</small> : null}
    </button>
  );
}
