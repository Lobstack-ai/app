import { readPrefs, writePrefs } from '../lib/notify.js';

/** The desktop's own sounds, made here: soft, short, and each one different. */
export type SoundId = 'wait' | 'approve' | 'done';
const NOTES: Record<SoundId, ReadonlyArray<readonly [hz: number, at: number]>> = {
  wait: [[660, 0], [880, 0.12]],
  approve: [[523, 0], [784, 0.08]],
  done: [[587, 0]],
};

export function playSound(id: SoundId): void {
  try {
    const Ctx = globalThis.AudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    for (const [hz, at] of NOTES[id]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t = ctx.currentTime + at;
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.07, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.45);
    }
    setTimeout(() => void ctx.close().catch(() => undefined), 1000);
  } catch {
    /* no sound is fine */
  }
}

/** The older single "soft sound" is these three now, so it doesn't play a second time over them. */
export function oneSound(): void {
  if (readPrefs().sound) writePrefs({ sound: false });
}
