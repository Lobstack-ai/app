/**
 * Holding a button down and getting audio out of it.
 *
 * This file is deliberately ignorant of transcription. It captures, it stops,
 * and it hands back mono 16kHz samples — which is what a speech model wants
 * and what nothing else in the browser produces without being asked.
 *
 * WHY 16kHz MONO FLOAT, CONVERTED HERE
 *
 * `MediaRecorder` gives WebM/Opus at whatever rate the device likes, usually
 * 48kHz stereo. Whisper wants 16kHz mono `Float32Array`. Somebody has to do
 * that conversion and it may as well be the file that already has an
 * `AudioContext` open, rather than the transcription code, which would
 * otherwise have to know about container formats to do its job.
 *
 * WHY THE PERMISSION STATES ARE SEPARATE FROM THE FAILURE STATES
 *
 * "You have not been asked yet", "you said no" and "this machine has no
 * microphone" need three different sentences, and a person who said no once
 * needs to be told where to undo it rather than shown a button that silently
 * does nothing. Collapsing them into "could not record" is the version of
 * this that gets built by accident.
 */

/** 16kHz, because that is the rate Whisper's feature extractor expects. */
export const TARGET_SAMPLE_RATE = 16_000;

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

/** The browser pieces this needs, injected so the whole thing is testable. */
export interface RecorderEnv {
  getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream>;
  Recorder: typeof MediaRecorder;
  decode: (bytes: ArrayBuffer) => Promise<AudioBuffer>;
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
  if (!media?.getUserMedia || typeof MediaRecorder === 'undefined') return null;
  return {
    getUserMedia: (c) => media.getUserMedia(c),
    Recorder: MediaRecorder,
    decode: async (bytes) => {
      // Constructed per decode and closed after: a page that opens an
      // AudioContext and keeps it holds an audio device awake, which on a
      // laptop is a battery complaint nobody traces back here.
      const ctx = new AudioContext();
      try {
        return await ctx.decodeAudioData(bytes);
      } finally {
        void ctx.close();
      }
    },
    now: () => Date.now(),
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

  const recorder = new env.Recorder(stream);
  const chunks: Blob[] = [];
  const startedAt = env.now();
  let settled = false;

  recorder.ondataavailable = (e: BlobEvent) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  recorder.start();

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

  const ceiling = setTimeout(() => {
    if (recorder.state === 'recording') recorder.stop();
  }, MAX_SPEECH_MS);

  return {
    cancel: () => {
      if (settled) return;
      settled = true;
      clearTimeout(ceiling);
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    },
    stop: async () => {
      if (settled) throw new RecordingFailed('failed');
      settled = true;
      clearTimeout(ceiling);

      const ms = env.now() - startedAt;
      const done = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      if (recorder.state !== 'inactive') recorder.stop();
      await done;
      release();

      // Checked after the stream is released, so a tap still turns the
      // microphone off before it reports that it heard nothing.
      if (ms < MIN_SPEECH_MS) throw new RecordingFailed('too-short');
      if (chunks.length === 0) throw new RecordingFailed('failed');

      const bytes = await new Blob(chunks).arrayBuffer();
      let audio: AudioBuffer;
      try {
        audio = await env.decode(bytes);
      } catch {
        throw new RecordingFailed('failed');
      }
      return { samples: toMono16k(audio), ms };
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
 * Down to mono, then down to 16kHz.
 *
 * Channels are averaged rather than the first one taken: on a stereo capture
 * where the person sat nearer one microphone, keeping only the left channel
 * can halve the level or drop the voice entirely.
 *
 * The resample is linear interpolation, which is not the best available and is
 * the right trade here: the alternative is an OfflineAudioContext render,
 * which is a second decode of the whole clip to remove aliasing that a speech
 * model trained on telephone audio is not sensitive to.
 */
export function toMono16k(audio: AudioBuffer): Float32Array {
  const channels = audio.numberOfChannels;
  const source = audio.getChannelData(0);
  const mono = new Float32Array(source.length);
  mono.set(source);
  for (let c = 1; c < channels; c += 1) {
    const next = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i += 1) mono[i] = (mono[i] ?? 0) + (next[i] ?? 0);
  }
  if (channels > 1) {
    for (let i = 0; i < mono.length; i += 1) mono[i] = (mono[i] ?? 0) / channels;
  }

  if (audio.sampleRate === TARGET_SAMPLE_RATE) return mono;

  const ratio = audio.sampleRate / TARGET_SAMPLE_RATE;
  const out = new Float32Array(Math.max(1, Math.floor(mono.length / ratio)));
  for (let i = 0; i < out.length; i += 1) {
    const at = i * ratio;
    const low = Math.floor(at);
    const high = Math.min(low + 1, mono.length - 1);
    const t = at - low;
    out[i] = (mono[low] ?? 0) * (1 - t) + (mono[high] ?? 0) * t;
  }
  return out;
}
