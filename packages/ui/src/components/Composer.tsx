import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { imeComposing } from '../lib/ime.js';
import {
  type Effort, MAX_ATTACHMENTS_PER_MESSAGE, type Bot, type Channel } from '@harness/core';
import { useActions, useAppState, useMessage, useSimple } from '../state/app.js';
import { runToStop } from '../lib/working.js';
import { botById, channelById, presenceFor } from '../state/store.js';
import { filesFrom, human, readFiles, type PendingAttachment } from '../lib/attach.js';
import { displayChannelName } from '../lib/channel.js';
import { BotSigil } from './Sigil.js';
import { ArrowUp, Cross, Mic, Paperclip } from './Icon.js';
import { createDictation, withTranscript, type DictationState } from '../lib/dictation.js';
import { startRecording } from '../lib/record.js';
import { transcribe } from '../lib/transcribe.js';
import { onComposerFill, takeQueuedFill } from '../lib/composerFill.js';
import { botRuntime, DEFAULT_EFFORT, joinNames, teamWording } from '@harness/core';
import { EffortPicker, engineHasEffort } from './EffortPicker.js';
import './composer.css';
import { roleLine } from '../lib/format.js';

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

export function Composer(): JSX.Element {
  const state = useAppState();
  const actions = useActions();
  const simple = useSimple();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [mention, setMention] = useState<{ query: string; index: number } | null>(null);
  const mentionsId = useId();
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
    () => createDictation({ record: startRecording, toText: transcribe }, setSpeech),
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
    setMention(null);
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
  /*
   * The dial is per conversation: chosen once, it stays for the next message
   * here, and a new conversation starts from the bot's own default.
   */
  const [effort, setEffort] = useState<Effort>(bot?.thinkingDefault ?? DEFAULT_EFFORT);
  useEffect(() => setEffort(bot?.thinkingDefault ?? DEFAULT_EFFORT), [threadId, bot?.thinkingDefault]);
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

  const candidates = useMemo<Bot[]>(() => {
    if (!isChannel || !channel) return [];
    const q = (mention?.query ?? '').toLowerCase();
    return channel.memberBotIds
      .map((id) => state.bots.find((b) => b.id === id))
      .filter((b): b is Bot => Boolean(b))
      .filter((b) => b.name.toLowerCase().includes(q));
  }, [isChannel, channel, mention?.query, state.bots]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, LINE_HEIGHT * MAX_LINES + 18)}px`;
  }, [text]);

  const onChange = (value: string, caret: number): void => {
    setText(value);
    if (!isChannel) {
      setMention(null);
      return;
    }
    const before = value.slice(0, caret);
    const m = /(^|\s)@([\w-]*)$/.exec(before);
    setMention(m ? { query: m[2] ?? '', index: 0 } : null);
  };

  const pick = (chosen: Bot): void => {
    const el = ref.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@[\w-]*$/, `@${chosen.name} `);
    const next = before + text.slice(caret);
    setText(next);
    setMention(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(before.length, before.length);
    });
  };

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
    setMention(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // While an input method is composing, Enter picks a candidate and Esc
    // cancels it: none of the keys below (send, stop, the mention list) are ours.
    if (imeComposing(e)) return;
    if (mention && candidates.length > 0) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        setMention({
          query: mention.query,
          index: (mention.index + delta + candidates.length) % candidates.length,
        });
        return;
      }
      // Home and End as in every other list; with the modifier they stay the
      // textarea's, so a person editing a long line keeps their keys.
      if ((e.key === 'Home' || e.key === 'End') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        setMention({ query: mention.query, index: e.key === 'Home' ? 0 : candidates.length - 1 });
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        const chosen = candidates[mention.index];
        if (chosen) {
          e.preventDefault();
          pick(chosen);
          return;
        }
      }
      if (e.key === 'Escape') {
        // The list, not the drawer or the palette behind it.
        e.stopPropagation();
        setMention(null);
        return;
      }
    }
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

  const mentionOpen = mention !== null && candidates.length > 0;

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
  const placeholder = answering
    ? 'Type your answer, or talk about something else'
    : delegating
    ? `Describe the task. ${bot?.name ?? 'The agent'} plans it first; you approve.`
    : isChannel
      ? /* The channel picks who answers now (agent channels, step 1); @ still names someone. */
        'Message the team'
      : `Message ${bot?.name ?? 'this agent'}`;

  return (
    <div className="composer">
      {mention && candidates.length > 0 ? (
        <ul className="mentions" id={mentionsId} role="listbox" aria-label="Agents in this channel">
          {candidates.map((candidate, i) => (
            <li key={candidate.id} role="presentation">
              <button
                type="button"
                role="option"
                id={`${mentionsId}-${i}`}
                tabIndex={-1}
                aria-selected={i === mention.index}
                className={`mentions__row${i === mention.index ? ' is-active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(candidate);
                }}
              >
                <BotSigil id={candidate.id} name={candidate.name} size={24} />
                <span className="mentions__name">{candidate.name}</span>
                <span className="mentions__role">{roleLine(candidate.role)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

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
        <button
          type="button"
          className="composer__attach"
          aria-label="Attach a file"
          disabled={Boolean(blocked) || attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE}
          onClick={() => fileInput.current?.click()}
        >
          <Paperclip size={16} />
        </button>
        <textarea
          ref={ref}
          className="composer__input"
          rows={1}
          value={text}
          disabled={Boolean(blocked)}
          placeholder={blocked ? 'Sending is paused' : placeholder}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
          /*
           * The textarea owns the mention list the way an autocomplete field
           * owns its popup: focus never leaves the text, and the highlighted bot is
           * announced through aria-activedescendant -- so a screen reader hears
           * the arrows move, not just a sighted person.
           */
          aria-autocomplete={isChannel ? 'list' : undefined}
          aria-controls={mentionOpen ? mentionsId : undefined}
          aria-activedescendant={mentionOpen ? `${mentionsId}-${mention.index}` : undefined}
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
          aria-label="Message"
        />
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
        {/* Quiet until there is something to send, and never in the way of
            the text: it sits inside the box, at the bottom right. */}
        <button
          type="button"
          className="composer__send"
          aria-label="Send message"
          disabled={Boolean(blocked) || (text.trim() === '' && attachments.length === 0)}
          onClick={submit}
        >
          <ArrowUp size={16} />
        </button>
      </div>

      {/*
        What the microphone is doing, where the keyboard hint normally sits.
        
        One line, replacing the hint rather than appearing beside it: a
        composer that grows a row while somebody is mid-sentence moves the
        text they are watching.
      */}
      {speech.kind === 'idle' ? (
        <div className="composer__foot">
          {/* Delegate and the thinking dial are advanced: simple mode sends a
              plain message at the agent's own default effort. Neither is in a
              team's conversation either: there `bot` is just whichever agent
              the conversation was opened with, and the team decides who
              answers, so a job or a dial would target an arbitrary agent. */}
          {bot && !simple && !isChannel ? (
            <button
              type="button"
              className={`composer__mode${delegating ? ' is-on' : ''}`}
              aria-pressed={delegating}
              title="Hand this off as a background task: a plan to approve, then work in the background, then a result to review"
              onClick={() => setDelegating((v) => !v)}
            >
              {/* Says what it does: "Delegate" read as a setting nobody had explained. */}
              Run in the background
            </button>
          ) : null}
          {/* Not for an agent on another runtime: it keeps its own model setting, so a dial would do nothing. */}
          {bot && !simple && !isChannel && engineHasEffort(state.engine) && !botRuntime(bot) ? (
            <EffortPicker bot={bot} models={state.models} value={effort} onChange={setEffort} prefix="Thinking:" />
          ) : null}
          {turns && !delegating ? (
            <p className="composer__hint composer__hint--turns" role="status">
              {turns}
            </p>
          ) : (
            <p className="composer__hint">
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
    </div>
  );
}
