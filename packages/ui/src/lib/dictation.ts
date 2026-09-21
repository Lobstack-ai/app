import { RECORDER_MESSAGE, RecordingFailed, startRecording, type Recording } from './record.js';
import { TranscriptionFailed, transcribe } from './transcribe.js';

/**
 * One press of the microphone button, from held to text in the box.
 *
 * Kept out of the component because it is a state machine with four failure
 * modes and a component is a bad place to test one. The composer renders what
 * this reports and calls two methods; nothing about microphones or models
 * reaches it.
 *
 * WHY THE TRANSCRIPT IS NEVER SENT
 *
 * It lands in the textarea, appended to whatever is already there, and the
 * person presses Enter. Speech recognition is wrong often enough — a name, a
 * command, a number — that sending on release would mean a bot acting on a
 * sentence nobody checked. It is also the difference between a tool and a
 * trapdoor: the worst outcome of a misheard word should be an edit, not a
 * message.
 */

export type DictationState =
  /** Nothing happening. The button is a microphone. */
  | { kind: 'idle' }
  /**
   * Fetching the model or the runtime, which is tens of megabytes the first
   * time. Distinct from `listening` because it can last a minute and the
   * microphone is NOT open during it — showing "listening" here would have
   * people talking into nothing.
   */
  | { kind: 'preparing'; done: number; total: number }
  /** The microphone is live. Said only once it actually is. */
  | { kind: 'listening' }
  /** Recorded, now being turned into text. */
  | { kind: 'thinking' }
  /** Something went wrong, in a sentence meant for the person. */
  | { kind: 'problem'; message: string };

export interface DictationDeps {
  record: typeof startRecording;
  toText: (samples: Float32Array) => Promise<string>;
  /** Ensure the model and runtime are on disk; reports progress while it works. */
  prepare?: (onProgress: (done: number, total: number) => void) => Promise<void>;
}

export interface Dictation {
  /** Begin. Resolves when the microphone is live or the attempt has failed. */
  press: () => Promise<void>;
  /** Finish and transcribe. The text, or null when there is nothing to add. */
  release: () => Promise<string | null>;
  /** Abandon without transcribing — the escape key, or leaving the thread. */
  abandon: () => void;
}

/**
 * Build a controller that reports every state change through `onState`.
 *
 * `press` and `release` are deliberately separate awaits rather than one
 * "record for N seconds" call: push-to-talk means the person decides when to
 * stop, and a component holding a promise that resolves on mouseup is the
 * shape that matches.
 */
export function createDictation(
  deps: DictationDeps,
  onState: (s: DictationState) => void,
): Dictation {
  let active: { stop: () => Promise<Recording>; cancel: () => void } | null = null;
  /*
   * Bumped on every press and on abandon. A release belonging to an older
   * press resolves into nothing rather than dropping its text into the box:
   * pressing, abandoning, and pressing again inside one slow transcription is
   * ordinary impatience, and without this the first result arrives late and
   * overwrites the second.
   */
  let generation = 0;

  return {
    press: async () => {
      const mine = ++generation;
      active?.cancel();
      active = null;

      if (deps.prepare) {
        onState({ kind: 'preparing', done: 0, total: 0 });
        try {
          await deps.prepare((done, total) => {
            if (generation === mine) onState({ kind: 'preparing', done, total });
          });
        } catch (err) {
          if (generation === mine) onState({ kind: 'problem', message: sentence(err) });
          return;
        }
        if (generation !== mine) return;
      }

      try {
        active = await deps.record();
      } catch (err) {
        if (generation === mine) onState({ kind: 'problem', message: sentence(err) });
        return;
      }
      /*
       * Released before the microphone finished opening. The permission
       * dialog can take seconds, and a person who gave up in the meantime
       * must not end up with a live microphone nobody asked for.
       */
      if (generation !== mine) {
        active.cancel();
        active = null;
        return;
      }
      onState({ kind: 'listening' });
    },

    release: async () => {
      const mine = generation;
      const session = active;
      active = null;
      if (!session) return null;

      let audio: Recording;
      try {
        audio = await session.stop();
      } catch (err) {
        if (generation === mine) onState({ kind: 'problem', message: sentence(err) });
        return null;
      }

      if (generation !== mine) return null;
      onState({ kind: 'thinking' });

      try {
        const text = await deps.toText(audio.samples);
        if (generation !== mine) return null;
        onState({ kind: 'idle' });
        return text;
      } catch (err) {
        if (generation === mine) onState({ kind: 'problem', message: sentence(err) });
        return null;
      }
    },

    abandon: () => {
      generation += 1;
      active?.cancel();
      active = null;
      onState({ kind: 'idle' });
    },
  };
}

/**
 * Add a transcript to what is already in the box.
 *
 * Appended, never replacing: somebody who typed half a sentence and then
 * spoke the rest meant to keep both. The separator is a single space unless
 * the existing text already ends in whitespace, so repeated dictation does
 * not accumulate gaps.
 */
export function withTranscript(existing: string, transcript: string): string {
  const said = transcript.trim();
  if (said === '') return existing;
  if (existing === '') return said;
  return /\s$/.test(existing) ? `${existing}${said}` : `${existing} ${said}`;
}

/** The sentence a person reads. Every failure here already carries one. */
function sentence(err: unknown): string {
  if (err instanceof RecordingFailed || err instanceof TranscriptionFailed) return err.message;
  if (err instanceof Error && err.message !== '') return err.message;
  return RECORDER_MESSAGE.failed;
}
