import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { isAstacInstall, type Approval } from '@harness/core';
import { useActions, useAppState } from '../../state/app.js';
import { botById } from '../../state/store.js';
import { BotSigil } from '../../components/Sigil.js';
import { useLock } from '../machine.js';
import { G, p } from '../p.js';
import { Btn, stage, WindowKeys } from '../parts.js';
import { useTool } from '../tools.js';
import { answer } from './Approval.js';
import { readAsk } from './asks.js';
import { pinPad } from './PinPad.js';
import { useThinksWith } from './thinksWith.js';
import { hearVoice, voice, voiceNow, wasSpoken, type VoiceNow } from './voiceNow.js';

/* Whole names, so the design's rules for each come along (gen.py reads them here). */
const STAGE = { listen: p('st-listen'), think: p('st-think'), speak: p('st-speak'), wait: p('st-wait') };
const MUTED = 'M3 3l18 18M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V6a3 3 0 0 0-5.9-.8M5 11a7 7 0 0 0 11.9 5M19 11a7 7 0 0 1-.6 2.8M12 18v3';
const SHIELD = 'M12 3l7 3v6c0 4-3 7.5-7 9-4-1.5-7-5-7-9V6z';
const CAPTIONS = 'M4 6h16v12H4zM8 10h3M8 14h6M14 10h2';
const KEYS = 'M4 7h16v10H4zM7 10h.01M10 10h.01M13 10h.01M16 10h.01M8 14h8';
const BARS = Array.from({ length: 44 }, (_, i) => ({ '--d': `${(Math.sin(i * 1.7) * 0.5 + 0.5) * 0.9}s`, '--h': 0.25 + ((i * 37) % 11) / 14 }) as CSSProperties);

/** Said out loud rather than typed: its message has a small mic. */
export const useSpoken = (id: string): boolean => useSyncExternalStore(hearVoice, () => wasSpoken(id));
export const useVoice = (): VoiceNow | null => useSyncExternalStore(hearVoice, voiceNow);

function Clock({ since }: { since: number }): JSX.Element {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((Date.now() - since) / 1000));
  return (
    <span className={p('num vx-time')}>
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
    </span>
  );
}

function saying(v: VoiceNow, name: string): [string, string] {
  if (v.muted) return ['Muted', 'Unmute to talk'];
  if (v.problem) return ['I can’t hear you', v.problem.replace(/\.$/, '')];
  if (v.busy) return [v.busy, ''];
  if (v.stage === 'think') return ['Thinking', ''];
  if (v.stage === 'speak') return [`${name} is speaking`, 'Press the wave to interrupt'];
  if (v.stage === 'wait') return ['Waiting for you', 'Say “approve” or “decline”, or tap'];
  return ['Listening', v.mode === 'hold' ? 'Hold Space while you talk' : 'Just talk. Pause and it answers'];
}

