import { describe, expect, it, vi } from 'vitest';
import { packed, transcribe, TranscriptionFailed } from './transcribe.js';

describe('what you said, as text', () => {
  it('goes to the service as 16-bit sound, whole, however long it is', () => {
    const sent = Uint8Array.from(atob(packed(Float32Array.from([0, 1, -1, 2, 0.5]))), (c) => c.charCodeAt(0));
    expect([...new Int16Array(sent.buffer)]).toEqual([0, 32767, -32767, 32767, 16384]);
    /* Two minutes, which is the most the microphone takes. */
    expect(atob(packed(new Float32Array(120 * 16_000))).length).toBe(120 * 16_000 * 2);
  });
  it('comes back without the space the model puts first', async () => {
    await expect(transcribe(new Float32Array(1), async () => ' How much did we spend? ')).resolves.toBe('How much did we spend?');
  });
  it('is nothing when there was no word in it', async () => {
    for (const nothing of ['', ' ', '.', '...']) await expect(transcribe(new Float32Array(1), async () => nothing)).rejects.toMatchObject({ reason: 'no-speech' });
  });
  it('says what the service said when it couldn’t', async () => {
    const ask = vi.fn().mockRejectedValue(new Error('Listening isn’t set up on this computer yet.'));
    const err = await transcribe(new Float32Array(1), ask).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TranscriptionFailed);
    expect((err as Error).message).toBe('Listening isn’t set up on this computer yet.');
  });
});
