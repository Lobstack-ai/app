import { HEAR_RATE } from '@harness/core';

/**
 * Holding a button down and getting audio out of it.
 *
 * This file is deliberately ignorant of transcription. It captures, it stops,
 * and it hands back mono 16kHz samples — which is what a speech model wants
 * and what nothing else in the browser produces without being asked.
 *
 * WHY NOT A RECORDER
 *
 * `MediaRecorder` was here, and what it recorded was opened again to get at the
 * sound. A Mac's window records a kind of MP4 it then can't open, and the
 * Linux one has no recorder at all, so the microphone failed on both. The
 * sound is taken as it is instead, and brought to the 16kHz a speech model takes.
 *
 * WHY THE PERMISSION STATES ARE SEPARATE FROM THE FAILURE STATES
 *
 * "You have not been asked yet", "you said no" and "this machine has no
 * microphone" need three different sentences, and a person who said no once
 * needs to be told where to undo it rather than shown a button that silently
 * does nothing. Collapsing them into "could not record" is the version of
 * this that gets built by accident.
 */

/** The rate the listening takes. */
export const TARGET_SAMPLE_RATE = HEAR_RATE;

/**
 * Shorter than this and it is a mis-click, not speech.
 *
 * Push-to-talk gets tapped by accident — a click that lands on the button
 * rather than the composer. Transcribing 80ms of room tone produces a
 * confident short hallucination ("Thank you.", "you", a full stop), which is
 * worse than nothing because it lands in the textarea as though it were said.
 */
export const MIN_SPEECH_MS = 350;

/**
 * A ceiling, so a stuck key cannot record until the disk fills.
 *
 * Whisper processes audio in 30-second windows and this is a composer, not a
 * dictaphone: two minutes is already far more than anybody types into one.
 */
export const MAX_SPEECH_MS = 120_000;

export type RecorderError =
  | 'unsupported'
  | 'denied'
  | 'no-microphone'
  | 'too-short'
  | 'failed';

/** What the person is told, per failure. Written for the composer, not a log. */
export const RECORDER_MESSAGE: Record<RecorderError, string> = {
  unsupported: 'This build cannot reach a microphone.',
  denied:
    'Microphone access was turned down. You can change it for this app in your system settings, then try again.',
  'no-microphone': 'No microphone was found on this machine.',
  'too-short': 'That was too short to hear — hold the button while you speak.',
  failed: 'The recording stopped unexpectedly and nothing was captured.',
};

export class RecordingFailed extends Error {
  constructor(readonly reason: RecorderError) {
    super(RECORDER_MESSAGE[reason]);
  }
}

export interface Recording {
  /** Mono, 16kHz, what a speech model takes. */
  samples: Float32Array;
  /** Wall-clock length, for deciding whether it was worth transcribing. */
  ms: number;
}

/** What is being heard. */
export interface Capture {
  /** Stops, and gives back all of it: one channel, at the microphone's own rate. */
  end: () => Promise<{ sound: Float32Array; rate: number }>;
}

/** The browser pieces this needs, injected so the whole thing is testable. */
export interface RecorderEnv {
  getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream>;
  capture: (stream: MediaStream) => Promise<Capture>;
  now: () => number;
}

/**
 * The default wiring, and the reason it is a function rather than a constant.
 *
 * `navigator.mediaDevices` does not exist on an insecure origin, and reading
 * it eagerly at module load throws where the module is merely imported. Built
 * on demand, a browser without it reaches `unsupported` and says so.
 */
export function browserEnv(): RecorderEnv | null {
  const media = globalThis.navigator?.mediaDevices;
  if (!media?.getUserMedia || typeof AudioContext === 'undefined') return null;
  return { getUserMedia: (c) => media.getUserMedia(c), capture, now: () => Date.now() };
}

/** About a twelfth of a second at a time. */
const PIECE = 4096;
/** A sound system that has gone to sleep never hands over the last piece, and what came before it is still good. */
const LAST_MS = 500;
/*
 * A script processor, not a worklet, on purpose. A worklet is a file the
 * browser fetches by a way of its own, past what serves the installed app's
 * pages, and there it was not found. This needs no file, and every window has it.
 */
