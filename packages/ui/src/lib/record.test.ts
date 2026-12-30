import { describe, expect, it } from 'vitest';
import {
  MIN_SPEECH_MS,
  RECORDER_MESSAGE,
  RecordingFailed,
  TARGET_SAMPLE_RATE,
  startRecording,
  toMono16k,
  type RecorderEnv,
} from './record.js';

/**
 * Push-to-talk, and the ways it goes wrong that a person has to be told about.
 *
 * THE TWO PROPERTIES WORTH THE MOST HERE
 *
 * The microphone is released on EVERY path. A MediaStream left open keeps the
 * operating system's recording indicator lit, and somebody who sees the orange
 * dot stay on after letting go of the button has an excellent reason never to
 * touch this feature again. Cancel, a normal stop, a decode that throws and a
 * clip too short to use all have to turn it off.
 *
 * And a tap is refused rather than transcribed. 80ms of room tone makes Whisper
 * produce a confident short hallucination — "Thank you.", "you", a full stop —
 * which lands in the textarea looking exactly like something the person said.
 * Nothing is worse than that, including doing nothing.
 */

/** A recorder that can be driven frame by frame, with no browser anywhere. */
function fakeEnv(
  over: Partial<RecorderEnv> & { chunkSizes?: number[]; clock?: { t: number } } = {},
): RecorderEnv & { stopped: () => number; live: () => boolean } {
  const clock = over.clock ?? { t: 0 };
  let stops = 0;
  let open = false;

  const tracks = [
    {
      stop: () => {
        stops += 1;
        open = false;
      },
    },
  ];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;

  class FakeRecorder {
    state: 'inactive' | 'recording' = 'inactive';
    ondataavailable: ((e: BlobEvent) => void) | null = null;
    onstop: (() => void) | null = null;
    start(): void {
      this.state = 'recording';
    }
    stop(): void {
      this.state = 'inactive';
      for (const size of over.chunkSizes ?? [64]) {
        this.ondataavailable?.({ data: new Blob([new Uint8Array(size)]) } as BlobEvent);
      }
      this.onstop?.();
    }
  }

  return {
    getUserMedia: over.getUserMedia ?? (async () => {
      open = true;
      return stream;
    }),
    Recorder: (over.Recorder ?? FakeRecorder) as typeof MediaRecorder,
    decode: over.decode ?? (async () => buffer(new Float32Array(1600), 16_000)),
    now: over.now ?? (() => clock.t),
    stopped: () => stops,
    live: () => open,
  };
}

/** A stand-in AudioBuffer; only the three members used are needed. */
function buffer(data: Float32Array, sampleRate: number, channels = 1): AudioBuffer {
  const all = Array.from({ length: channels }, () => data);
  return {
    numberOfChannels: channels,
    sampleRate,
    length: data.length,
    getChannelData: (i: number) => all[i] as Float32Array,
  } as unknown as AudioBuffer;
}

describe('holding the button', () => {
  it('gives back samples at the rate a speech model wants', async () => {
    const clock = { t: 0 };
    const env = fakeEnv({ clock });
    const rec = await startRecording(env);
    clock.t = 2_000;
    const out = await rec.stop();

    expect(out.ms).toBe(2_000);
    expect(out.samples).toBeInstanceOf(Float32Array);
    expect(out.samples.length).toBeGreaterThan(0);
  });

  /*
   * The tap. Refused rather than transcribed, because the alternative is a
   * sentence the person never said appearing in their composer.
   */
  it('refuses a clip too short to be speech', async () => {
    const clock = { t: 0 };
    const rec = await startRecording(fakeEnv({ clock }));
    clock.t = MIN_SPEECH_MS - 1;
    await expect(rec.stop()).rejects.toThrow(RecordingFailed);
    await expect(startRecording(fakeEnv({ clock: { t: 0 } })).then((r) => r.stop())).rejects.toThrow(
      /too short/,
    );
  });

  it('turns the microphone off even when the clip is refused', async () => {
    const clock = { t: 0 };
    const env = fakeEnv({ clock });
    const rec = await startRecording(env);
    clock.t = 10;
    await rec.stop().catch(() => {});
    expect(env.stopped()).toBe(1);
    expect(env.live()).toBe(false);
  });

  it('turns the microphone off on a normal stop', async () => {
    const clock = { t: 0 };
    const env = fakeEnv({ clock });
    const rec = await startRecording(env);
    clock.t = 1_000;
    await rec.stop();
    expect(env.stopped()).toBe(1);
  });

  it('turns the microphone off when the press is cancelled', async () => {
    const env = fakeEnv();
    const rec = await startRecording(env);
    rec.cancel();
    expect(env.stopped()).toBe(1);
  });

  it('turns the microphone off when decoding throws', async () => {
    const clock = { t: 0 };
    const env = fakeEnv({
      clock,
      decode: async () => {
        throw new Error('not audio');
      },
    });
    const rec = await startRecording(env);
    clock.t = 1_000;
    await expect(rec.stop()).rejects.toThrow(RecordingFailed);
    expect(env.stopped()).toBe(1);
  });

  it('reports an empty capture rather than returning silence', async () => {
    const clock = { t: 0 };
    const rec = await startRecording(fakeEnv({ clock, chunkSizes: [] }));
    clock.t = 1_000;
    await expect(rec.stop()).rejects.toThrow(/nothing was captured/);
  });
});

