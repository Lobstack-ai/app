import { describe, expect, it } from 'vitest';
import { createDictation, withTranscript, type DictationState } from './dictation.js';
import { RecordingFailed } from './record.js';
import { TranscriptionFailed } from './transcribe.js';

/**
 * Push-to-talk, as a state machine.
 *
 * THE TWO PROPERTIES THAT ARE NOT OBVIOUS
 *
 * A stale press must not win. Pressing, giving up, and pressing again while
 * the first transcription is still running is ordinary impatience — and
 * without a generation check the first result arrives late and overwrites the
 * second, so the box ends up holding something the person abandoned.
 *
 * And releasing before the microphone has opened must leave nothing live. The
 * permission dialog can take seconds; somebody who let go during it must not
 * be left with an open microphone and a lit recording indicator.
 *
 * `preparing` is a separate state from `listening` on purpose: the first
 * download is tens of megabytes and the microphone is NOT open during it.
 * Showing "listening" there would have people talking into nothing.
 */

/**
 * A promise with its resolver, so a test can hold something in flight.
 *
 * TypeScript cannot follow an assignment made inside a Promise executor, so
 * the `let resolve = null` version of this narrows to `never` at the call
 * site. This keeps the tests free of non-null assertions that would hide a
 * genuine mistake.
 */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function harness(
  over: {
    record?: () => Promise<{ stop: () => Promise<{ samples: Float32Array; ms: number }>; cancel: () => void }>;
    toText?: (s: Float32Array) => Promise<string>;
    prepare?: (p: (d: number, t: number) => void) => Promise<void>;
  } = {},
) {
  const states: DictationState[] = [];
  let cancelled = 0;
  const deps = {
    record:
      over.record ??
      (async () => ({
        stop: async () => ({ samples: new Float32Array(16_000), ms: 1_000 }),
        cancel: () => {
          cancelled += 1;
        },
      })),
    toText: over.toText ?? (async () => 'what was said'),
    ...(over.prepare ? { prepare: over.prepare } : {}),
  } as Parameters<typeof createDictation>[0];

  const d = createDictation(deps, (s) => states.push(s));
  return { d, states, kinds: () => states.map((s) => s.kind), cancelled: () => cancelled };
}

describe('one press of the button', () => {
  it('says listening only once the microphone is actually open', async () => {
    const h = harness();
    await h.d.press();
    expect(h.kinds()).toEqual(['listening']);
    expect(await h.d.release()).toBe('what was said');
    expect(h.kinds()).toEqual(['listening', 'thinking', 'idle']);
  });

  /*
   * The first press downloads the model. The microphone is not open during
   * it, so this must not read as listening.
   */
  it('reports preparing separately, because nothing is being heard yet', async () => {
    const seen: Array<[number, number]> = [];
    const h = harness({
      prepare: async (p) => {
        p(10, 100);
        p(100, 100);
      },
    });
    await h.d.press();
    for (const s of h.states) if (s.kind === 'preparing') seen.push([s.done, s.total]);
    expect(seen).toEqual([
      [0, 0],
      [10, 100],
      [100, 100],
    ]);
    expect(h.kinds().at(-1)).toBe('listening');
  });

  it('never opens the microphone when preparing fails', async () => {
    let opened = 0;
    const h = harness({
      prepare: async () => {
        throw new Error('The model host answered 403.');
      },
      record: async () => {
        opened += 1;
        return { stop: async () => ({ samples: new Float32Array(1), ms: 1 }), cancel: () => {} };
      },
    });
    await h.d.press();
    expect(opened).toBe(0);
    expect(h.kinds().at(-1)).toBe('problem');
    expect(h.states.at(-1)).toMatchObject({ message: /403/ });
  });

  it("shows the recorder's own sentence when the microphone is refused", async () => {
    const h = harness({
      record: async () => {
        throw new RecordingFailed('denied');
      },
    });
    await h.d.press();
    expect(h.states.at(-1)).toMatchObject({ kind: 'problem', message: /system settings/ });
  });

  it("shows the transcriber's own sentence when nothing could be made out", async () => {
    const h = harness({
      toText: async () => {
        throw new TranscriptionFailed('no-speech');
      },
    });
    await h.d.press();
    expect(await h.d.release()).toBeNull();
    expect(h.states.at(-1)).toMatchObject({ kind: 'problem', message: /could be made out/ });
  });

  it('returns nothing when released without a press', async () => {
    const h = harness();
    expect(await h.d.release()).toBeNull();
  });
});