/** The whole Lobstack window, listening. */
export function VoiceView(): JSX.Element | null {
  const v = useVoice();
  const state = useAppState();
  const thinks = useThinksWith();
  const words = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const showing = v !== null && !v.small;
  useEffect(() => {
    if (words.current) words.current.scrollTop = words.current.scrollHeight;
  }, [v?.turns.length]);
  useEffect(() => {
    if (!showing) return undefined;
    box.current?.focus({ preventScroll: true });
    const typing = (e: KeyboardEvent): boolean => (e.target as HTMLElement).closest?.('input,textarea,[contenteditable]') !== null;
    const down = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !typing(e)) {
        e.preventDefault();
        voice.stop();
      }
      if (e.key === ' ' && !typing(e) && voiceNow()?.mode === 'hold') {
        e.preventDefault();
        if (!e.repeat) voice.hold(true);
      }
    };
    const up = (e: KeyboardEvent): void => {
      if (e.key === ' ') voice.hold(false);
    };
    addEventListener('keydown', down);
    addEventListener('keyup', up);
    return () => {
      removeEventListener('keydown', down);
      removeEventListener('keyup', up);
    };
  }, [showing]);
  if (!v || v.small) return null;
  const bot = botById(state, v.botId);
  const name = bot?.name ?? 'Agent';
  const [label, hint] = saying(v, name);
  const ask = v.stage === 'wait' ? [...state.pendingApprovals, ...state.threadApprovals].find((a) => a.threadId === v.threadId && a.state === 'pending') : undefined;
  return (
    <div className={`${p('vx', !v.captions && 'nocaps', v.held && 'held')} ${STAGE[v.stage]}`} role="dialog" aria-label={`Voice with ${name}`} tabIndex={-1} ref={box}>
      <div className={p('vx-top')}>
        <WindowKeys />
        <BotSigil id={v.botId} name={name} size={28} />
        <span className={p('two grow')}>
          <b>{name}</b>
          <small className={p('muted')}>
            {thinks(bot)} · <Clock since={v.since} />
          </small>
        </span>
        <button type="button" className={p('btn ghost sm', v.captions && 'on')} aria-pressed={v.captions} onClick={voice.captions}>
          <G d={CAPTIONS} s={15} />
          <span>Captions</span>
        </button>
        <button
          type="button"
          className={p('btn ghost icon sm')}
          title="Keep voice in a small bar while you work"
          aria-label="Minimize"
          onClick={() => {
            voice.small(true);
          }}
        >
          <G d="M5 12h14" s={15} />
        </button>
      </div>
      <div className={p('vx-tr')} aria-live="polite" ref={words} onClick={() => voice.interrupt()}>
        {v.turns.map((t, i) => (
          <div key={i} className={p('vx-t', t.me ? 'me' : 'ag')}>
            <small>{t.me ? 'You' : name}</small>
            <p>{t.text}</p>
          </div>
        ))}
      </div>
      <div className={p('vx-ask-slot')}>{ask ? <VoiceAsk key={ask.id} approval={ask} name={name} /> : null}</div>
      <div className={p('vx-wave')} aria-hidden="true" onClick={() => voice.interrupt()}>
        {BARS.map((style, i) => (
          <i key={i} style={style} />
        ))}
      </div>
      <div className={p('vx-st')} role="status">
        <b>{label}</b>
        <small className={p('muted')}>{hint}</small>
      </div>
      <div className={p('vx-ctl')}>
        <button type="button" className={p('vx-b', v.muted && 'on')} aria-pressed={v.muted} aria-label={v.muted ? 'Unmute' : 'Mute'} onClick={() => (v.problem && !v.muted ? voice.retry() : voice.mute())}>
          {v.muted ? <G d={MUTED} s={20} /> : <G i="mic" s={20} />}
          <small>{v.muted ? 'Muted' : v.problem ? 'Try Again' : 'Mute'}</small>
        </button>
        <div className={p('vx-seg')} role="radiogroup" aria-label="How to talk">
          {(
            [
              ['free', 'Just Talk'],
              ['hold', 'Hold Space'],
            ] as const
          ).map(([mode, words]) => (
            <button key={mode} type="button" role="radio" aria-checked={v.mode === mode} className={p(v.mode === mode && 'on')} onClick={(e) => (voice.mode(mode), e.currentTarget.blur())}>
              {words}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={p('vx-b')}
          aria-label="Type instead"
          onClick={() => {
            voice.stop();
            setTimeout(() => document.getElementById('lob-say')?.focus(), 50);
          }}
        >
          <G d={KEYS} s={20} />
          <small>Type</small>
        </button>
        <button type="button" className={p('vx-end')} onClick={() => voice.stop()}>
          End
        </button>
      </div>
      <small className={p('vx-note muted')}>
        <G d={SHIELD} s={11} />
        Your voice becomes text on this computer. Nothing is recorded
      </small>
    </div>
  );
}

/** What it is asking, answered out loud or with a press. Money takes the PIN too. */
function VoiceAsk({ approval: a, name }: { approval: Approval; name: string }): JSX.Element {
  const actions = useActions();
  const lock = useLock();
  const it = readAsk(a, name);
  const money = it.warn === 'Moves money';
  /* A yes said out loud is a yes to what was read: more than fits here is read on its card first. */
  const long = !money && (isAstacInstall(a) || it.code !== null || it.document === true || (it.words?.length ?? 0) > 200);
  const row = (k: string): string | undefined => it.rows.find(([x]) => x === k)?.[1];
  const [busy, setBusy] = useState(false);
  const say = (yes: boolean): void => {
    if (busy) return;
    if (yes && long) return voice.small(true);
    const send = async (by: { pin?: string; device?: boolean } = {}): Promise<string | null> => {
      setBusy(true);
      const wrong = await answer(actions, { approvalId: a.id, decision: yes ? 'approve_once' : 'deny', ...by });
      setBusy(false);
      if (!wrong) voice.went();
      return wrong;
    };
    if (yes && money && lock?.hasPin) return pinPad.open({ botId: a.botId, title: `Pay ${row('To') ?? ''} ${it.amount ?? ''}`.trim(), go: send });
    void send().then((w) => w && actions.store.toast('error', w));
  };
  const now = useRef(say);
  now.current = say;
  useEffect(() => {
    voice.asks((yes) => now.current(yes));
    return () => voice.asks(null);
  }, []);
  return (
    <div className={p('vx-ask')}>
      <div className={p('row g8')}>
        <BotSigil id={a.botId} name={name} size={22} />
        <b className={p('grow')}>{it.title}</b>
        {it.amount ? <b className={p('num')}>{it.amount}</b> : null}
      </div>
      {money && row('From') ? (
        <small className={p('muted')}>
          From {row('From')} to {row('To')}
        </small>
      ) : it.words ? (
        <small className={p('muted')}>{it.words.slice(0, 200)}</small>
      ) : null}
      <div className={p('row g8')}>
        <button type="button" className={long ? p('btn white grow') : p('btn gold grow')} disabled={busy} onClick={() => say(true)}>
          {long ? 'Read It First' : 'Approve'}
        </button>
        <Btn kind="subtle" className="grow" disabled={busy} onClick={() => say(false)}>
          Decline
        </Btn>
      </div>
      {long ? <small className={p('muted')}>There’s more to it than fits here. Read it on its card, then say yes there</small> : null}
      {money && lock?.hasPin ? <small className={p('muted')}>Saying “approve” isn’t enough for money. You’ll also enter your PIN</small> : null}
    </div>
  );
}

/** Voice in a small bar at the top, while you do something else. */
export function VoicePill({ onOpen }: { onOpen: () => void }): JSX.Element | null {
  const v = useVoice();
  const state = useAppState();
  const actions = useActions();
  /* Asked for by a menu or a key, with an agent in mind or not. */
  useTool('voice', (d) => {
    const id = typeof d['botId'] === 'string' ? d['botId'] : (state.thread?.botId ?? state.bots.find((b) => !b.archived)?.id);
    if (!id) return actions.store.toast('info', 'Make an agent first, then talk to it');
    onOpen();
    void (state.thread?.botId === id ? Promise.resolve() : actions.openBot(id)).then(() => {
      const t = actions.store.getSnapshot().thread;
      if (t?.botId === id) voice.start(actions, id, t.id);
    });
  });
  if (!v?.small) return null;
  const name = botById(state, v.botId)?.name ?? 'Agent';
  const open = (): void => {
    onOpen();
    voice.small(false);
  };
  return createPortal(
    <div id="vpill" role="status" className={STAGE[v.stage]}>
      <button type="button" className={p('vp-main')} title="Open voice" onClick={open}>
        <BotSigil id={v.botId} name={name} size={22} />
        <span className={p('two')}>
          <b>{name}</b>
          <small>
            <span className={p('vp-st')}>{saying(v, name)[0]}</span> · <Clock since={v.since} />
          </small>
        </span>
        <span className={p('vp-wave')} aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
      </button>
      <span className={p('vp-sep')} />
      <button type="button" className={p('vp-b', v.muted && 'on')} aria-label={v.muted ? 'Unmute' : 'Mute'} title={v.muted ? 'Unmute' : 'Mute'} onClick={voice.mute}>
        {v.muted ? <G d={MUTED} s={15} /> : <G i="mic" s={15} />}
      </button>
      <button type="button" className={p('vp-b')} aria-label="Open voice" title="Open" onClick={open}>
        <G d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" s={15} />
      </button>
      <button type="button" className={p('vp-end')} onClick={() => voice.stop()}>
        End
      </button>
    </div>,
    stage(),
  );
}
