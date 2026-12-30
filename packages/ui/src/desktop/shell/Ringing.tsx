import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { appNotifier, readPrefs } from '../../lib/notify.js';
import { ringsWhen, snoozeAlarm, stopAlarm, useAlarmClock, useAlarms, type Ringing } from '../alarmsAt.js';
import { G, p } from '../p.js';
import { Btn, stage } from '../parts.js';
import { playSound } from '../sounds.js';
import { tell } from '../tell.js';
import { sayIt, voicePrefs } from '../../lib/speech.js';

/** Rings for a minute, then waits in silence until somebody answers it. */
const EVERY_MS = 2400;
const TIMES = 25;

/** An alarm going off, on top of everything until it is answered. */
export function RingingHost(): JSX.Element | null {
  const state = useAppState();
  const actions = useActions();
  const { ringing } = useAlarms();
  /* Seen from outside LobstackOS too, when it isn't the window in front. */
  const away = (key: string, title: string, body: string, botId: string, threadId: string): void => {
    if (!document.hasFocus()) void appNotifier()?.consider({ key, botId, threadId, title, body }, null);
  };
  useAlarmClock(({ alarm, late }: Ringing) => away(`alarm:${alarm.id}:${alarm.at}`, alarm.label, late ? `Set for ${ringsWhen(alarm.at)}` : 'Now', alarm.botId ?? '', alarm.threadId ?? ''));
  useEffect(
    () =>
      actions.transport.on('agent.told', ({ botId, threadId, text }) => {
        const prefs = readPrefs();
        if (!prefs.on || prefs.off.includes(botId)) return;
        const who = actions.store.getSnapshot().bots.find((b) => b.id === botId)?.name ?? 'An agent';
        playSound('done');
        tell(`${who}: ${text}`, { act: 'Open', run: () => void actions.openThread(threadId) });
        away(`told:${threadId}:${Date.now()}`, who, text, botId, threadId);
      }),
    [actions],
  );

  const key = ringing.map((r) => r.alarm.id).join();
  const quiet = ringing.every((r) => r.late);
  useEffect(() => {
    if (!key) return undefined;
    playSound('wait');
    if (voicePrefs.get().alarms) setTimeout(() => sayIt(ringing.map((r) => r.alarm.label).join('. ')), 900);
    if (quiet) return undefined;
    let n = 1;
    const t = setInterval(() => {
      if ((n += 1) > TIMES) return clearInterval(t);
      playSound('wait');
      setTimeout(() => playSound('wait'), 450);
    }, EVERY_MS);
    return () => clearInterval(t);
  }, [key, quiet]);

  if (ringing.length === 0) return null;
  return createPortal(
    <div className="os-ring" role="alertdialog" aria-label="Alarm">
      {ringing.map(({ alarm: a, late }) => {
        const by = a.botId ? botById(state, a.botId)?.name : undefined;
        return (
          <div key={a.id} className="os-ring-1">
            <span className="os-ring-i">
              <G i="clock" s={20} />
            </span>
            <span className={p('two grow')}>
              <b>{a.label}</b>
              <small className={p('muted')}>
                {[late ? `${ringsWhen(a.at)}, while this computer was off` : ringsWhen(a.at), by ? `Set by ${by}` : ''].filter(Boolean).join(' · ')}
              </small>
            </span>
            {a.threadId ? (
              <Btn
                kind="ghost sm"
                onClick={() => {
                  void stopAlarm(actions, a.id);
                  void actions.openThread(a.threadId!);
                }}
              >
                Open
              </Btn>
            ) : null}
            <Btn kind="sm" onClick={() => void snoozeAlarm(actions, a.id, 5)}>
              5 More Minutes
            </Btn>
            <Btn kind="white sm" onClick={() => void stopAlarm(actions, a.id)}>
              {late ? 'OK' : 'Stop'}
            </Btn>
          </div>
        );
      })}
    </div>,
    stage(),
  );
}