async function capture(stream: MediaStream): Promise<Capture> {
  const ctx = new AudioContext();
  void ctx.resume().catch(() => undefined);
  const parts: Float32Array[] = [];
  let n = 0;
  let last: (() => void) | null = null;
  const tap = ctx.createScriptProcessor(PIECE, 1, 1);
  tap.onaudioprocess = ({ inputBuffer }) => {
    if (n < (MAX_SPEECH_MS / 1000) * ctx.sampleRate) {
      parts.push(inputBuffer.getChannelData(0).slice());
      n += inputBuffer.length;
    }
    last?.();
  };
  /* To the speakers, where it says nothing: it runs only when it leads there. */
  ctx.createMediaStreamSource(stream).connect(tap).connect(ctx.destination);
  return {
    end: async () => {
      await new Promise<void>((ok) => {
        last = ok;
        setTimeout(ok, LAST_MS);
      });
      tap.onaudioprocess = null;
      tap.disconnect();
      void ctx.close().catch(() => undefined);
      const sound = new Float32Array(n);
      let at = 0;
      for (const x of parts) {
        sound.set(x, at);
        at += x.length;
      }
      return { sound, rate: ctx.sampleRate };
    },
  };
}

/**
 * One press of the button.
 *
 * `start()` resolves once the microphone is actually live, so the caller can
 * show "listening" at the moment it becomes true rather than the moment it was
 * requested — the gap is the permission dialog, and it can be seconds.
 */
export async function startRecording(env: RecorderEnv | null = browserEnv()): Promise<{
  stop: () => Promise<Recording>;
  cancel: () => void;
}> {
  if (!env) throw new RecordingFailed('unsupported');

  let stream: MediaStream;
  try {
    stream = await env.getUserMedia({
      audio: {
        // Speech, in a room, on a laptop microphone.
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    throw new RecordingFailed(permissionReason(err));
  }

  /*
   * Every exit releases the stream.
   *
   * A MediaStream left open keeps the operating system's recording indicator
   * lit. A person who sees the orange dot stay on after they let go of the
   * button has been given a very good reason never to use this feature again,
   * and they would be right.
   */
  const release = (): void => {
    for (const track of stream.getTracks()) track.stop();
  };
  let heard: Capture;
  try {
    heard = await env.capture(stream);
  } catch {
    release();
    throw new RecordingFailed('failed');
  }
  const startedAt = env.now();
  let settled = false;
  const ceiling = setTimeout(release, MAX_SPEECH_MS);

  return {
    cancel: () => {
      if (settled) return;
      settled = true;
      clearTimeout(ceiling);
      release();
      void heard.end().catch(() => undefined);
    },
    stop: async () => {
      if (settled) throw new RecordingFailed('failed');
      settled = true;
      clearTimeout(ceiling);
      const ms = env.now() - startedAt;
      let got: { sound: Float32Array; rate: number };
      try {
        got = await heard.end();
      } catch {
        throw new RecordingFailed('failed');
      } finally {
        release();
      }
      // Checked after the stream is released, so a tap still turns the
      // microphone off before it reports that it heard nothing.
      if (ms < MIN_SPEECH_MS) throw new RecordingFailed('too-short');
      if (got.sound.length === 0) throw new RecordingFailed('failed');
      return { samples: to16k(got.sound, got.rate), ms };
    },
  };
}

/**
 * Which "no" this was.
 *
 * The three cases need three sentences: a person who denied the permission has
 * somewhere to go and should be told where, while a person with no microphone
 * at all should not be sent to a settings screen that will not help.
 */
function permissionReason(err: unknown): RecorderError {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no-microphone';
  return 'failed';
}

/**
 * Down to 16kHz. Each sample is the average of the ones it stands for: taking
 * one in three folds the hiss of an "s" or a "th" down into the words.
 */
export function to16k(sound: Float32Array, rate: number): Float32Array {
  if (rate === TARGET_SAMPLE_RATE) return sound;
  const ratio = rate / TARGET_SAMPLE_RATE;
  const out = new Float32Array(Math.max(1, Math.floor(sound.length / ratio)));
  for (let i = 0; i < out.length; i += 1) {
    const from = Math.floor(i * ratio);
    const to = Math.min(sound.length, Math.max(from + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let k = from; k < to; k += 1) sum += sound[k]!;
    out[i] = sum / (to - from);
  }
  return out;
}
