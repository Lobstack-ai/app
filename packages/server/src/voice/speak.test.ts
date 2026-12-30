import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { LOBSTACK_VOICES, speaksThis, type SpeechView } from '@harness/core';
import { SpeechParts } from './parts.js';
import { installSpeech, SPEECH_FILES, speechBytes, speechReady, Speaker } from './speak.js';

const dirs: string[] = [];
const fresh = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'lobstack-speak-'));
  dirs.push(d);
  return d;
};
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('the voice’s files', () => {
  it('has a pinned file for every voice you can pick, and a checksum for everything', () => {
    for (const v of LOBSTACK_VOICES) expect(SPEECH_FILES.some((f) => f.path === `voices/${v.id}.safetensors`), v.id).toBe(true);
    for (const f of SPEECH_FILES) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      if (f.url) expect(f.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
    }
    expect(speechBytes()).toBeGreaterThan(70_000_000);
  });

  it('throws away what isn’t the file it asked for, and leaves nothing half there', async () => {
    const dir = fresh();
    const page = '<html>Log in to the hotel’s network</html>';
    await expect(installSpeech({ dir, get: () => Promise.resolve(new Response(page)) })).rejects.toThrow(/isn’t the voice/);
    expect(existsSync(join(dir, 'phonon.mjs'))).toBe(false);
    expect(speechReady(dir)).toBe(false);
  });

  it('asks again, more slowly, when the site is busy', async () => {
    const waits: number[] = [];
    let n = 0;
    const get = (): Promise<Response> => Promise.resolve(new Response('busy', { status: (n += 1) < 3 ? 429 : 404, headers: n === 1 ? { 'retry-after': '7' } : {} }));
    await expect(installSpeech({ dir: fresh(), get, wait: (ms) => (waits.push(ms), Promise.resolve()) })).rejects.toThrow(/404/);
    expect(waits).toEqual([7000, 8000]);
  });
});

describe('a ticket', () => {
  const ready = (): string => {
    const dir = fresh();
    mkdirSync(join(dir, 'voices'));
    /* Right sizes are what "ready" looks at; the contents were checked when they arrived. */
    for (const f of SPEECH_FILES) writeFileSync(join(dir, f.path), Buffer.alloc(f.bytes > 1e6 ? 0 : f.bytes));
    return dir;
  };
  it('is refused until the voice is all here, and for nothing at all', () => {
    const s = new Speaker(ready);
    expect(() => s.ticket({ text: 'Hello' })).toThrow(/isn’t on this computer/);
    expect(() => s.ticket({ text: '  ' })).toThrow(/nothing to say/);
  });
  it('that never was says nothing', () => {
    expect(new Speaker(() => fresh()).redeem('0'.repeat(32), vi.fn(), vi.fn())).toBeNull();
  });
});

describe('getting a part', () => {
  it('joins the second ask to the first, says how far it is, and keeps why it stopped', async () => {
    let finish: (err?: Error) => void = () => undefined;
    let has = false;
    const get = vi.fn((on: (n: number) => void) => {
      on(40);
      return new Promise<void>((ok, no) => (finish = (err) => (err ? no(err) : ((has = true), ok()))));
    });
    const seen: SpeechView[] = [];
    const part = { size: () => 100, ready: () => has, get };
    const parts = new SpeechParts((v) => seen.push(v), { voice: part, ears: { ...part, ready: () => true } });
    const [a, b] = [parts.get('voice'), parts.get('voice')];
    expect(parts.view().voice).toEqual({ state: 'getting', size: 100, received: 40, problem: null });
    finish(new Error('No room on the disk.'));
    await Promise.all([a, b]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(parts.view().voice).toMatchObject({ state: 'missing', problem: 'No room on the disk' });
    const again = parts.get('voice');
    finish();
    expect((await again).voice).toMatchObject({ state: 'ready', problem: null });
    expect(seen.at(-1)!.voice.state).toBe('ready');
  });
});

describe('what these voices can say', () => {
  it('is English', () => {
    expect(speaksThis('Ledger finished the month, and two things need your yes.')).toBe(true);
    expect(speaksThis('Paid')).toBe(true);
    expect(speaksThis('Ledger ha terminado el mes y hay dos cosas que necesitan tu aprobación antes del viernes')).toBe(false);
    expect(speaksThis('Доброе утро')).toBe(false);
    expect(speaksThis('Ledger hat den Monat abgeschlossen und zwei Dinge brauchen heute noch deine Freigabe')).toBe(false);
  });
});

/* The real thing, where its files are: LOBSTACK_VOICE_DIR=<folder> vitest run speak.test.ts */
const real = process.env['LOBSTACK_VOICE_DIR'];
describe.skipIf(!real)('out loud', () => {
  it('speaks each pace, hushes when told, and answers the next in line', async () => {
    for (const f of SPEECH_FILES) expect(createHash('sha256').update((await import('node:fs')).readFileSync(join(real!, f.path))).digest('hex'), f.path).toBe(f.sha256);
    const s = new Speaker(() => real!);
    const say = (text: string, pace: 'slow' | 'normal' | 'fast', voice = 'zoey', hushAfter = Infinity): Promise<number> =>
      new Promise((done, no) => {
        let n = 0;
        const hush = s.redeem(s.ticket({ text, voice, pace }), (pcm) => ((n += pcm.length / 2 / 24_000), n >= hushAfter && (hush!(), done(n))), (problem) => (problem ? no(new Error(problem)) : done(n)));
      });
    const text = 'Good morning. Ledger closed the month, and two things need your yes.';
    const [slow, normal, fast] = [await say(text, 'slow'), await say(text, 'normal'), await say(text, 'fast')];
    expect(slow).toBeGreaterThan(normal);
    expect(normal).toBeGreaterThan(fast);
    const [cut, next] = await Promise.all([say(`${text} ${text} ${text}`, 'normal', 'hugh', 0.5), say('Yes.', 'normal')]);
    expect(cut).toBeLessThan(1.5);
    expect(next).toBeGreaterThan(0.2);
    s.close();
  }, 120_000);
});