describe('what the person is told when it does not work', () => {
  /*
   * Three different noes needing three different sentences. Somebody who
   * denied the permission has somewhere to go; somebody with no microphone
   * does not, and must not be sent to a settings screen that cannot help.
   */
  it('tells a refusal apart from a missing microphone', async () => {
    const denied = fakeEnv({
      getUserMedia: async () => {
        throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
      },
    });
    await expect(startRecording(denied)).rejects.toThrow(/system settings/);

    const none = fakeEnv({
      getUserMedia: async () => {
        throw Object.assign(new Error('no'), { name: 'NotFoundError' });
      },
    });
    await expect(startRecording(none)).rejects.toThrow(/No microphone was found/);
  });

  it('says so when the build cannot reach a microphone at all', async () => {
    await expect(startRecording(null)).rejects.toThrow(/cannot reach a microphone/);
  });

  it('has a sentence for every failure, and none of them is a code', () => {
    for (const [reason, message] of Object.entries(RECORDER_MESSAGE)) {
      expect(message.length, reason).toBeGreaterThan(20);
      expect(message, reason).toMatch(/[.!]$/);
      // The name of the case must not leak into what a person reads.
      expect(message.toLowerCase(), reason).not.toContain(reason);
    }
  });
});

describe('getting audio into the shape a model takes', () => {
  it('leaves audio alone when it is already 16kHz mono', () => {
    const data = new Float32Array([0, 0.5, -0.5, 1]);
    expect(Array.from(toMono16k(buffer(data, TARGET_SAMPLE_RATE)))).toEqual(Array.from(data));
  });

  it('resamples 48kHz down to 16kHz', () => {
    const out = toMono16k(buffer(new Float32Array(48_000), 48_000));
    expect(out.length).toBe(16_000);
  });

  /*
   * Averaged, not first-channel-wins. On a stereo capture where the speaker sat
   * nearer one microphone, keeping only the left channel halves the level or
   * loses the voice altogether.
   */
  it('averages channels rather than keeping the first', () => {
    const left = new Float32Array([1, 1, 1, 1]);
    const audio = {
      numberOfChannels: 2,
      sampleRate: TARGET_SAMPLE_RATE,
      length: 4,
      getChannelData: (i: number) => (i === 0 ? left : new Float32Array([0, 0, 0, 0])),
    } as unknown as AudioBuffer;
    expect(Array.from(toMono16k(audio))).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('does not mutate the buffer it was handed', () => {
    const data = new Float32Array([1, 1]);
    const audio = {
      numberOfChannels: 2,
      sampleRate: TARGET_SAMPLE_RATE,
      length: 2,
      getChannelData: () => data,
    } as unknown as AudioBuffer;
    toMono16k(audio);
    expect(Array.from(data)).toEqual([1, 1]);
  });

  it('never returns an empty array for audio that had samples', () => {
    expect(toMono16k(buffer(new Float32Array(10), 48_000)).length).toBeGreaterThan(0);
  });
});
