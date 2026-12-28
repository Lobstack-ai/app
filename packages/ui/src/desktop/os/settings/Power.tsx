import { useEffect } from 'react';
import type { EnergyState, PowerSpeed } from '@harness/core';
import { useActions } from '../../../state/app.js';
import { batteryLog } from '../../batteryLog.js';
import { openSystemSettings } from '../../machine.js';
import { p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { Scard, Sh3, Srow, Trow, Waiting, useAsk, useDo } from './rows.js';

/** System › Power and Battery. A computer with no battery shows only what it has. */

const SPEEDS: ReadonlyArray<readonly [PowerSpeed, string, string]> = [
  ['save', 'Save Power', 'Slower, quieter and cooler. The battery lasts longer'],
  ['auto', 'Automatic', 'Slows down when you’re reading, speeds up for jobs'],
  ['full', 'Full Speed', 'Fastest local models. The fan may run'],
];
const minutes = (list: readonly number[], now: number | null): Array<readonly [string, string]> =>
  [...new Set([...list, ...(now === null ? [] : [now])])]
    .sort((a, b) => (a || Infinity) - (b || Infinity))
    .map((m) => [String(m), m === 0 ? 'Never' : m % 60 === 0 ? (m === 60 ? '1 Hour' : `${m / 60} Hours`) : `${m} Minutes`] as const);
const lasts = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`);

export function Power(): JSX.Element {
  const actions = useActions();
  const run = useDo();
  const { hours } = batteryLog.use();
  const { got, problem, put, again } = useAsk('machine.energy', {});
  useEffect(() => {
    const t = setInterval(() => void again(), 60_000);
    return () => clearInterval(t);
  }, [again]);
  if (!got) return <Waiting problem={problem} again={again} />;
  const { battery: b, speed, rules } = got;
  const change = async (to: Partial<Change>): Promise<void> => {
    const next = await run('machine.setEnergy', to, 'power');
    if (next) put(next);
  };
  const says = (text: string): void => actions.store.toast('info', text);
  return (
    <>
      {b ? (
        <>
          <div className={p('pw-hero')}>
            <div className={p('pw-big num')}>
              {b.percent}
              <small>%</small>
            </div>
            <div className={p('two grow')}>
              <b>{b.charging ? 'Charging' : b.plugged ? 'Plugged in' : 'On battery'}</b>
              <span className={p('muted')}>{b.charging ? 'It fills up while you work' : b.plugged ? 'The battery isn’t being used' : b.minutes ? `About ${lasts(b.minutes)} left the way you’re using it now` : 'Working out how long is left'}</span>
            </div>
          </div>
          <Chart now={b.percent} hours={hours} low={rules.low} />
        </>
      ) : (
        <div className={p('pw-hero')}>
          <div className={p('two grow')}>
            <b>Plugged in</b>
            <span className={p('muted')}>This computer has no battery</span>
          </div>
        </div>
      )}

      {speed ? (
        <>
          <Sh3>Speed</Sh3>
          <div className={p('seg big pw-seg')} role="group" aria-label="Speed">
            {SPEEDS.map(([id, name]) => (
              <button key={id} type="button" className={p(speed === id && 'on')} aria-pressed={speed === id} onClick={() => void change({ speed: id })}>
                {name}
              </button>
            ))}
          </div>
          <p className={p('muted pw-exp')}>{SPEEDS.find(([id]) => id === speed)![2]}</p>
        </>
      ) : null}

      {b ? (
        <>
          <Sh3>What Used It Today</Sh3>
          <Scard>
            <Srow note="Your system keeps this list, app by app" end={<Btn onClick={() => void openSystemSettings(actions, 'battery')}>See the List</Btn>}>
              Battery use
            </Srow>
          </Scard>
          <Sh3>Agents on Battery</Sh3>
          <Scard>
            <Srow
              note="Jobs that are running finish. New ones wait until you plug in"
              end={
                <Pick
                  label="Below 20%"
                  value={rules.low}
                  options={[
                    ['pause', 'Pause Agents'],
                    ['go', 'Keep Going'],
                  ]}
                  onPick={(low) => void change({ low })}
                />
              }
            >
              Below 20%
            </Srow>
            <Srow
              note="An agent uses the model you picked for it, on battery too"
              end={
                <Pick
                  label="Local models"
                  value="same"
                  options={[
                    ['same', 'Same as Plugged In'],
                    ['small', 'Use a Smaller One'],
                    ['plan', 'Use My Plans'],
                  ]}
                  onPick={(v) => v !== 'same' && says('LobstackOS can’t switch models by itself yet. Pick one for each agent on its page')}
                />
              }
            >
              Local models
            </Srow>
          </Scard>
        </>
      ) : null}

      <Sh3>Screen and Sleep</Sh3>
      <Scard>
        {got.screenOff !== null ? <Srow end={<Pick label="Turn the screen off after" value={String(got.screenOff)} options={minutes([5, 10, 30, 0], got.screenOff)} onPick={(v) => void change({ screenOff: Number(v) })} />}>Turn the screen off after</Srow> : null}
        {got.sleep !== null ? <Srow end={<Pick label="Sleep after" value={String(got.sleep)} options={minutes([15, 30, 60, 0], got.sleep)} onPick={(v) => void change({ sleep: Number(v) })} />}>Sleep after</Srow> : null}
        <Trow name="Stay awake while agents work" note={b ? 'Only when it’s plugged in. The screen still turns off' : 'The screen still turns off'} on={rules.awake} onChange={(awake) => void change({ awake })} />
        {got.lid ? (
          <Srow
            end={
              <Pick
                label="When you close the lid"
                value={got.lid}
                options={[
                  ['sleep', 'Sleep'],
                  ['work', 'Agents Keep Working'],
                ]}
                onPick={(lid) => void change({ lid })}
              />
            }
          >
            When you close the lid
          </Srow>
        ) : null}
        {got.screenOff === null && got.sleep === null ? (
          <Srow note="Your system decides when to sleep" end={<Btn onClick={() => void openSystemSettings(actions, 'power')}>Open Settings</Btn>}>
            Screen and sleep times
          </Srow>
        ) : null}
      </Scard>

      {b ? (
        <>
          <Sh3>Battery Care</Sh3>
          <Scard>
            <Trow name="Stop charging at 80%" note="Makes the battery last more years. The computer’s maker sets this, in its own app" on={false} onChange={() => actions.store.toast('warn', 'Only the app from the computer’s maker can change this', { label: 'Open Settings', run: () => void openSystemSettings(actions, 'battery') })} />
            {b.health !== null ? (
              <Srow
                end={
                  <span className={p('muted num')}>
                    {b.health}%{b.cycles !== null ? `, ${b.cycles} charges` : ''}
                  </span>
                }
              >
                Health
              </Srow>
            ) : null}
          </Scard>
        </>
      ) : null}
    </>
  );
}
type Change = { speed: PowerSpeed; screenOff: number; sleep: number; lid: 'sleep' | 'work'; low: EnergyState['rules']['low']; awake: boolean };

/** The last day, an hour to a bar. Hours the computer was off are empty. */
function Chart({ now, hours, low }: { now: number; hours: readonly { h: number; p: number; c: boolean }[]; low: 'pause' | 'go' }): JSX.Element {
  const hour = Math.floor(Date.now() / 3_600_000);
  const bars = Array.from({ length: 24 }, (_, i) => (i === 23 ? { p: now, c: false } : (hours.find((x) => x.h === hour - 23 + i) ?? null)));
  const least = Math.min(...bars.filter((x) => x !== null).map((x) => x.p));
  const clock = (ago: number): string => new Date(Date.now() - ago * 3_600_000).toLocaleTimeString(undefined, { hour: 'numeric' });
  return (
    <div className={p('pw-ch')} role="img" aria-label={`Battery over the last 24 hours. Lowest ${least}%, now ${now}%`}>
      <div className={p('pw-bars')}>
        {bars.map((x, i) => (
          <i key={i} className={p(x?.c && 'c', i === 23 && 'now')} style={{ height: `${x?.p ?? 0}%` }} title={x ? `${x.p}%` : 'Off'} />
        ))}
        <span className={p('pw-line')} style={{ bottom: '20%' }} />
      </div>
      <div className={p('pw-x num')}>
        {[23, 17, 11, 5].map((h) => (
          <span key={h}>{clock(h)}</span>
        ))}
        <span>Now</span>
      </div>
      <small className={p('muted pw-lg')}>
        <i />
        At 20%, agents {low === 'pause' ? 'pause' : 'keep going'}
      </small>
    </div>
  );
}