describe('impatience', () => {
  /*
   * Press, give up, press again, all while the first transcription is still
   * running. Without a generation check the first result lands late and
   * overwrites the second.
   */
  it('drops the result of a press that was abandoned', async () => {
    /*
     * The abandon has to land while TRANSCRIPTION is in flight, not while the
     * recorder is still stopping. Those are two different generation checks,
     * and an earlier version of this test aborted at the first one — so it
     * passed without ever exercising the late-result case it claims to cover,
     * and left the second press holding the hanging promise instead.
     */
    const inFlight = deferred<void>();
    const firstResult = deferred<string>();
    let call = 0;

    const h = harness({
      toText: async () => {
        call += 1;
        if (call === 1) {
          inFlight.resolve();
          return firstResult.promise;
        }
        return 'the second one';
      },
    });

    await h.d.press();
    const first = h.d.release();
    await inFlight.promise;
    h.d.abandon();

    await h.d.press();
    const second = await h.d.release();

    // The first press finally answers, long after it stopped mattering.
    firstResult.resolve('the first one');
    expect(await first).toBeNull();
    expect(second).toBe('the second one');
  });

  /*
   * The other generation check: abandoning while the RECORDER is still
   * stopping. Both exist, and only one of them was exercised above.
   */
  it('drops a recording that was abandoned before it finished stopping', async () => {
    const stopped = deferred<{ samples: Float32Array; ms: number }>();
    let transcribed = 0;
    const h = harness({
      record: async () => ({
        stop: () => stopped.promise,
        cancel: () => {},
      }),
      toText: async () => {
        transcribed += 1;
        return 'should never be used';
      },
    });

    await h.d.press();
    const pending = h.d.release();
    h.d.abandon();
    stopped.resolve({ samples: new Float32Array(16), ms: 1_000 });

    expect(await pending).toBeNull();
    expect(transcribed).toBe(0);
  });

  /*
   * Released during the permission dialog. Leaving a stream open would keep
   * the operating system's recording indicator lit with nothing listening.
   */
  it('closes a microphone that opened after the person let go', async () => {
    const opened = deferred<{
      stop: () => Promise<{ samples: Float32Array; ms: number }>;
      cancel: () => void;
    }>();
    const h = harness({ record: () => opened.promise });

    const pressing = h.d.press();
    h.d.abandon();
    opened.resolve({
      stop: async () => ({ samples: new Float32Array(1), ms: 1 }),
      cancel: () => {},
    });
    await pressing;

    expect(h.kinds()).not.toContain('listening');
  });

  it('cancels a live recording when abandoned', async () => {
    const h = harness();
    await h.d.press();
    h.d.abandon();
    expect(h.cancelled()).toBe(1);
    expect(h.kinds().at(-1)).toBe('idle');
  });
});

describe('putting the transcript in the box', () => {
  it('appends rather than replacing, because the typing was meant too', () => {
    expect(withTranscript('Ask Ana to', 'check the deploy')).toBe('Ask Ana to check the deploy');
  });

  it('does not double a space that is already there', () => {
    expect(withTranscript('Ask Ana to ', 'check it')).toBe('Ask Ana to check it');
    expect(withTranscript('line one\n', 'line two')).toBe('line one\nline two');
  });

  it('leaves an empty box holding just the transcript', () => {
    expect(withTranscript('', '  hello  ')).toBe('hello');
  });

  it('changes nothing when there is nothing to add', () => {
    expect(withTranscript('already typed', '   ')).toBe('already typed');
  });
});
