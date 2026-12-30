import { useEffect, useMemo, useRef, useState } from 'react';
import { imeComposing } from '../lib/ime.js';
import {
  type Effort, MAX_ATTACHMENTS_PER_MESSAGE, type Bot, type Channel, type Run } from '@harness/core';
import { useActions, useAppState, useMessage, useSimple } from '../state/app.js';
import { formatStopwatch, runToStop } from '../lib/working.js';
import { botById, channelById, presenceFor } from '../state/store.js';
import { filesFrom, human, readFiles, type PendingAttachment } from '../lib/attach.js';
import { displayChannelName } from '../lib/channel.js';
import { ArrowUp, ChevronDown, Cross, Mic, Paperclip, Plus, Shield } from './Icon.js';
import { useElapsed } from './RunCard.js';
import { createDictation, withTranscript, type DictationState } from '../lib/dictation.js';
import { startRecording } from '../lib/record.js';
import { transcribe } from '../lib/transcribe.js';
import { prepareEars } from '../lib/speech.js';
import { onComposerFill, takeQueuedFill } from '../lib/composerFill.js';
import { DEFAULT_EFFORT, joinNames, teamWording } from '@harness/core';
import { leashWords } from '../lib/policy.js';
import { engineHasEffort } from './EffortPicker.js';
import { WorkChip } from './WhoDoesTheWork.js';
import './composer.css';

const LINE_HEIGHT = 25;
/*
 * How far the box may grow before it stops.
 *
 * Generous rather than unlimited. "Let it expand" is right up to the point
 * where a pasted essay pushes the conversation it refers to off the top of
 * the window -- past that the box is no longer a composer, it is a page with
 * a send button. Sixteen lines is roughly a screenshot's worth of prose and
 * well past anything typed by hand; beyond it the box scrolls, silently,
 * with the bar hidden (see composer.css).
 */
const MAX_LINES = 16;

/*
 * An unsent draft, kept alive across navigation.
 *
 * The composer is one React component reused for every thread it is pointed
 * at, so switching threads never remounts it -- without this, whatever was
 * typed for thread A would still be sitting in the box when thread B opens,
 * and leaving the screen entirely (a real unmount, e.g. to Settings or a
 * channel's own page) would erase it outright. A plain module-level map
 * survives both: it outlives any one component instance for as long as the
 * tab does, which is exactly as long as an unsent draft should.
 *
 * Deliberately not routed through the central store: this is never sent to
 * the daemon, never shared with anyone else, and disappearing on a full page
 * reload is the same bargain every browser text field makes.
 */
const drafts = new Map<string, string>();

/**
 * What the microphone is doing, in one line a person can read.
 *
 * The first press downloads tens of megabytes, so `preparing` says so with a
 * number rather than spinning -- and says it is not yet listening, because
 * somebody who starts talking into a download loses what they said.
 */
function speechLine(s: DictationState): string {
  switch (s.kind) {
    case 'preparing':
      return s.total > 0
        ? `Getting speech recognition ready — ${Math.round((s.done / s.total) * 100)}%. Not listening yet.`
        : 'Getting speech recognition ready. Not listening yet.';
    case 'listening':
      return 'Listening — let go when you are done.';
    case 'thinking':
      return 'Turning that into text…';
    case 'problem':
      return s.message;
    default:
      return '';
  }
}

/** Why the composer is off, in the user's terms, or null when it is on. */
function blockedReason(
  status: string,
  bot: Bot | undefined,
  paused: boolean,
): string | null {
  if (status === 'failed') return 'Lobstack’s background service is not reachable. Nothing will send until it is back.';
  if (status !== 'open') return 'Reconnecting. Your message will send once Lobstack is back.';
  if (paused && bot) {
    return `${bot.name} is paused: it has spent its monthly budget. Raise the budget in its profile to continue.`;
  }
  return null;
}

