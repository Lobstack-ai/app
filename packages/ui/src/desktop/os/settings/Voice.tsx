import { useEffect, useRef, useState } from 'react';
import { LOBSTACK_VOICES, type SpeechPace } from '@harness/core';
import { useActions, useAppState } from '../../../state/app.js';
import { BotSigil } from '../../../components/Sigil.js';
import { getSpeech, hush, playSample, removeVoice, sayIt, useSpeech, voicePrefs } from '../../../lib/speech.js';
import { Bar } from '../../lob/Cards.js';
import { G, p } from '../../p.js';
import { Btn, Pick } from '../../parts.js';
import { easePrefs } from '../../prefs.js';
import { bytes, Irow, Lead, Muted, Scard, Seg, Sh3, Srow, Trow } from './rows.js';

/** Personalization › Lobstack's Voice: who reads things out, how fast, and which agents sound different. */

const PACES: ReadonlyArray<readonly [SpeechPace, string]> = [
  ['slow', 'Slower'],
  ['normal', 'Normal'],
  ['fast', 'Faster'],
];
const TRY = 'Good morning. Three jobs finished overnight, and two things need your yes. Shall I read them to you?';
const SOUNDS = { woman: 'woman’s voice', man: 'man’s voice' } as const;

export function Voice(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const speech = useSpeech();
  const { who, pace, each, alarms } = voicePrefs.use();
  const ease = easePrefs.use();
  const [playing, setPlaying] = useState<string | null>(null);
  const quiet = useRef<() => void>(() => undefined);
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      quiet.current();
      hush();
    },
    [],
  );
  const v = speech?.voice;
  const has = v?.state === 'ready';
  const bots = state.bots.filter((b) => !b.archived);

  const still = (): void => {
    quiet.current();
    hush();
    setPlaying(null);
  };
  /* What is playing when it ends may be the next one already. */
  const over = (id: string) => (): void => setPlaying((now) => (now === id ? null : now));
  const hearIt = (id: string): void => {
    const was = playing;
    still();
    if (was === id) return;
    setPlaying(id);
    if (id === 'try') sayIt(TRY, { done: over(id) });
    else if (id === 'computer') sayIt(TRY, { who: id, done: over(id) });
    else quiet.current = playSample(id, over(id));
  };
  const get = async (): Promise<void> => {
    setBusy(true);
    const got = await getSpeech('voice');
    setBusy(false);
    if (got?.voice.state === 'ready') actions.store.toast('info', 'Lobstack’s voice is on this computer', { label: 'Hear It', run: () => sayIt(TRY) });
  };

  const card = (id: string, name: string, line: string): JSX.Element => (
    <div key={id} className="os-vo-1" data-on={who === id || undefined}>
      <button type="button" className="os-vo-p" aria-pressed={who === id} onClick={() => voicePrefs.set({ who: id })}>
        <b>{name}</b>
        <small>{line}</small>
      </button>
      <Btn kind="ghost icon" aria-label={playing === id ? `Stop ${name}` : `Hear ${name}`} title={playing === id ? 'Stop' : 'Hear it'} onClick={() => hearIt(id)}>
        {playing === id ? <G d="M7 7h10v10H7z" s={16} /> : <G d="M8 5l11 7-11 7z" s={16} />}
      </Btn>
    </div>
  );

  return (
    <>
      <Lead>Reads you the brief, what waits for your yes, and what your agents say. It runs on this computer, so nothing you hear is sent anywhere</Lead>
      {v && !has ? (
        <Scard>
          <Srow
            note={v.state === 'getting' ? <Bar done={v.received} of={v.size} /> : (v.problem ?? 'Until it’s here, your computer’s own voice does the reading')}
            end={
              v.state === 'getting' ? (
                <span className={p('num sm muted')}>
                  {bytes(v.received)} of {bytes(v.size)}
                </span>
              ) : (
                <Btn kind="white" disabled={busy} onClick={() => void get()}>
                  {v.problem ? 'Try Again' : 'Download'} · {bytes(v.size)}
                </Btn>
              )
            }
          >
            {v.state === 'getting' ? 'Getting the voices' : v.problem ? 'The voices didn’t finish downloading' : 'Get these voices once, then they work offline'}
          </Srow>
        </Scard>
      ) : null}
      <Sh3>Voice</Sh3>
      <div className="os-vo" role="group" aria-label="Voice">
        {LOBSTACK_VOICES.map((x) => card(x.id, x.name, `${x.accent}, ${SOUNDS[x.sounds]}`))}
        {globalThis.speechSynthesis ? card('computer', 'Your Computer’s', 'More languages') : null}
      </div>
      <Muted>These voices speak English. Anything else is read by your computer’s own voice.</Muted>
      <Sh3>Speed</Sh3>
      <Scard>
        <Srow end={<Seg label="Speed" value={pace} options={PACES} onPick={(next) => voicePrefs.set({ pace: next })} />}>How fast it talks</Srow>
        <Srow end={<Btn onClick={() => hearIt('try')}>{playing === 'try' ? 'Stop' : 'Read Something'}</Btn>}>Try it</Srow>
      </Scard>
      <Sh3>What It Reads by Itself</Sh3>
      <Scard>
        <Trow name="New approvals" note="Who is asking, and what for. You still answer with a click" on={ease.aloud} onChange={(aloud) => easePrefs.set({ aloud })} />
        <Trow name="Alarms" note="Says what the alarm is for when it goes off" on={alarms} onChange={(on) => voicePrefs.set({ alarms: on })} />
      </Scard>
      {bots.length > 0 ? (
        <>
          <Sh3>Your Agents</Sh3>
          <Scard>
            {bots.map((b) => (
              <Irow
                key={b.id}
                lead={<BotSigil id={b.id} name={b.name} size={32} />}
                name={b.name}
                end={
                  <Pick
                    label={`${b.name}’s voice`}
                    value={each[b.id] ?? ''}
                    options={[['', 'Same as Lobstack'], ...LOBSTACK_VOICES.map((x) => [x.id, x.name] as const)]}
                    onPick={(id) => {
                      const { [b.id]: _was, ...rest } = each;
                      voicePrefs.set({ each: id ? { ...rest, [b.id]: id } : rest });
                      if (id) hearIt(id);
                    }}
                  />
                }
              />
            ))}
          </Scard>
        </>
      ) : null}
      {has ? (
        <Scard>
          <Srow note="Phonon, by Gradium. Apache 2.0" end={<Btn kind="subtle" onClick={() => (still(), void removeVoice())}>Remove from This Computer</Btn>}>
            {bytes(v.size)} on this computer
          </Srow>
        </Scard>
      ) : null}
    </>
  );
}
