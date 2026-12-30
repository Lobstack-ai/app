import { describe, expect, it } from 'vitest';
import {
  MIN_SPEECH_MS,
  RECORDER_MESSAGE,
  RecordingFailed,
  TARGET_SAMPLE_RATE,
  startRecording,
  to16k,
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

/** A microphone with no browser anywhere. */
function fakeEnv(over: Partial<RecorderEnv> & { sound?: Float32Array; clock?: { t: number } } = {}): RecorderEnv & { stopped: () => number; live: () => boolean } {
  const clock = over.clock ?? { t: 0 };
  let stops = 0;
  let open = false;
  const track = {
    stop: () => {
      stops += 1;
      open = false;
    },
  };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  return {
    getUserMedia:
      over.getUserMedia ??
      (async () => {
        open = true;
        return stream;
      }),
    capture: over.capture ?? (async () => ({ end: async () => ({ sound: over.sound ?? new Float32Array(4800), rate: 48_000 }) })),
    now: over.now ?? (() => clock.t),
    stopped: () => stops,
    live: () => open,
  };
}

describe('holding the button', () => {
  it('gives back samples at the rate a speech model wants', async () => {
    const clock = { t: 0 };
    const env = fakeEnv({ clock });
    const rec = await startRecording(env);
    clock.t = 2_000;
    const out = await rec.stop();

    expect(out.ms).toBe(2_000);
    expect(out.samples.length).toBe(1600);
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

  it('turns the microphone off when it can’t be heard at all', async () => {
    const env = fakeEnv({ capture: () => Promise.reject(new Error('no sound system')) });
    await expect(startRecording(env)).rejects.toThrow(RecordingFailed);
    expect(env.live()).toBe(false);
  });

  it('turns the microphone off when what it heard is lost', async () => {
    const clock = { t: 0 };
    const env = fakeEnv({ clock, capture: async () => ({ end: () => Promise.reject(new Error('gone')) }) });
    const rec = await startRecording(env);
    clock.t = 1_000;
    await expect(rec.stop()).rejects.toThrow(RecordingFailed);
    expect(env.stopped()).toBe(1);
  });

  it('reports an empty capture rather than returning silence', async () => {
    const clock = { t: 0 };
    const rec = await startRecording(fakeEnv({ clock, sound: new Float32Array(0) }));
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
  it('leaves it alone when it is already at the right rate', () => {
    const sound = new Float32Array([0, 0.5, -0.5, 1]);
    expect(to16k(sound, TARGET_SAMPLE_RATE)).toBe(sound);
  });
  it('brings a microphone’s rate down, keeping its length in time', () => {
    expect(to16k(new Float32Array(48_000), 48_000).length).toBe(16_000);
    expect(to16k(new Float32Array(44_100), 44_100).length).toBe(16_000);
    expect(to16k(new Float32Array(2), 48_000).length).toBe(1);
  });
  it('averages, so a hiss too high to keep goes quiet instead of turning into something else', () => {
    const hiss = Float32Array.from({ length: 4800 }, (_, i) => (i % 2 ? 0.9 : -0.9));
    expect(Math.max(...to16k(hiss, 48_000).map(Math.abs))).toBeLessThan(0.31);
    const voice = Float32Array.from({ length: 4800 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / 48_000));
    expect(Math.max(...to16k(voice, 48_000))).toBeGreaterThan(0.49);
  });
});
