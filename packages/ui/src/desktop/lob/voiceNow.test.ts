import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DictationState } from '../../lib/dictation.js';

/** What the microphone heard, one press after another. Null: nobody spoke. */
const said: Array<string | null> = [];
let presses = 0;
vi.mock('../../lib/dictation.js', () => ({
  createDictation: (_: unknown, on: (s: DictationState) => void) => ({
    press: async () => {
      presses += 1;
      on({ kind: 'listening' });
    },
    release: async () => {
      const words = said.shift() ?? null;
      on(words === null ? { kind: 'problem', message: 'Nothing was said that could be made out.' } : { kind: 'idle' });
      return words;
    },
    abandon: () => undefined,
  }),
}));
vi.mock('../../lib/speech.js', () => ({ canSpeak: () => false, hush: () => undefined, prepareEars: async () => undefined, sayIt: () => undefined }));
const { voice, voiceNow } = await import('./voiceNow.js');

type On = (d: unknown) => void;
function start(): { tell: (event: string, d: unknown) => void; sent: string[] } {
  const on = new Map<string, On>();
  const sent: string[] = [];
  voice.start(
    {
      listen: (event: string, f: On) => (on.set(event, f), () => undefined),
      transport: { request: async (_: string, p: { body: string }) => (sent.push(p.body), { message: { id: 'm', threadId: 't' } }) },
      store: { handle: () => undefined, toast: () => undefined },
    } as never,
    'b',
    't',
  );
  return { tell: (event, d) => on.get(event)?.(d), sent };
}
/* No microphone can be measured here, so a pause is Space let go, which ends in the same place. */
const pause = async (): Promise<void> => {
  await vi.waitFor(() => expect(presses).toBeGreaterThan(0));
  voice.mode('hold');
  voice.hold(true);
  voice.hold(false);
  await new Promise((r) => setTimeout(r, 5));
};
afterEach(() => {
  voice.stop();
  said.length = 0;
  presses = 0;
});

describe('talking with an agent', () => {
  it('sends what was said, and nothing when nothing was', async () => {
    const k = start();
    said.push(null, 'What is waiting?');
    await pause();
    expect(k.sent).toEqual([]);
    expect(voiceNow()?.problem).toBeNull();
    await pause();
    expect(k.sent).toEqual(['What is waiting?']);
  });

  it('goes on listening for a yes while a card waits, however long nobody speaks', async () => {
    const k = start();
    const answers: boolean[] = [];
    k.tell('run.updated', { run: { threadId: 't', messageId: 'x', status: 'running' } });
    voice.went();
    k.tell('run.updated', { run: { threadId: 't', messageId: 'x', status: 'awaiting_approval' } });
    voice.asks((yes) => answers.push(yes));
    await new Promise((r) => setTimeout(r, 5));
    const before = presses;
    said.push(null);
    await voice.heardPause();
    await new Promise((r) => setTimeout(r, 5));
    expect(voiceNow()?.stage).toBe('wait');
    expect(presses).toBe(before + 1);
    said.push('Yes.');
    await voice.heardPause();
    expect(answers).toEqual([true]);
    expect(k.sent).toEqual([]);
  });
});
