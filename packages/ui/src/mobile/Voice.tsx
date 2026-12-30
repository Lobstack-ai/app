import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bot, Id } from '@harness/core';
import { useActions, useAppState } from '../state/app.js';
import { createDictation, type DictationState } from '../lib/dictation.js';
import { startRecording } from '../lib/record.js';
import { transcribe } from '../lib/transcribe.js';
import { canSpeak, hush, keepSpeech, prepareEars, sayIt } from '../lib/speech.js';
import { Answers } from './Approve.js';
import { askOf, useComputers } from './data.js';
import { paymentFacts } from '../phone/words.js';
import { useExtras } from './nav.js';
import { Av, Ic, m } from './m.js';

/**
 * Talking out loud with an agent. You speak, tap the microphone when you have
 * finished, and it answers on the screen and, with the speaker on, in your
 * device's own voice. Your words go into the conversation like typed ones.
 */

type Stage = 'listen' | 'think' | 'speak' | 'wait' | 'done';

/** Words a voice should say: no code, no marks, no addresses. */
export function speakable(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/gm, '')
    .replace(/[*_`~|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const BARS = Array.from({ length: 32 }, (_, i) => ({ '--d': `${((Math.sin(i * 1.7) * 0.5 + 0.5) * 0.9).toFixed(3)}s`, '--h': (0.25 + ((i * 37) % 11) / 14).toFixed(3) }) as React.CSSProperties);

export function Voice({ bot, threadId, onClose }: { bot: Bot; threadId: Id; onClose: () => void }): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const { phone } = useExtras();
  const { here } = useComputers();
  const [mic, setMic] = useState<DictationState>({ kind: 'idle' });
  const [turns, setTurns] = useState<string[]>([]);
  const [asked, setAsked] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [aloud, setAloud] = useState(true);
  const [captions, setCaptions] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const words = useRef<HTMLDivElement>(null);
  const said = useRef<string | null>(null);
  const dictation = useMemo(() => createDictation({ record: startRecording, toText: transcribe, prepare: prepareEars }, setMic), []);
  useEffect(() => keepSpeech(actions), [actions]);

  useEffect(() => {
    void dictation.press();
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => {
      clearInterval(t);
      dictation.abandon();
      hush();
    };
  }, [dictation]);

  /* The answer is the newest reply after what was said, once its job is over. */
  const ids = state.thread?.id === threadId ? state.messageIds : [];
  const answerId = asked === null ? null : (ids.slice(asked).filter((id) => actions.store.getMessage(id)?.authorKind === 'bot').at(-1) ?? null);
  const answer = answerId ? speakable(actions.store.getMessage(answerId)?.bodyMd ?? '') : '';
  const run = answerId ? state.runs.find((r) => r.messageId === answerId) : undefined;
  const busy = asked !== null && (!run || run.status === 'running' || run.status === 'queued');
  const ask = state.threadApprovals.find((a) => a.state === 'pending') ?? null;

  useEffect(() => {
    if (busy || !answer || !answerId || said.current === answerId) return;
    said.current = answerId;
    if (!aloud || !canSpeak()) return;
    setSpeaking(true);
    sayIt(answer, { botId: bot.id, done: () => setSpeaking(false) });
  }, [aloud, answer, answerId, busy, bot.id]);
  useEffect(() => {
    if (words.current) words.current.scrollTop = words.current.scrollHeight;
  }, [answer, turns.length]);

  const stage: Stage = mic.kind === 'listening' ? 'listen' : mic.kind === 'thinking' || mic.kind === 'preparing' ? 'think' : speaking ? 'speak' : ask ? 'wait' : busy ? 'think' : 'done';
  const problem = mic.kind === 'problem' ? mic.message : null;
  const [label, hint] = problem
    ? ['I can’t hear you', problem]
    : {
        listen: ['Listening', 'Tap the mic when you’ve finished'],
        think: [mic.kind === 'thinking' ? 'Writing down what you said' : mic.kind === 'preparing' ? (mic.total > 0 ? `Getting ready to listen, ${Math.round((mic.done / mic.total) * 100)}%` : 'Getting ready to listen') : 'Thinking', ''],
        speak: [`${bot.name} is speaking`, 'Tap the mic to interrupt'],
        wait: ['Waiting for you', 'Answer it here, or in the conversation'],
        done: [asked === null ? 'Ready' : 'Your turn', 'Tap the mic to talk, or end'],
      }[stage];

  const tap = async (): Promise<void> => {
    hush();
    setSpeaking(false);
    if (mic.kind !== 'listening') return dictation.press();
    const text = (await dictation.release())?.trim();
    if (!text) return;
    setTurns((t) => [...t, text]);
    setAsked(ids.length);
    await actions.send(text);
  };
  const end = (): void => {
    if (turns.length > 0) actions.store.toast('info', 'Voice ended. What you said is in the chat');
    onClose();
  };
  const money = ask ? paymentFacts(ask) : null;

  return (
    <div className={`${m('voice pv', `st-${stage}`)}`} role="dialog" aria-label={`Voice with ${bot.name}`}>
      <div className={m('pv-top')}>
        <Av id={bot.id} name={bot.name} s={30} />
        <span className={m('two')}>
          <b>{bot.name}</b>
          <small className={m('muted')}>
            {here} ·{' '}
            <span className={m('num')}>
              {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </span>
          </small>
        </span>
        <button type="button" className={m('pv-cc', captions && 'on')} aria-pressed={captions} aria-label="Show the words" onClick={() => setCaptions(!captions)}>
          CC
        </button>
      </div>
      <div className={m('pv-tr', !captions && 'off')} aria-live="polite" ref={words}>
        {turns.length > 0 ? (
          <div className={m('pv-t me')}>
            <small>You</small>
            <p>{turns.at(-1)}</p>
          </div>
        ) : null}
        {answer && !busy ? (
          <div className={m('pv-t')}>
            <small>{bot.name}</small>
            <p>{answer}</p>
          </div>
        ) : null}
      </div>
      <div className="mob-slot">
        {ask && stage !== 'listen' ? (
          <div className={m('pv-ask')}>
            <div className={m('pv-ah')}>
              <Av id={ask.botId} name={bot.name} s={24} />
              <b>{askOf(ask).question}</b>
            </div>
            {money ? (
              <>
                <div className={m('big num pv-amt')}>{money.amount}</div>
                <small className={m('muted')}>From {money.method}</small>
              </>
            ) : null}
            <div className={m('pv-ab')}>
              <Answers approval={ask} small />
            </div>
          </div>
        ) : null}
      </div>
      <div className={m('pv-wave')} aria-hidden="true">
        {BARS.map((style, i) => (
          <i key={i} style={style} />
        ))}
      </div>
      <div className={m('pv-st')} role="status">
        <b>{label}</b>
        <small className={m('muted')}>{hint}</small>
      </div>
      <div className={m('pv-ctl')}>
        <button type="button" className={m('pv-b', mic.kind === 'listening' && 'on')} aria-label={mic.kind === 'listening' ? 'Finished talking' : 'Talk'} disabled={mic.kind === 'thinking' || mic.kind === 'preparing'} onClick={() => void tap()}>
          <Ic i="mic" s={24} />
        </button>
        <button
          type="button"
          className={m('pv-b')}
          aria-label={aloud ? 'Stop reading answers out loud' : 'Read answers out loud'}
          aria-pressed={aloud}
          onClick={() => {
            if (aloud) hush();
            setAloud(!aloud);
          }}
        >
          <Ic i={aloud ? 'speaker' : 'quiet'} s={24} />
        </button>
        <button
          type="button"
          className={m('pv-b')}
          aria-label="Type instead"
          onClick={() => {
            onClose();
            setTimeout(() => document.getElementById('m-cin')?.focus(), 50);
          }}
        >
          <Ic i="keys" s={24} />
        </button>
        <button type="button" className={m('pv-end')} onClick={end}>
          End
        </button>
      </div>
      <small className={m('muted vfoot')}>{phone ? 'Turned into text on this phone. Nothing is recorded' : 'Turned into text on your computer. Nothing is recorded'}</small>
    </div>
  );
}