/** "Working · 0:05" in the composer while an agent works, ticking. */
function WorkingClock({ run }: { run: Run }): JSX.Element {
  const elapsed = useElapsed(run);
  return (
    <span className="composer__working" role="timer" aria-label={`Working, ${formatStopwatch(elapsed)} so far`}>
      Working · {formatStopwatch(elapsed)}
    </span>
  );
}

export function Composer({
  fresh = false,
  below = null,
}: {
  /** A new conversation: the box sits under the greeting (Thread.tsx), and says so. */
  fresh?: boolean;
  /** What goes under the box: a new conversation's things to ask. */
  below?: React.ReactNode;
} = {}): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [refusals, setRefusals] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [speech, setSpeech] = useState<DictationState>({ kind: 'idle' });

  /*
   * One controller for the life of the composer.
   *
   * Rebuilt per render it would lose the press in progress, and the generation
   * counter that stops an abandoned press overwriting a later one lives inside
   * it -- a fresh one every render is a counter that always reads zero.
   */
  const dictation = useMemo(
    () => createDictation({ record: startRecording, toText: transcribe, prepare: prepareEars }, setSpeech),
    [],
  );

  /*
   * Let go of the button ANYWHERE, not just over it.
   *
   * Push-to-talk means the pointer wanders while somebody talks with their
   * hands. Listening only for pointerup on the button leaves the microphone
   * open when the release lands two pixels outside it, which is the worst
   * failure this feature has: a recording indicator that stays lit.
   */
  useEffect(() => {
    if (speech.kind !== 'listening') return undefined;
    const up = (): void => {
      void dictation.release().then((said) => {
        if (said === null) return;
        setText((prev) => withTranscript(prev, said));
        ref.current?.focus();
      });
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [speech.kind, dictation]);

  /* Leaving the thread mid-press must not leave a microphone open. */
  useEffect(() => () => dictation.abandon(), [dictation]);

  const thread = state.thread;
  const threadId = thread?.id;

  /*
   * Always the latest keystroke, read at a moment a closure could not
   * otherwise reach.
   *
   * The effect below saves a draft from its *cleanup*, which fires with
   * whatever was captured when the effect last ran -- the box's contents
   * right after the previous thread finished loading, not whatever was typed
   * since. A ref sidesteps that: it is mutated on every render, so reading
   * `.current` at cleanup time always gets what is actually on screen.
   */
  const textRef = useRef(text);
  textRef.current = text;

  /*
   * Restore a draft when this thread (re)opens; save it back when it closes.
   *
   * The composer is one component reused across every thread, so switching
   * threads is a prop change, not a remount -- without this, thread B would
   * open showing thread A's half-written message. Keying the save on this
   * effect's own `threadId` closure, rather than on whatever thread is
   * current when cleanup runs, is what saves the *outgoing* thread's text
   * under the *outgoing* thread's id.
   */
  useEffect(() => {
    // A starter queued from another screen wins over an old draft.
    const queued = threadId ? takeQueuedFill() : null;
    setText(queued ?? (threadId ? drafts.get(threadId) ?? '' : ''));
    setRefusals([]);
    setAttachments((prev) => {
      for (const a of prev) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
      return [];
    });
    return () => {
      if (!threadId) return;
      const value = textRef.current.trim();
      if (value) drafts.set(threadId, textRef.current);
      else drafts.delete(threadId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  /* A starter prompt picked elsewhere on screen lands here, ready to edit
     rather than sent: the person should see what the bot will be asked. */
  useEffect(
    () =>
      onComposerFill((value) => {
        setText(value);
        requestAnimationFrame(() => {
          const el = ref.current;
          if (!el) return;
          el.focus();
          el.setSelectionRange(value.length, value.length);
        });
      }),
    [],
  );

  const channel: Channel | undefined = channelById(state, thread?.channelId);
  const bot = botById(state, thread?.botId);
  /* How hard it thinks is the agent's own setting (its profile); every message here uses it. */
  const effort: Effort = bot?.thinkingDefault ?? DEFAULT_EFFORT;
  /*
   * Delegate instead of chat (E4): the text becomes a job the bot plans, you
   * approve, and it does in the background while this conversation goes on.
   * Off again after each send, because most messages are not delegations.
   */
  const [delegating, setDelegating] = useState(false);
  useEffect(() => setDelegating(false), [threadId]);
  const paused = bot ? presenceFor(state, bot.id).budgetPaused : false;
  const blocked = blockedReason(state.status, bot, paused);
  const isChannel = channel?.kind === 'channel';

  const refit = useRef<(() => void) | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = (): void => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, LINE_HEIGHT * MAX_LINES + 18)}px`;
    };
    fit();
    refit.current = fit;
    /* The box changes width with the layout (a new conversation's centred box, a phone's pill): fit again when it does. */
    let width = -1;
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? el.clientWidth;
      if (w === width) return;
      width = w;
      fit();
    });
    ro?.observe(el);
    /* And once the type has loaded: measured in a fallback face, a one-line placeholder can read as two. */
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) fit();
    });
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [text]);

  /*
   * No @-mention list (2026-11-08: no @-mentions; removed 2026-12): in a team
   * the team decides who answers. A name typed with an @ out of habit still
   * reaches that agent -- the daemon reads it (rpc.ts message.send) -- it is
   * just not offered as you type.
   */
  const onChange = (value: string): void => setText(value);

  const take = async (files: readonly File[]): Promise<void> => {
    if (files.length === 0) return;
    const result = await readFiles(files, attachments.length);
    if (result.attachments.length > 0) {
      setAttachments((prev) => [...prev, ...result.attachments]);
    }
    // Replaced rather than appended: these describe the drop that just
    // happened, and a list that grows would still be showing the reason the
    // last one failed after a successful one.
    setRefusals(result.refusals);
  };

  const drop = (key: string): void => {
    setAttachments((prev) => {
      const going = prev.find((a) => a.key === key);
      // An object URL that is never revoked keeps the whole file in memory for
      // the life of the document.
      if (going?.previewUrl) URL.revokeObjectURL(going.previewUrl);
      return prev.filter((a) => a.key !== key);
    });
  };

  const submit = (): void => {
    const body = text.trim();
    // An attachment on its own is a message. Requiring text here is what made
    // dropping in a screenshot and pressing send do nothing at all.
    if (!body && attachments.length === 0) return;
    if (delegating && body && thread) {
      const who = (isChannel && channel ? channel.memberBotIds.map((id) => state.bots.find((b) => b.id === id)).find((b) => b && new RegExp(`^@${b.name}\\b`, 'i').test(body)) : undefined) ?? bot;
      if (who) {
        void actions.ask('job.create', { threadId: thread.id, botId: who.id, brief: body.replace(/^@[\w-]+(?: [\w-]+)*\s*/, '') });
        setText('');
        if (threadId) drafts.delete(threadId);
        setDelegating(false);
        return;
      }
    }
    /*
     * In a channel a leading @mention names who answers; elsewhere the thread's
     * own bot does. Routing itself is the daemon's business — the server
     * re-resolves every mention in the text against channel membership
     * (`rpc.ts` message.send), so this is a hint, never the decision, and a
     * message naming two bots still reaches both.
     *
     * THE NAME IS LOOKED UP AMONG THE CHANNEL'S MEMBERS, NOT AMONG ALL BOTS.
     *
     * It used to search `state.bots`, which is every bot in the workspace. So
     * "@Ana take a look" in a channel Ana is not in resolved to Ana's id and
     * sent it as the explicit target — and the server, which checks membership
     * on that field, rejected the whole message with BAD_REQUEST. Typing a
     * real teammate's name lost what you had written. Resolving against
     * members leaves the mention as ordinary text, which is what it is.
     */
    let targetBotId: string | undefined;
    if (isChannel && channel) {
      const m = /^@([\w-]+(?: [\w-]+)*)/.exec(body);
      const wanted = (m?.[1] ?? '').toLowerCase();
      const named = wanted
        ? channel.memberBotIds
            .map((id) => state.bots.find((b) => b.id === id))
            .filter((b): b is Bot => Boolean(b))
            .find((b) => b.name.toLowerCase() === wanted)
        : undefined;
      if (named) targetBotId = named.id;
    }
    void actions.send(
      body,
      targetBotId,
      attachments.map((a) => ({
        name: a.name,
        mediaType: a.mediaType,
        dataBase64: a.dataBase64,
      })),
      engineHasEffort(state.engine) && !isChannel ? effort : undefined,
    );
    for (const a of attachments) {
      if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    }
    if (threadId) drafts.delete(threadId);
    setText('');
    setAttachments([]);
    setRefusals([]);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // While an input method is composing, Enter picks a candidate and Esc
    // cancels it: none of the keys below (send, stop, the mention list) are ours.
    if (imeComposing(e)) return;
    /*
     * UX 5: Esc in an empty message box stops the agent that is working
     * here, as the Stop button does. Not while anything else is open that
     * Esc closes first (App.tsx), and never with text in the box, where Esc
     * is just a key a person presses.
     */
    if (e.key === 'Escape' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const s = actions.store.getSnapshot();
      const overlay = s.paletteOpen || s.settings || s.apps || s.drawer;
      const target = !overlay && text.trim() === '' && attachments.length === 0 ? runToStop(s.runs) : null;
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        void actions.interrupt(target.id);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  /*
   * Several agents named: they will take turns (server relay.ts), and the
   * person should know that before pressing send, not find out from a queue.
   * Said where the keyboard hint sits, in the order they were named -- the
   * daemon may reorder when the work plainly needs another order, and the
   * queue under the message shows the order it chose.
   */
  const named = useMemo<Bot[]>(() => {
    if (!isChannel || !channel || !text.includes('@')) return [];
    const found: Array<{ bot: Bot; at: number }> = [];
    for (const id of channel.memberBotIds) {
      const b = state.bots.find((x) => x.id === id);
      if (!b || b.archived) continue;
      const escaped = b.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[ \\t]+');
      const m = new RegExp(`(?:^|[\\s(\\[{])@${escaped}(?![A-Za-z0-9_-])`, 'i').exec(text);
      if (m) found.push({ bot: b, at: m.index });
    }
    return found.sort((a, b) => a.at - b.at).map((f) => f.bot);
  }, [isChannel, channel, text, state.bots]);
  /*
   * Unless the parts plainly do not depend on each other ("and", "both",
   * "each"): then the first one named leads and they work on it together
   * (step 2). The same wording rule the daemon falls back on; its light model
   * may still read it the other way.
   */
  const together = named.length > 1 && teamWording(text.replace(/@\S+/g, ' ')) === 'parallel';
  const turns = together
    ? `${named[0]!.name} leads; ${joinNames(named.map((b) => b.name))} work on it together and you get one answer.`
    : named.length === 2
      ? `${named[0]!.name} and ${named[1]!.name} will take turns, each building on the last.`
      : named.length > 2
        ? `${named.length} agents will take turns, each building on the last.`
        : null;

  /* The agent just asked something: the box is where your answer goes. */
  const last = useMessage(state.messageIds[state.messageIds.length - 1] ?? '');
  const answering = !isChannel && last?.authorKind === 'bot' && Boolean(last.ask);
  /* An agent at work here: the box takes more for it, and Send is Stop while the box is empty (Esc does the same). */
  const stoppable = runToStop(state.runs);
  /* Waiting on your yes is not working: the card says so, and the box is the usual one. */
  const working = stoppable && (stoppable.status === 'running' || stoppable.status === 'queued') ? stoppable : null;
  const workingBot = working ? botById(state, working.botId) : undefined;
  const empty = text.trim() === '' && attachments.length === 0;
  const placeholder = working && !delegating
    ? `Add something while ${workingBot?.name ?? 'the agent'} works…`
    : fresh && !delegating
    ? `Give ${bot && !isChannel ? bot.name : 'your team'} a job…`
    : answering
    ? 'Type your answer, or talk about something else'
    : delegating
    ? `Describe the task. ${bot?.name ?? 'The agent'} plans it first; you approve.`
    : isChannel
      ? /* The team picks who answers (agent channels, step 1): the promise, in the box. */
        'Give the team a job: the right agent takes it'
      : `Reply to ${bot?.name ?? 'this agent'}…`;

  /* A placeholder that changed (another thread, an agent at work) can need a different height. */
  useEffect(() => refit.current?.(), [placeholder]);

  return (
    <div className={`composer${fresh ? ' composer--new' : ''}${working ? ' is-working' : ''}`}>
      {attachments.length > 0 ? (
        <ul className="attach-row">
          {attachments.map((a) => (
            <li key={a.key} className="attach">
              {a.previewUrl ? (
                // The image itself, not an icon: the person is about to send
                // this and the only useful confirmation is seeing it.
                <img className="attach__thumb" src={a.previewUrl} alt="" />
              ) : (
                <span className="attach__thumb attach__thumb--file" aria-hidden="true">
                  <Paperclip size={14} />
                </span>
              )}
              <span className="attach__name" title={a.name}>
                {a.name}
              </span>
              <span className="attach__size">{human(a.bytes)}</span>
              <button
                type="button"
                className="attach__remove"
                aria-label={`Remove ${a.name}`}
                onClick={() => drop(a.key)}
              >
                <Cross size={12} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {refusals.length > 0 ? (
        <ul className="attach-refusals">
          {refusals.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}

      <div
        className={`composer__box${blocked ? ' is-blocked' : ''}${dragging ? ' is-dragging' : ''}`}
        /*
         * Drop is on the box rather than on the textarea, so the whole
         * composer is the target. A drop zone the size of one line of text is
         * a drop zone people miss.
         */
        onDragOver={(e) => {
          if (blocked) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (blocked) return;
          e.preventDefault();
          setDragging(false);
          void take(filesFrom(e.dataTransfer));
        }}
      >
        <input
          ref={fileInput}
          type="file"
          multiple
          className="attach__input"
          accept="image/*,text/*,.md,.json,.yaml,.yml,.toml,.csv,.sql,.ts,.tsx,.js,.jsx,.py,.rs,.go,.rb,.java,.sh"
          onChange={(e) => {
            void take(Array.from(e.target.files ?? []));
            // Cleared so picking the same file twice in a row fires again.
            e.target.value = '';
          }}
        />
        <textarea
          ref={ref}
          className="composer__input"
          rows={1}
          value={text}
          disabled={Boolean(blocked)}
          placeholder={blocked ? 'Sending is paused' : placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          /*
           * A pasted file is taken; pasted text is left to the browser.
           *
           * `preventDefault` only when there is actually a file, because a
           * paste carries the same content several ways — a screenshot copied
           * from a browser arrives as a file AND as text/html — and swallowing
           * every paste would break pasting ordinary text.
           */
          onPaste={(e) => {
            const files = filesFrom(e.clipboardData);
            if (files.length === 0) return;
            e.preventDefault();
            void take(files);
          }}
          aria-label={working ? 'Add to the job' : bot && !isChannel ? `Reply to ${bot.name}` : 'Message'}
          aria-describedby={speech.kind === 'idle' && !(turns && !delegating) ? 'composer-keys' : undefined}
        />
        <div className="composer__bar">
          {working ? (
            <WorkingClock run={working} />
          ) : (
            <>
              <button
                type="button"
                className="composer__attach"
                aria-label="Attach a file"
                disabled={Boolean(blocked) || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
                onClick={() => fileInput.current?.click()}
              >
                <Plus size={16} />
              </button>
              {/*
                The agent's leash, not its brain: what it may do without
                asking, in a few words, opening its "What it can do". Not in
                a team's conversation, where `bot` is only whoever it was
                opened with and the team picks who answers.
              */}
              {bot && !isChannel ? (
                <button
                  type="button"
                  className="composer__chip composer__leash"
                  title={`What ${bot.name} may do without asking you. Change it in its profile.`}
                  onClick={() => actions.setDrawer({ kind: 'bot', botId: bot.id, focus: 'approvals' })}
                >
                  <Shield size={14} />
                  {leashWords(bot.approvalPolicy)}
                  <ChevronDown size={12} />
                </button>
              ) : null}
              {/* Delegate is advanced: simple mode sends a plain message. Not in a team's conversation either. */}
              {bot && !simple && !isChannel ? (
                <button
                  type="button"
                  className={`composer__chip composer__mode${delegating ? ' is-on' : ''}`}
                  aria-pressed={delegating}
                  title="Hand this off as a background task: a plan to approve, then work in the background, then a result to review"
                  onClick={() => setDelegating((v) => !v)}
                >
                  Run in the background
                </button>
              ) : null}
            </>
          )}
          <span className="composer__gap" />
          {working ? null : (
            <>
              {/*
                Push to talk: held, not toggled.
          
                A toggle has an off state somebody can forget they are in, and the
                thing they would forget is an open microphone. Held, the microphone
                cannot outlive the finger. `onPointerDown` rather than `onClick`
                because a click is only delivered on release.
              */}
              <button
                type="button"
                className={`composer__mic is-${speech.kind}`}
                aria-label={speech.kind === 'listening' ? 'Listening — let go to stop' : 'Hold to speak'}
                aria-pressed={speech.kind === 'listening'}
                disabled={Boolean(blocked) || speech.kind === 'thinking' || speech.kind === 'preparing'}
                onPointerDown={(e) => {
                  // Left button only; and the text box must not lose focus, so the
                  // caret stays where the transcript is about to land.
                  if (e.button !== 0) return;
                  e.preventDefault();
                  void dictation.press();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') dictation.abandon();
                }}
              >
                <Mic size={16} />
              </button>
              {/* Who does the work (approved design, 2026-12-15): what this agent
                  runs on, left of Send. Not in a team's conversation, where `bot`
                  is only whoever it was opened with and the team picks who answers. */}
              {bot && !isChannel ? <WorkChip bot={bot} /> : null}
            </>
          )}
          {working && empty ? (
            /* Stop, where Send was (the conversation design): Esc in the empty box presses it too. */
            <button
              type="button"
              className="composer__stop"
              aria-label="Stop"
              aria-keyshortcuts="Escape"
              title="Stop (Esc)"
              onClick={() => void actions.interrupt(working.id)}
            >
              <span className="composer__stop-square" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="composer__send"
              aria-label="Send message"
              aria-keyshortcuts="Enter"
              disabled={Boolean(blocked) || empty}
              onClick={submit}
            >
              <ArrowUp size={16} />
            </button>
          )}
        </div>
      </div>

      {/*
        What the microphone is doing, where the keyboard hint normally sits.
        
        One line, replacing the hint rather than appearing beside it: a
        composer that grows a row while somebody is mid-sentence moves the
        text they are watching.
      */}
      {speech.kind === 'idle' ? (
        <div className="composer__foot">
          {turns && !delegating ? (
            <p className="composer__hint composer__hint--turns" role="status">
              {turns}
            </p>
          ) : (
            <p className="composer__hint" id="composer-keys">
              <kbd>Enter</kbd> to send, <kbd>Shift</kbd>+<kbd>Enter</kbd> for a new line
            </p>
          )}
        </div>
      ) : (
        <p className={`composer__speech is-${speech.kind}`} role="status">
          {speechLine(speech)}
        </p>
      )}

      {blocked ? <p className="composer__blocked">{blocked}</p> : null}
      {below}
    </div>
  );
}
